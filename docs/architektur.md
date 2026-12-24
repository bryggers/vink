# Architektur

Vink ist eine SvelteKit-Anwendung mit PostgreSQL, ein Prozess, ein Container.
Es prüft selbst nichts, sondern nimmt entgegen, was andere melden.

## Datenfluss

```
Alertmanager ─┐                                       ┌─> Push an Geräte (Web Push)
Grafana ──────┼─ POST /eingang ──────┐                │
              │                      ├─> eintragen ───┼─> sonst: Ersatzweg (Webhook)
eigene Apps ──┴─ PUT /api/v1/alarme ─┘    `alarm`     │
                                                      └─> `meldung`, offene Seiten (SSE)

Alertmanager <── jede Minute abgleichen, stummschalten
vmalert / Prometheus <── Regeln lesen
Prometheus / VictoriaMetrics <── Messwerte lesen
Pleje <──> Batterie und Aufgabe zum Alarm, Erledigtes eintragen
Home Assistant ──> /api/v1/ (lesen, stummschalten, zuhören, melden)
```

Die Rechnung gehört in reine Module unter `src/lib/` (Zeit, Schwere,
Ausdruck, Schwelle, Wartung), damit sie ohne Netz und Datenbank testbar ist.
Alles mit Datenbank oder Netz steht unter `src/lib/server/`.

## Zwei Eingänge

**Webhook** (`POST /eingang`): Alertmanager und Grafana bündeln selbst und
entscheiden, wann sie sich melden. Jeder Aufruf wird eine Mitteilung.

**Voller Stand** (`PUT /api/v1/alarme`): Eine App schickt, was gerade gilt.
Vink vergleicht mit dem letzten Stand desselben Schlüssels und meldet nur
Neues und Vorbeies. Das ist mit Absicht kein „Ereignis melden“: Eine App, die
Ereignisse schickt, muss sich merken, was sie schon gemeldet hat, und ein
verlorener Aufruf bleibt für immer falsch. Ein Stand heilt sich beim nächsten
Mal selbst.

Beide laufen nacheinander durch eine Kette (`eingang.ts`), sonst meldeten
zwei gleichzeitige Aufrufe denselben Alarm doppelt.

## Ein Alarm

Eine Zeile in `alarm` ist ein Alarm von seinem Beginn bis zur Entwarnung,
eindeutig über Fingerabdruck und Beginn. Feuert er später wieder, ist das
eine neue Zeile. `absender` sagt, wer ihn schickt: `alertmanager` oder
`schluessel:<id>`. Der Absender steckt mit im Fingerabdruck, damit zwei
Programme denselben Alarm melden können, ohne sich in die Quere zu kommen.

**Abgleich:** Ist Alertmanager verbunden, liest Vink jede Minute
`/api/v2/alerts`. Was dort aktiv ist, feuert; was von dort kam und dort fehlt,
ist behoben. Alarme anderer Absender fasst das nicht an. Kam während der Anfrage
ein Webhook, gilt der, denn die Antwort war schon alt. Startet Alertmanager neu,
ist seine Liste erst leer. Vink entwarnt deshalb nichts, bis er zehn Minuten läuft.

**Aufräumen:** Behobene Alarme und Mitteilungen bleiben ein Jahr.

## Mitteilungen

Eine Gruppe ist eine Mitteilung, mit einer Marke je Quelle und Alarmart: Eine
spätere ersetzt die ältere auf dem Gerät. iOS tut das nicht von selbst, dort nimmt
der Service Worker die alte weg. Feuert von der Alarmart noch etwas, das in der neuen
nicht vorkommt, bleibt dessen Mitteilung liegen (`lib/marke.ts`).

Titel aus `summary`, sonst der Alarmname; Text höchstens vier Zeilen, dann „und N weitere“. Kritisches geht mit hoher
Dringlichkeit hinaus und verfällt nach einer Stunde, alles andere nach zwölf.
Die Zahl am App-Symbol sind die lauten aktiven Alarme.

Jede Mitteilung geht an alle Geräte. Was ein Gerät davon will, entscheidet
`geraet_will()` in `push.ts`: nur Kritisches, keine Entwarnungen, Nachtruhe.
Was in die Nachtruhe fiel, zählt Vink und fasst es am Morgen zusammen.
Meldet der Push-Dienst 404 oder 410, ist die Anmeldung tot und wird gelöscht.

**Der Tipp** führt auf die Seite des Alarms. Auf iPhone und iPad öffnet iOS sie
selbst, denn der Service Worker nennt ihm mit `navigate` die Adresse. Über
`notificationclick` geht der Tipp dort verloren, sobald Vink schon läuft (WebKit
268797); andere Browser nehmen diesen Weg weiter. Lag Vink stundenlang im
Hintergrund, lässt iOS manchmal auch die Adresse fallen. Darum fragt die Seite,
wenn sie wieder nach vorn kommt, den Server (`/push/zuletzt`), was dieses Gerät
seitdem bekam, und bietet das Neueste an, das nicht mehr in der
Mitteilungszentrale liegt (`lib/angetippt.ts`). Der Server hält das nur im
Speicher. Ein Zwischenspeicher im Service Worker hilft nicht: Eine über ihr Symbol
geöffnete App sieht ihn auf iOS nicht.

**Der Push-Dienst darf niemanden aufhalten.** Nach acht Sekunden gilt er als
verstummt, bei 429, 5xx oder einem Abriss versucht Vink es einmal gleich noch
einmal. Die Frist setzt Vink selbst: Reißt die Verbindung mitten in der Antwort
ab, meldet `web-push` nie wieder etwas, und dahinter wartete jeder weitere Alarm.
Antwortet ein Ziel nicht, bekommt es beim nächsten Mal weniger Zeit
(`abruf.ts › mit_geduld`), sonst dauerte eine Alarmflut Minuten.

**Ersatzweg:** Ist kein Gerät angemeldet, oder wollte ein Gerät die
Mitteilung und keines hat sie bekommen, geht der Eingang an einen Webhook,
unverändert im Format von Alertmanager. So kann dort dieselbe Automation
stehen, die vorher Alertmanager direkt bediente.

**War niemand zu erreichen,** gilt der Alarm nicht als gemeldet. Ein verbundener
Alertmanager bekommt `503` und schickt ihn noch einmal. Alles andere holt der
Takt nach: gleich, dann nach einer Minute, drei, sieben und danach alle zehn,
Kritisches zuerst; einen Alarm, solange er feuert, eine Entwarnung zwölf Stunden
lang. Im Verlauf bleibt es eine Zeile. Wen Vink nicht abgleicht, den weist es
nicht ab: Er hielte sonst an dem fest, was er vorher wusste, und meldete
womöglich nie, dass ein Alarm vorbei ist oder wieder feuert.

## Stummschalten

Ist Alertmanager verbunden, liegen Stummschaltungen **dort** und gelten auch
für seine anderen Empfänger. Sonst führt Vink sie selbst in
`stummschaltung`, mit denselben Abgleichern. `stummschaltungen.ts` ist die
eine Stelle dafür, die Seiten merken keinen Unterschied. Für Alarme, die nicht
über Alertmanager laufen, sortiert Vink in beiden Fällen selbst aus. Antwortet
Alertmanager nicht, gilt, was Vink zuletzt von ihm wusste, bis es dort abläuft.
Weiß es gar nichts von ihm, etwa nach einem Neustart, gilt nach fünf Minuten
keine Schaltung mehr: lieber einmal zu viel gemeldet als einmal zu wenig.

**Wartung** ist eine Stummschaltung mit einem Kommentar, an dem Vink sie
wiedererkennt. Eine Planung kann aus mehreren Schaltungen bestehen
(Regelgruppen und Labels), zusammengehalten durch eine Kennung am Ende des
Kommentars. Jede trägt Schutz-Abgleicher, die Alarme über Vink selbst laut
lassen (`alertname!~"Vink.+"`, Gruppe `vink`).

Prometheus schreibt den Namen der Gruppe nicht in den Alarm, vmalert schon
(`alertgroup`). Bei Prometheus nennt eine Schaltung deshalb die Namen der
Regeln statt der Gruppe.

Hat jemand am Alarm etwas erledigt (Batterie gewechselt), ist der Alarm damit
noch nicht vorbei, das merkt erst seine Quelle. Bis dahin schaltet Vink ihn
stumm, höchstens einen Tag (`erledigen.ts`).

## Verbund

`verbund.ts` hält fest, mit welchen Apps Vink verbunden ist. Einmal verbinden
genügt: Beim Eintragen stellt Vink der anderen App einen eigenen Schlüssel aus
und meldet sich dort an. Pleje und Styr sprechen dasselbe Protokoll
([api.md](api.md#verbund)).

**Zwei Apps, die sich gegenseitig anrufen, überholen sich.** Während Vinks
Anfrage unterwegs ist, kann Pleje sich selbst melden oder jemand trennen.
Deshalb ändern sich die Verbindung und die Schlüssel dazu nur zusammen, in einer
Transaktion unter einer Sperre, und solange die gilt, fragt Vink nie bei Pleje
nach. Eine Antwort schreibt es nur, wenn der mitgegebene Schlüssel noch gilt;
sonst hat inzwischen jemand getrennt. Beim Trennen löscht Vink erst und sagt
dann Bescheid, und wer sich danach neu anmeldet, wartet, bis Pleje davon weiß.
Ein ausgestellter Schlüssel endet nicht, solange Pleje ihn noch halten könnte.
Das spielt `tests/wettlauf.test.ts` durch.

**Pleje ist Beiwerk, der Alarm die Hauptsache.** Welche Batterie gemeint ist,
liest Vink an den Labels ab (`lib/pleje.ts`). Die Liste liegt im Speicher und
wird alle zehn Minuten aufgefrischt, damit eine Mitteilung nicht auf Pleje
warten muss; im schlimmsten Fall sind es anderthalb Sekunden, dann geht sie
ohne den Zusatz hinaus.

**Styr hat keine eigene Verbindung.** Vorrat und Einkaufsliste kennt Pleje
schon. Eine zweite Leitung zu denselben Daten müsste Batterien noch einmal
Zelltypen zuordnen und könnte zu einem anderen Ergebnis kommen.

**Home Assistant fragt Vink, nicht umgekehrt.** Vink braucht deshalb kein Token
für Home Assistant.

## Regeln und Messwerte

`/api/v1/rules` sieht bei vmalert und Prometheus fast gleich aus,
`regeln_lesen()` in `lib/regeln.ts` macht eine Form daraus. Zwischengespeichert
wird zehn Sekunden: „Bahnt sich an“ (Bedingung erfüllt, Wartezeit läuft) kommt
nie bei Alertmanager an, darum fragen die Seiten alle 30 Sekunden nach.

`lib/ausdruck.ts` löst aus dem Ausdruck einer Regel den Messwert und die
Schwelle heraus. Findet es keine, gibt es keine Kurve, aber auch keinen
Fehler. „Schwelle ausprobieren“ setzt eine andere Zahl ein und zählt über
sieben Tage, welche Folgen die Wartezeit erreicht hätten. Beides liest nur.

Regeln in der App ändern geht bewusst nicht: Sie sind kommentierte Dateien
unter Versionskontrolle, und dort sollen sie bleiben.

## Anmeldung

Lokale Konten (Argon2id, mit Bremse) und OpenID Connect mit PKCE, direkt in
der App statt über einen Proxy davor: Eine App auf dem Home-Bildschirm braucht
lange Sitzungen, und Webhooks müssen ohne Anmeldung durchkommen. Sitzungen
gelten 90 Tage und verlängern sich.

Ein OIDC-Konto hängt an `sub`, nicht an Name oder E-Mail. Mit einem
Refresh-Token gleicht Vink Name und Bild täglich ab (`abgleich.ts`). Das Bild
liegt als Bytes in der Datenbank, damit es auch da ist, wenn der Anbieter
gerade nicht antwortet.

Einlass regelt `hooks.server.ts` an einer Stelle: Ein Schlüssel öffnet nur die
Wege für Programme, eine Sitzung alles.

## Tabellen

| | |
|---|---|
| Personen | `benutzer`, `benutzer_bild`, `sitzung`, `einladung`, `passwort_link` |
| Geräte | `push_anmeldung`, mit Umfang, Entwarnungen, Nachtruhe und letztem Fehler |
| Alarme | `alarm`, `meldung`, `stummschaltung` |
| Einrichtung | `verbindung`, `verbund`, `api_schluessel`, `bereich`, `instanz` |

Beschrieben sind sie in `app/src/lib/server/db/schema.ts`. Migrationen liegen
in `app/drizzle/` und laufen beim Start des Containers, vor dem Server.

## Warum so

- **Web Push statt einer nativen App:** kein App Store, kein Entwicklerkonto,
  dieselbe App auf iPhone, iPad, Mac und Android. Der Preis: Auf dem iPhone
  geht es nur vom Home-Bildschirm, und kritische Alarme können den
  Stummschalter nicht durchbrechen.
- **Kein Zwischenspeicher für ohne Netz:** Ein alter Stand, der „Alles ruhig“
  sagt, wäre schlimmer als eine Seite, die sagt, dass sie nichts weiß.
- **Keine Rollen:** Vink ist für wenige Leute, die einander vertrauen.
- **Alarme über Vink gehen einen anderen Weg:** Eine kaputte App kann ihren
  eigenen Ausfall nicht melden ([docs/betrieb.md](betrieb.md#vink-selbst-überwachen)).
- **Ein Prozess:** Zeitgeber, Ereigniskanal und Bremse leben im Speicher.
  Mehrere Kopien nebeneinander sind nicht vorgesehen.
