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

**Eintragen und melden sind zwei Reihen** (`eingang.ts`). Was hereinkommt, steht
zuerst in der Datenbank und auf den offenen Seiten. Danach geht es hinaus, je Absender
und Alarmart eine Mitteilung nach der anderen: Sonst meldeten zwei gleichzeitige Aufrufe
denselben Alarm doppelt. Hängt der Push-Dienst, hält er nur diese zweite Reihe auf, und
der nächste Brand steht trotzdem gleich da. Was gilt, liest jede Mitteilung erst, wenn sie
dran ist.

**Kein Alarm bleibt ungemeldet.** Eine Reihe darf ordnen und Überholtes weglassen, aber nie
die erste Meldung eines Alarms. War er bis dahin schon vorbei, geht er trotzdem noch als
Alarm hinaus, mit seiner Dringlichkeit, und danach „Behoben“. Sonst erführe von einem kurzen
niemand, der keine Entwarnungen will. Kommt er erst dran, wenn er schon länger vorbei ist, steht
beides in einer Mitteilung, „Vorbei: …“ ([Mitteilungen](#mitteilungen)). Was aussteht, steht am
Alarm in der Datenbank:

| `gemeldet_am` | `entwarnung_offen` | Bei einem Alarm, der vorbei ist |
|---|---|---|
| leer | ja | Ging noch nie hinaus: erst der Alarm, dann „Behoben“ |
| gesetzt | ja | „Behoben“ fehlt noch |
| leer | nein | War stumm und bleibt es |
| gesetzt | nein | Alles gesagt, oder Vink kennt ihn nur aus der Liste von Alertmanager |

Steht `entwarnung_offen` an einem, der noch feuert, hat ihn Vink an Stelle von Alertmanager
gemeldet und sagt auch sein Ende. `still_geendet` heißt: Er war stumm, als er endete. Davon hört auch
ein Gerät nichts mehr, dem er noch fehlt.

Dass ein Alarm nie hinausgeht, hat nur noch Gründe, die jemand so will: Er ist stumm, kein
Gerät möchte ihn (nur Kritisches, Nachtruhe), er stammt von vor dem Umstieg
(`UEBERNAHME_AM`), oder jemand hat den Schlüssel seines Absenders widerrufen. Ob die Regel in
jeder Lage hält, prüft `tests/wuerfel.test.ts`: eine erfundene Welt, in der alles
durcheinandergeht, mit festem Startwert.

**Einer allein hält nie die anderen auf.** Scheitert ein Alarm an der Datenbank, stehen die
übrigen trotzdem da und gehen hinaus. Er selbst steht in der Mitteilung seines Webhooks, und
der Absender bekommt `500`. Ein Datensatz, der nicht zusammenpasst, wird zurechtgerückt.

## Ein Alarm

Eine Zeile in `alarm` ist ein Alarm von seinem Beginn bis zur Entwarnung,
eindeutig über Fingerabdruck und Beginn. Feuert er später wieder, ist das
eine neue Zeile. Meldet ein Absender ihn mit demselben Beginn wieder, geht dieselbe
Zeile auf, und `mal` zählt weiter. `absender` sagt, wer ihn schickt: `alertmanager` oder
`schluessel:<id>`. Der Absender steckt mit im Fingerabdruck, damit zwei
Programme denselben Alarm melden können, ohne sich in die Quere zu kommen.

**Eine Entwarnung kann zu spät kommen,** wenn derselbe Alarm schon wieder aktiv ist. Sie
gilt ihm nur, wenn er vor ihrem Ende begann, auch wenn sie keinen Beginn nennt. Und
„Behoben“ geht so lange nicht hinaus: Auf dem Handy nähme es weg, was gerade gilt. Vink holt es nach,
sobald auch das neue Mal gemeldet oder vorbei ist, auch für einen verbundenen Alertmanager: Was Vink
annahm, sagt der nicht noch einmal. Ist das neue Mal stumm, wartet auch ein voriges, das noch
niemanden erreicht hat, bis das neue wieder laut oder vorbei ist: Davon will gerade niemand hören.

**Abgleich:** Ist Alertmanager verbunden, liest Vink jede Minute
`/api/v2/alerts`. Was dort aktiv ist, feuert; was von dort kam und dort fehlt,
ist behoben. Alarme anderer Absender fasst das nicht an. Kam während der Anfrage
ein Webhook, gilt der, denn die Antwort war schon alt. Startet Alertmanager neu,
ist seine Liste erst leer. Vink entwarnt deshalb nichts, bis er zehn Minuten läuft,
auch dann nicht, wenn es selbst keinen aktiven Alarm kennt: „Aktiv“ sagt so lange „Stand
unbekannt“ und warum. Nennt er keinen brauchbaren Beginn (Nulljahr, Zukunft), zählt, wie
lange Vink ihn ohne Lücke sieht. Diese zehn Minuten zählt Vink nach seiner eigenen Uhr, ab dem
Augenblick, in dem sich sein `uptime` ändert: Die Uhr von Alertmanager kann nachgehen. Was er
selbst sagt, verlängert sie höchstens. Nur nach einem eigenen Neustart glaubt Vink ihm, auch bei
leerer Liste: Endet der letzte Alarm gerade dann, stünde sonst zehn Minuten lang fälschlich da,
Alertmanager sei erst seit Kurzem da.

Was Vink nur aus dieser Liste kennt, meldet es nicht: Das entscheidet Alertmanager mit seinem
Webhook. Nur wen er schickte und wen Vink abweisen musste, den meldet es selbst, sobald er
vorbei ist, denn dann schickt ihn Alertmanager nicht noch einmal. Und sobald Alertmanager selbst
nicht mehr antwortet: Auf seinen nächsten Versuch ist dann kein Verlass. Kommt der doch noch,
nimmt Vink ihn nur an, und Alertmanager ist wieder zuständig.

**Aufräumen:** Behobene Alarme und Mitteilungen bleiben ein Jahr, Aufträge einen Tag.

## Mitteilungen

Eine Gruppe ist eine Mitteilung, mit einer Marke je Quelle und Alarmart: Eine
spätere ersetzt die ältere auf dem Gerät. iOS tut das nicht von selbst, dort nimmt
der Service Worker die alte weg. Feuert von der Alarmart noch etwas, das in der neuen
nicht vorkommt, bleibt dessen Mitteilung liegen (`lib/marke.ts`).

**Der Push-Dienst hält sich an keine Reihenfolge.** Jede Mitteilung trägt deshalb eine
`folge` aus der Datenbank (`push_folge`). Jede liegt über der vorigen und mindestens bei der
Uhrzeit in Millisekunden: Spielt jemand eine Sicherung ein, stünde sie sonst unter dem, was
die Geräte schon kennen, und jeder neue Alarm gälte dort als überholt. Der Service Worker
merkt sich je Marke, was gilt. Kommt eine an, die schon überholt ist, zeigt er still noch
einmal, was gilt, denn iOS verlangt zu jedem Push etwas Sichtbares. Die Zahl am Symbol
richtet sich nach der höchsten Folge, auch wenn die selbst keine Zahl nannte. Liegt eine mehr
als einen Tag unter der höchsten, zählt der Server neu, und sie gilt. Antwortet die Datenbank gerade
nicht, zählt Vink von der letzten weiter. Kennt es noch keine, fehlt die Folge wie bei einer älteren
Fassung, und dann gilt jede.

Titel aus `summary`, sonst der Alarmname; Text höchstens vier Zeilen, das Schlimmste zuerst, dann
„und N weitere“. Kritisches geht mit hoher Dringlichkeit hinaus. War ein Handy ohne Netz, hebt ihm
der Push-Dienst alles zwölf Stunden auf, auch Kritisches: Verdrängen kann es dort nichts Neueres
mehr, dafür sorgt die Folge.
Die Zahl am App-Symbol sind die lauten aktiven Alarme. Weiß Vink sie gerade nicht sicher
(`zahl_gilt`), nennt die Mitteilung keine.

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

**Ein Gerät, das hängt, darf niemanden aufhalten.** Jedes hat seine eigene Schlange
(`reihen.ts`), Kritisches zuerst, und der Ersatzweg auch eine. Wer meldet, erfährt sofort, wie
es ausging: Hat ein Gerät die Mitteilung angenommen, geht es weiter. Nach acht Sekunden gilt der
Push-Dienst als verstummt, bei 429, 5xx oder einem Abriss versucht Vink es einmal gleich noch
einmal. Die Frist setzt Vink selbst: Reißt die Verbindung mitten in der Antwort ab, meldet
`web-push` nie wieder etwas. Wer eben geschwiegen hat, bekommt eine Minute lang nur zwei Sekunden
(`abruf.ts › mit_geduld`). Geht es zweimal hintereinander nicht, wartet dahinter niemand mehr:
Zehn Alarme sind so nach zehn Sekunden auf dem Ersatzweg, nicht nach achtzig. Je Alarmart geht eine
Mitteilung nach der anderen hinaus. Wird aus einer Warnung, die noch wartet, etwas Kritisches, rückt
deshalb auch sie vor (`vorlassen`).

**Ein Alertmanager, der hängt, auch nicht.** Ob ein Alarm stumm ist, fragt Vink bei ihm nach. Schwieg
er eben, nimmt es gleich, was es zuletzt wusste (`stummschaltungen.ts › laufende_oder_gemerkte`):
In derselben Reihe stehen die Alarme aller Quellen. Ob er wieder antwortet, merkt der Abgleich.

**Und es verliert dabei nichts.** Was einem Gerät fehlt, bleibt an seinem Platz in der Schlange,
auch wenn ein anderes es längst hat. Vink versucht es nach 5, 15 und 45 Sekunden wieder, dann alle
zwei Minuten, und sofort, wenn für das Gerät etwas Neues ansteht. Kommt es an, zählt der Verlauf es
nach. Unter derselben Marke bleibt die Reihenfolge: Kommt ein kritischer Alarm dazu, rückt mit ihm
vor, was davor noch wartet, sonst nähme ein „Behoben“ von vorhin ihn auf dem Gerät wieder weg.
Weg fällt nur, was dort niemand mehr braucht:

- Eine neuere mit derselben Marke sagt es schon. Einen kritischen Alarm muss sie dafür selbst
  nennen, sein „Behoben“ genügt nicht: Von einem kurzen Brand soll jedes Gerät erfahren. Steht er dann
  doch nicht darin, weil das neue Mal stumm endete, gilt die ältere wieder.
- Derselbe Alarm feuert schon wieder, und das hat das Gerät erfahren. Ein späteres Mal spricht für
  die früheren mit, nie umgekehrt.
- Der Ersatzweg hat es zugestellt. Liegt bei dem Gerät davor noch etwas derselben Marke oder hat es
  dort etwas verdrängt, bleibt es trotzdem: Kommt der Alarm dort noch an, muss auch sein „Behoben“
  ankommen, und was dort noch steht, muss jemand wegnehmen.
- Es ist zwölf Stunden her.
- Das Gerät ist abgemeldet, will es nicht mehr wissen oder hat inzwischen Nachtruhe. Dann zählt es
  für die Zusammenfassung am Morgen, jede Mitteilung einmal. Die sagt, nichts davon sei kritisch
  gewesen. War es das und ist vorbei, kommt es deshalb am Morgen selbst.
- Es liegen mehr als 50 dort: Dann fällt zuerst das am wenigsten Eilige weg, davon das Älteste, und
  mit einem „Behoben“ auch sein Alarm.

**Was verspätet ankommt, sagt, was dann gilt** (`eingang.ts › auffrischen`). Vor jedem späteren
Versuch liest Vink die Alarme darin neu:

| Der Alarm | In der Mitteilung |
|---|---|
| feuert | Er steht darin. |
| ist gerade stumm | Er fehlt und ruht, bei jedem Gerät für sich. Wird er wieder laut und feuert noch, klingelt er dann. |
| endete stumm | Er fehlt, und „Behoben“ kommt dort auch nicht. |
| ist noch keine zwei Minuten vorbei | Er steht noch darin, und gleich danach kommt „Behoben“. |
| ist seit mindestens zwei Minuten vorbei | „1 davon behoben“. Ist sonst nichts übrig, heißt es „Vorbei: …“ und nennt die Zeit. |
| ist vorbei, aber niemand belegt es | Er bleibt ein Alarm und drängt wie einer. War er stumm, ruht er weiter. |

Die Grenze liegt bei zwei Minuten, weil so lange auch ein Alarm brauchen kann, den nichts aufhält:
Alertmanager sammelt eine halbe, und Abgleich und Takt kommen jede. „Vorbei: …“ drängt nicht, und
danach braucht das Gerät kein „Behoben“ mehr. Dasselbe gilt für alles, was der Takt nachholt. Nur der
erste Versuch eines Webhooks geht hinaus, wie er kam. Einen kurzen Alarm schickt Alertmanager oft
erst, wenn er schon vorbei ist. Die Ausnahme gilt für jedes Mal einzeln. Schickt Alertmanager nach
einem Fehlschlag eine andere Gruppe, zählen für den alten Alarm weiter die zwei Minuten ab seinem Ende.

**Nicht belegt** ist, was in Alertmanager endet, während die Quelle der Regeln schweigt
(`eingang.ts › unbelegt`): Er hört dann nichts mehr von ihr und lässt auch ablaufen, was noch brennt.
Das dauert Minuten. Endete einer, gleich nachdem sie zuletzt antwortete, stimmt es. Schickt
Alertmanager dazu „vorbei“, geht „Behoben“ hinaus wie sonst, nur wo der Alarm nie stand, kommt zuerst
er. Müsste Vink es selbst sagen, wartet es, bis die Quelle wieder antwortet.

Was ein Gerät schon gelesen hat, klingelt nur noch einmal, wenn der Absender eigens daran erinnert.
Deshalb darf dasselbe aus der Schlange kommen und vom Takt.

**„Behoben“ liest nur, wo der Alarm auch stand.** Kam er bei einem Gerät nie an, weil es gestört war,
Nachtruhe hatte oder ihn der Ersatzweg zustellte, heißt es dort „Vorbei: …“, schon beim ersten Versuch
(`push.ts › alarm_steht`). Was ein Gerät las, weiß Vink nur, seit es läuft. Von einem Alarm, der davor
begann, nimmt es an, dass er ankam. Kommt „Vorbei“ für eine Gruppe verspätet an, merkt sich Vink
auch das Ende der darin genannten, schon gemeldeten Alarme. Sonst könnte es das nächste Mal für
bereits gemeldet halten.

Was ruht, hält nichts auf und verfällt nicht. Jede Minute sieht Vink nach, ob es wieder laut ist
(`schlangen_wecken`).

Zahl und Folge kommen erst beim Verschicken dazu, sonst nennte eine späte Mitteilung die Zahl von
vorhin.

**Klingeln soll es für jedes Mal einmal,** auch wenn nur die Antwort des Push-Dienstes verloren ging
und Vink deshalb nicht weiß, ob die Mitteilung ankam. Dann schickt es sie noch einmal mit derselben
`nr`. Der Service Worker merkt sich alle Nummern, für die es in den letzten zwölf Stunden klingelte,
mindestens die letzten fünfzig. Damit erkennt er einen neuen Versuch auch nach vielen anderen Alarmen.

Eine alte `nr` gibt es nur, wenn unter ihr schon alles stand, was das Gerät nicht sicher weiß
(`push.ts › nummer`), auch ein Mal, von dem nur noch das Ende dasteht. Brennt derselbe Alarm von
Neuem, kam einer dazu oder wurde aus der Warnung etwas Kritisches, ist es eine neue, und es klingelt.
„Vorbei: …“ kommt still, wo der Alarm vielleicht schon stand. Lässt es sich nicht entscheiden, klingelt
es lieber einmal zu viel. Wurde eine Gruppe kleiner, passen manchmal mehrere Nummern. Vink schickt
weitere passende Nummern in `auch` mit, soweit neben dem Alarmtext Platz ist. Hat das Gerät für eine
davon schon geklingelt, zeigt es den aktuellen Stand still. Erinnert der Absender eigens, zählen nur
Versuche für diese Erinnerung.

Auch die Zusammenfassung am Morgen behält ihre `nr`, bis eine Antwort kommt, längstens bis Mitternacht.
Bleibt die Antwort aus, liegt sie vermutlich schon da. Dann schickt Vink sie immer seltener noch einmal,
am Ende etwa alle fünfzehn Minuten (`push.ts › liegt_wohl_da`). Steht fest, dass keine Verbindung
zustande kam, oder kann der Push-Dienst gerade nicht, versucht es Vink weiter jede Minute.

Das Gerät speichert die Nummern auch über einen Neustart des Service Workers hinweg.
Vink selbst hält die Warteschlangen der einzelnen Geräte im Arbeitsspeicher. Startet Vink neu,
fehlt einem Gerät, was gerade bei ihm lag und ein anderes schon hatte. Was noch niemand hat,
steht in der Datenbank und kommt nach. Beim Beenden wartet Vink auf keines davon.

**Ersatzweg:** Ist kein Gerät angemeldet, oder wollte ein Gerät die
Mitteilung und keines hat sie bekommen, geht der Eingang an einen Webhook,
unverändert im Format von Alertmanager. So kann dort dieselbe Automation
stehen, die vorher Alertmanager direkt bediente. „Vorbei“ gibt es in diesem Format nicht: Dorthin geht
immer erst der Alarm, dann sein Ende.

Ein Ersatzweg aus Home Assistant gehört zum Schlüssel, der ihn eingerichtet
hat (`verbindung.ersatz_schluessel`). Kurz vor dem Versand prüft Vink dessen
`freigaben`. Die Integration bekommt auch Meldungen von Grafana im Format
von Alertmanager (Version 4). Ohne Details stellt Vink den Webhook nur aus
Status und Schwere zusammen. Solange noch etwas offen ist, zählt die
höchste Schwere unter den offenen Alarmen. Beim Widerruf löscht die
Datenbank den zugehörigen Ersatzweg.
Wer die Freigaben ändert, beendet damit auch die Ereignisströme des Schlüssels.
Beim Öffnen prüft Vink nach dem Eintragen des Stroms und vor der ersten
Mitteilung noch einmal, ob der Schlüssel und seine Freigaben weiter gelten.

**War niemand zu erreichen,** gilt der Alarm nicht als gemeldet. Ein verbundener
Alertmanager bekommt `503` und schickt ihn noch einmal. Alles andere holt der
Takt nach: gleich, dann nach einer Minute, drei, sieben und danach alle zehn, so lange,
bis es jemanden erreicht, den Alarm und danach die Entwarnung, oder beides in einem. Kommt er vorher aus der
Schlange eines Geräts an, ist er damit gemeldet. Auch ein Neustart
verliert nichts davon. Im Verlauf bleibt es eine Zeile. Wen Vink nicht abgleicht, den weist es
nicht ab: Er hielte sonst an dem fest, was er vorher wusste, und meldete
womöglich nie, dass ein Alarm vorbei ist oder wieder feuert.

## Offene Seiten

„Alles ruhig“ darf nur dastehen, solange es belegt ist. Dafür gibt es eine Regel
(`lib/frische.ts`): Was die Seite zeigt, reicht bis zur letzten Meldung, von der
sie weiß. Auf die Uhr sieht sie dabei nicht, sie zählt:

- **Die Nummer des Servers** steigt mit jeder Änderung an Alarmen und
  Stummschaltungen. Sie steht an jeder Seite (`frische`), an jeder Antwort auf
  eine Aktion und an jeder Meldung über `/live`, auch gleich nach dem Verbinden.
  Zeigt die Seite schon eine so hohe, lädt sie nicht noch einmal. So kostet eine
  eigene Aktion einen Abruf, und die Änderung von jemand anderem, die
  gleichzeitig kommt, trägt eine höhere und geht nicht verloren.
- **Die Zahl des Browsers** geht mit jedem Abruf hin und unverändert zurück. Beim
  Aufwachen zählt er hoch. Erst eine Antwort mit dieser Zahl war danach
  angefragt und darf wieder entwarnen. Auch ein aufgesetzter Finger und die Maus
  auf einem Verweis zählen hoch, denn SvelteKit lädt dabei vor und hebt die
  Antwort ohne Verfallszeit auf.

Kommt eine Seite ohne Netz aus dem Speicher (`lib/seitenwechsel.ts`), zählt der Browser hoch, ehe sie zu sehen ist
(`zweifeln`). Fragen darf er erst, wenn der Wechsel vorbei ist, sonst bräche das Nachladen ihn ab. Entwarnungen sind
auch „Behoben“ an einem Alarm und „Nichts stumm“: Beide hängen an derselben Regel.

Eine Schonfrist hat nur, was schon entwarnt dastand, als etwas gemeldet wurde. Es
bleibt, bis die Antwort kommt, höchstens fünf Sekunden: Sonst flackerte es bei
jeder Kleinigkeit. Neue Daten haben sie nicht.

**Das HTML, mit dem die App aufgeht,** war vielleicht lange unterwegs. Die Zahl am Symbol
fasst es erst an, wenn die Leitung dieselbe Nummer nennt oder die Seite selbst gefragt hat
(`bestaetigt`). Kommt auf dem Gerät eine Mitteilung an, sagt der Service Worker den offenen
Seiten, bei welcher Nummer Vink da stand. Enthalten sie die noch nicht, entwarnen sie
sofort nicht mehr. So erfahren sie es auch ohne Leitung.

`lib/nachladen.ts` sorgt dafür, dass die Seite aufholt: eins nach dem anderen,
mit Frist, und ob es angekommen ist, sagt nur die Zahl an den gezeigten Daten.
Scheitert es, bleibt die Seite stehen, wie sie ist. SvelteKit ersetzte sie sonst
durch die Fehlerseite, samt den Alarmen, die man schon kennt. Was als gescheitert
gilt, entscheidet `lib/behutsam.ts`: auch ein `429` von einem Proxy und ein Fehler
des Servers, der mit Status 200 in der ersten Zeile steckt. Nach fünf Sekunden
ohne Antwort heißt es „Stand unbekannt“.

Die Leitung ist davon getrennt (`lib/leitung.ts`). Reißt sie, versucht sie es mit
wachsender Pause neu. Solange sie nicht steht, fragt die Seite selbst, jeweils fünf
Sekunden nach der letzten Antwort. Was dabei ankommt, ändert am Verbinden nichts. Sie
steht erst, wenn Vink darüber gesagt hat, bei welcher Nummer es ist: Öffnen kann sie
auch ein Proxy davor, der dann alles zurückhält.

Ob der Server selbst Bescheid weiß, sagt der Abgleich mit Alertmanager
(`zahl_gilt` in `lib/server/alarme.ts`). Nach einem Neustart gilt nichts, bevor er
geantwortet hat, und nichts, solange er selbst noch anläuft. Dasselbe, solange die Quelle der
Regeln schweigt (`regeln.ts › regeln_pruefen`, jede Minute): Ist vmalert tot, laufen in
Alertmanager die Alarme ab, und seine leere Liste hieße nur, dass niemand mehr nachsieht. Überholen sich zwei Abgleiche, zählt der, der später fragte, auch
wenn er scheiterte. Eine Seite liest das vor der Datenbank: Gelänge er dazwischen,
stünde sonst „gilt“ neben den Alarmen von vorher.

**Ein Auftrag nennt, was er meint,** und der Server prüft es unmittelbar vor dem
Schreiben, einen nach dem anderen (`lib/server/stummschaltungen.ts`): genau dieser
Alarm zu genau diesem Mal, und er feuert noch (`alarm_stumm.ts`). Mit Alertmanager zählt,
was der gerade sagt, von einem neuen Mal erfährt die Datenbank erst später. Diese Regel, mit Gruppe, Name und Schwere. Verlängern bis
zu diesem Ende, nicht „eine Stunde mehr“. Passt es nicht mehr, geschieht nichts, und
die Seite sagt es. Dann darf ein Auftrag auch zu spät ankommen.
„Rückgängig“ gibt es nur, wenn der eigene Tipp etwas geändert hat, und es nimmt genau
das zurück, solange niemand etwas daran geändert hat.

**Ein Tipp geschieht einmal.** Der Browser gibt jedem eine Kennung mit, und Vink merkt sich
einen Tag lang, was es darauf geantwortet hat (`auftraege.ts`, Tabelle `auftrag`). Wiederholt
unterwegs jemand die Anfrage, bekommt er dieselbe Antwort, und getan wird nichts mehr, auch
nicht nach „Rückgängig“ oder einem Neustart. Ging Vink mittendrin aus, heißt es „unklar“:
Noch einmal wäre vielleicht zweimal.

**Geht die Antwort auf einen Tipp verloren**, weiß die Seite nicht, ob er wirkte. Das
sagt sie dann auch (`lib/aktion.ts`), lädt nach und zeigt, was gilt. Dasselbe, wenn der
Antwort der Kopf `x-vink-stand` fehlt: Dann kam sie von einem Proxy davor. Reißt es zwischen
Vink und Alertmanager, sieht der Server gleich in dessen Liste nach (`sicher_aendern`).
Steht es dort, hat es geklappt. Sonst ist auch das unklar: Vielleicht ist er noch
dabei. „Ging nicht“ heißt es nur, wenn es sicher ist.

Was unklar blieb, gleicht Vink nach 1, 3, 10 und 30 Sekunden noch einmal ab, danach wie
immer jede Minute. Taucht die Stummschaltung auf, steht sie damit auch auf den offenen Seiten.
Versucht es jemand inzwischen noch einmal, ersetzt der neue Tipp den alten: Kommt der doch
noch an, hebt Vink ihn wieder auf. So bleibt eine übrig, und „Rückgängig“ nimmt alles zurück.

Im Hintergrund ruht alles nach fünf Sekunden, die Leitung ist zu, die Uhren
stehen (`lib/leitung.ts`, `lib/uhr.svelte.ts`). Mitteilungen brauchen das nicht,
sie kommen über den Service Worker. Was an Alarmen neu ist, erfährt eine offene
Seite, bevor der Push hinausgeht: Sonst wartete sie mit, wenn der Push-Dienst hängt.

Eine Seite mit Alarmen gibt `locals.frische` in ihrem `load` weiter
(`tests/frische.test.ts` prüft das).

## Stummschalten

Ist Alertmanager verbunden, liegen Stummschaltungen **dort** und gelten auch
für seine anderen Empfänger. Sonst führt Vink sie selbst in
`stummschaltung`, mit denselben Abgleichern. `stummschaltungen.ts` ist die
eine Stelle dafür, die Seiten merken keinen Unterschied. Für Alarme, die nicht
über Alertmanager laufen, sortiert Vink in beiden Fällen selbst aus. Antwortet
Alertmanager nicht, gilt, was Vink zuletzt von ihm wusste, bis es dort abläuft.
Weiß es gar nichts von ihm, etwa nach einem Neustart, gilt nach fünf Minuten
keine Schaltung mehr: lieber einmal zu viel gemeldet als einmal zu wenig. Eine Liste von
vor der letzten Änderung gilt nie, auch wenn sie erst danach ankommt: Sonst wäre wieder
stumm, was jemand eben aufhob.

**„Außer Kritischem“** nennt jede Schreibweise, die Vink als kritisch liest
(`KRITISCH_REGEX`), in Zeichenklassen statt mit `(?i)`: Alertmanager und der Browser müssen
es gleich verstehen. „Regel stummschalten“ nimmt Kritisches ebenso aus, wenn die Regel keine
feste Schwere nennt, denn unter demselben Namen gibt es oft noch eine Stufe darüber. Was es
sonst noch trifft, steht vorher da (`trifft_auch`).

**„Meldet sich wieder“** heißt es nach dem Aufheben nur, wenn nichts anderes mehr greift
(`bleibt_stumm`): keine zweite Schaltung für dasselbe und kein anderer Grund, aus dem
Alertmanager den Alarm zurückhält.

**„Rückgängig“ nach dem Aufheben** gilt der Schaltung, auch wenn der Alarm
vorbei oder die Seite gewechselt ist. Alarm, Regel und „Stumm“ nutzen dieselben
Aktionen. Das angezeigte Ende muss beim Aufheben noch stimmen. Der Hinweis
merkt sich die tatsächlich aufgehobenen Kennungen und das bisherige Ende.
Auch in der letzten Minute bleibt dieses Ende beim Wiederherstellen erhalten.

**Wartung** ist eine Stummschaltung mit einem Kommentar, an dem Vink sie
wiedererkennt. Eine Planung kann aus mehreren Schaltungen bestehen
(Regelgruppen und Labels), zusammengehalten durch eine Kennung am Ende des
Kommentars. Absagen, verlängern und zurücknehmen gelten immer der ganzen Planung, auch
wenn die Seite nicht jeden Teil kannte. Jede trägt Schutz-Abgleicher, die Alarme über Vink
selbst laut lassen (`alertname!~"Vink.+"`, Gruppe `vink`). Der Auftrag nennt mit, was die
Auswahl im Blatt traf (`trifft_text`). Hat jemand die Bereiche inzwischen geändert, lehnt Vink
ab, und das Blatt zeigt die neuen.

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

**Anklopfen (`klopfen.ts`)** spart das Kopieren des Schlüssels. Es geht
ohne Anmeldung, deshalb zählt nur, wer wirklich nebenan wohnt und gerade klopft:
Vink rechnet die Adresse von Pleje aus der eigenen aus (`lib/nachbar.ts`) und
fragt dort nach, ob der Schlüssel einer vom Klopfen ist. Ein Fremder kann so weder
eine Frage auf den Bildschirm bringen noch Vink eine Adresse seiner Wahl abrufen
lassen, und wer irgendeinen Schlüssel von Pleje hat, auch nicht.

Wer auf „Verbinden“ tippt, vertraut der Adresse daneben, und nur dort klopft es.
„Erlauben“ schützt die App, bei der es klopft. Was unter der Nachbaradresse steht,
könnte sich auch selbst eintragen. Deshalb tauscht Vink nur einen ganzen Namen: Aus
`vink-mueller.duckdns.org` wird kein `pleje-mueller.duckdns.org`, das könnte sich jeder
holen. `pleje.duckdns.org` kann trotzdem jemand Fremdem gehören.

Der Schlüssel vom Klopfen ist ein Einmalschlüssel: Er hat den Bereich `klopfen` und
taugt nur dazu, sich einmal einzutragen, und zwar mit der Adresse, bei der geklopft
wurde. Er endet immer, nach fünf Minuten oder beim Abbrechen. Beim „Erlauben“ wird er
gegen einen eigenen getauscht, auf demselben Weg wie ein geliehener von Home
Assistant. Geht das schief, steht hier wieder, was vorher dastand.

Abbrechen gewinnt, auch wenn drüben im selben Augenblick jemand erlaubt. Eine Absage
geht bis zu viermal hinaus, wenn sie nicht ankommt, und trennt nur, was über dieses
Klopfen kam: Bis dahin kann längst wieder jemand verbunden haben. Wer klopft, steht nur
im Speicher, nach einem Neustart klopft man noch einmal.

`lib/nachbar.ts`, `klopfen.ts`, `kurz.ts` und ihre Tests sind in Kvit, Pleje, Styr und Vink
gleich. Was hier anders ist, steht in `klopfen_hier.ts`.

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

Gleich nach ihrem Start hat die Quelle noch keine Regel ausgewertet. Beide nennen dann das
Jahr 1, und vmalert sagt trotzdem `ok`. In Vink heißt eine solche Regel „Noch nicht geprüft“,
nie „Ruhig“ (`ungeprueft`).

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
| Aufträge | `auftrag`, was jemand getippt hat und was Vink darauf sagte |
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
