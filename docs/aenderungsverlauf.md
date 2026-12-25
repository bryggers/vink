# Änderungsverlauf

Neue Einträge oben. Vor einem Update lesen, was unter „Beim Update“ steht.

## 0.4.0 (2026-12-25)

**Vink sieht aus und bewegt sich wie eine App von iOS 27.**

- Karten sind runder, einzeilige Zeilen überall gleich hoch, Trennlinien enden vor dem Rand. Überschriften, Schalter und Umschalter haben die Maße von iOS.
- Die angetippte Zeile bleibt grau, bis die Seite da ist, und blendet beim Zurückkommen aus. Dauert ein Wechsel länger als 0,8 Sekunden, dreht sich oben ein Kringel. „‹ …“ und die Knöpfe oben stehen still, nur der Inhalt schiebt.
- Jeder Bereich merkt sich zehn Minuten lang, wo man war. Noch ein Tipp auf ihn führt an seinen Anfang.
- Wer ein Blatt mit Getipptem schließt, wird gefragt: „Änderungen verwerfen“ oder „Weiter bearbeiten“. „Sichern“ ist grau, solange es nichts zu sichern gibt. „Wartung planen“, ein neuer Bereich und ein neuer Schlüssel öffnen gleich mit Tastatur.

**Ein stummer kritischer Alarm ist nicht mehr „Alles ruhig“.** Oben steht dann „1 kritischer Alarm aktiv, stummgeschaltet.“ Bei stummen Warnungen bleibt es ruhig.

**Ein Alarm ist jetzt „aktiv“ und „feuert“ nicht mehr**, überall in der App. An der Schnittstelle ändert sich nichts, dort heißt der Zustand weiter `feuert`.

Dazu:

- Zahl und Einheit bleiben in einer Zeile, kein Absatz endet mit einem einzelnen Wort und keine Zeile beginnt mit dem Punkt zwischen zwei Angaben.
- Wer etwas stummgeschaltet hat, steht mit Namen da statt mit dem Benutzernamen.
- Dieselbe Sache heißt überall gleich: „Nur diesen“, „Erneut versuchen“, „Keine Verbindung zu Vink.“, „… gibt es nicht mehr.“ „Löschen“ heißt, dass es danach weg ist.

**Beim Update** ist nichts zu tun, es gibt keine Migration.

## 0.3.10 (2026-12-25)

**Ohne Netz entwarnt nichts mehr.** 0.3.9 zeigt dann, was auf einer Seite zuletzt stand, und das ging in drei Fällen zu weit:

- Wechselte man ohne Netz schnell hintereinander die Bereiche, konnte dabei „Alles ruhig“ von vorhin stehen bleiben. Jetzt heißt es sofort „Prüfe Alarme …“, auch auf der Seite, auf der Vink bleibt, und es fragt neu, bis es Antwort hat.
- Ein Alarm hieß „Behoben“ und die Seite „Stumm“ versprach „Jeder Alarm meldet sich“, obwohl das längst nicht mehr stimmen musste. Bekommt Vink nichts heraus, steht dort jetzt „Stand unbekannt“.
- Ein Proxy, der eine 404 im Format von SvelteKit schickt, ersetzte beim Nachladen die Liste der Alarme.
- Antwortete das Netz eine Weile gar nicht, blieb der erste Tipp danach manchmal bis zu zwanzig Sekunden hängen.

## 0.3.9 (2026-12-25)

**Keine falsche Entwarnung mehr.** „Alles ruhig“ stand manchmal noch da, obwohl Vink schon einen Alarm kannte oder gerade gar nichts wissen konnte:

- nach dem Aufwachen, bis die erste Antwort kam. Jetzt steht dort sofort „Prüfe Alarme …“, und kommt keine Antwort, nach fünf Sekunden „Stand unbekannt“ mit „Erneut versuchen“,
- nach einem abgebrochenen Tipp auf „Aktiv“ oder auf „‹ Aktiv“: Der nächste Tipp zeigte den Stand von damals,
- wenn der Alarm kam, während „Aktiv“ gerade lud,
- solange der Push-Dienst nicht antwortete: Offene Seiten erfuhren den Alarm erst danach,
- wenn das Netz fehlte, während Vink offen war. Es stand nur das Band „Keine Live-Verbindung“ dabei,
- solange Alertmanager nicht antwortete, und gleich nach einem Neustart von Vink, bis er zum ersten Mal geantwortet hatte. Das Band darüber nannte außerdem die Zeit des letzten Versuchs statt des letzten Abgleichs, der gelang,
- solange nur die Live-Verbindung fehlte. Jetzt fragt die Seite dann alle fünf Sekunden selbst nach,
- unter Regeln: „Alle … Regeln ruhig“ neben einem Alarm, der eben kam.

**Ein Tipp trifft immer das, wofür er gedacht war.** War „Wie lange stumm?“ offen und eine Mitteilung führte zu einem anderen Alarm, blieb das Blatt stehen, und „1 Stunde“ galt dem neuen, mit „Alle dieser Art“ sogar für seine ganze Art. Jetzt schließt es sich. Auch wenn ein Tipp lange unterwegs ist, trifft er nichts anderes mehr:

- Ist der Alarm inzwischen behoben und brennt es neu, bleibt der neue laut.
- Heißen zwei Regeln gleich und ihre Reihenfolge ändert sich, gilt „Regel stummschalten“ weiter der, die dasteht.
- „+1 Std.“ nennt das neue Ende. Kommt es zweimal an, bleibt es bei einer Stunde, und was jemand gerade aufgehoben hat, wird davon nicht wieder stumm.

Dazu:

- Nach dem Aufwachen ist ein neuer Alarm nach einer statt nach zwei Anfragen da. Scheitert das Nachladen, bleibt die Seite mit den bekannten Alarmen stehen, auch beim Herunterziehen: Bisher war sie ohne Netz danach ganz weg.
- „Eine Stunde stumm“ zeigt an der Zeile, dass es arbeitet. Geht die Antwort verloren, heißt es, dass es unklar ist, und nicht mehr „noch laut“ oder „nicht angenommen“. Ob der Alarm stumm ist, zeigt die Zeile. Das gilt auch, wenn es zwischen Vink und Alertmanager hakt.
- Schalten zwei denselben Alarm zugleich stumm, gibt es eine Stummschaltung statt zwei. „Rückgängig“ steht nur bei dem, der sie gesetzt hat, und nimmt sie nur zurück, solange niemand etwas daran geändert hat.
- Feuert nur Stummgeschaltetes, heißt es unter „Alles ruhig“ nicht mehr „Kein Alarm feuert“.
- Fällt die Quelle der Regeln aus, während eine Regel offen ist, bleibt sie stehen, statt der Fehlerseite zu weichen.
- Die Zahl am App-Symbol ändert sich nur noch, wenn sie belegt ist.
- Sagt Alertmanager nach einem Neustart nicht, seit wann er läuft, meldet Vink nichts mehr als behoben, nur weil es in seiner noch leeren Liste fehlt.
- Nach einer eigenen Aktion lädt die Seite einmal statt zweimal, und ein aufgesetzter Finger lädt in „Aktiv“ keinen Alarm mehr vor.
- Am Alarm springt nichts mehr, wenn Kurve oder Pleje-Karte nachkommen, und nach „Zurück“ steht die Seite wieder dort, wo man war.
- „Aufheben“ und „Stummschalten“ gelten immer dem Alarm, der dasteht, auch wenn es gerade schon zurück zur Liste geht. Kommt die Antwort erst dort an, holt sie einen nicht mehr zurück.
- Dasselbe gilt für „Rückgängig“ nach dem Stummschalten einer Regel.
- Im Hintergrund ruhen Uhren und Ereigniskanal nach fünf Sekunden.
- Programme an `/api/v1/ereignisse` bekommen zu einem neuen Alarm `alarme` jetzt zweimal: bevor die Mitteilung hinausgeht und danach. Wer die Verbindung hält, aber nicht liest, wird getrennt.

**Ohne Netz bleibt Vink stehen.** Tippte man unterwegs auf einen anderen Bereich, wich bisher die ganze App einer leeren Seite „Keine Verbindung“, ohne Leiste und ohne Weg zurück.

- Jetzt steht da, was dort zuletzt stand, mit der Uhrzeit dazu. Entwarnen kann eine solche Seite nicht. War man dort noch nicht, bleibt Vink, wo es ist, und sagt warum.
- Eben aufgewacht ist das Netz oft ein, zwei Sekunden später da. So lange versucht es Vink, und der Tipp gilt.
- Auch was man beim Start antippt, bevor die App ganz da ist, geht nicht mehr verloren.

**Bedient sich am iPhone wie eine App von iOS.** Am Aussehen ändert sich nichts.

- Blätter, Zeilen und das Herunterziehen folgen dem Finger, federn und lassen sich mitten in der Bewegung wieder greifen. Ein kurzer Schnipp schließt ein Blatt, auch aus seinem Inhalt heraus.
- Im Menü nach langem Druck darf der Finger liegen bleiben, auf einen Eintrag gleiten und dort loslassen.
- Zurückwischen bei offenem Blatt schließt nur das Blatt. Bisher war die Seite darunter mit weg.
- Die Leiste unten bleibt beim Seitenwechsel stehen, und „‹ …“ schiebt immer zurück. Ein Tipp darauf gilt auch mitten in der Bewegung, zwei schnelle gehen nicht mehr zwei Seiten zurück.
- Das Profilbild steht wieder über den Einstellungen und schließt sie. Es war hinter dem Blatt verschwunden, und zum Schließen war nichts mehr da.
- Felder verschwinden nicht mehr hinter der Tastatur. Die Eingabetaste führt am iPhone und iPad ins nächste Feld und sichert erst im letzten.
- Lehnt Vink etwas ab, rückt die Meldung ins Bild. In langen Blättern stand sie oft außerhalb, und „Sichern“ wirkte tot.
- „Schwelle ausprobieren“ versteht „80 %“ und „1.234,5“, und das Ergebnis steht nicht mehr hinter der Tastatur.
- Unter Kontextmenü und Auswahl rollt die Seite nicht mehr mit.
- Nach einem Update holt sich eine offene App die neue Fassung beim nächsten Tipp selbst, bisher erst, wenn jemand sie wegwischte.
- Bei großer Schrift, quer und mit „Kontrast erhöhen“ ist wieder alles zu lesen und zu treffen.

**Betrieb**

- `docker/sicherung/backup_run.sh` meldete „OK“, wenn die Datenbank lief, Vink aber nicht. Dann fehlte `/geheim` samt VAPID-Schlüsseln in der Sicherung. Jetzt scheitert sie hörbar. Wer das Skript kopiert hat, holt sich die neue Fassung.

**Beim Update** ist nichts zu tun, es gibt keine Migration. Vink am iPhone einmal ganz schließen und neu öffnen, danach holt es sich neue Fassungen selbst.

## 0.3.8 (2026-12-24)

- **Die Leiste unten sitzt am iPhone fest in der Mitte.** In einer Schwester-App mit derselben Leiste lag einmal ihre linke Hälfte neben dem Schirm: Safari hatte die Verschiebung, mit der sie zentriert war, doppelt gerechnet. Jetzt kommt sie ohne aus. Zu sehen ist sonst kein Unterschied.

## 0.3.7 (2026-12-24)

- **Ein Tipp auf eine Mitteilung öffnet am iPhone und iPad jetzt den Alarm**, auch wenn Vink schon läuft. Bisher kam Vink dann nur nach vorn und zeigte, was zuletzt offen war: iOS sagte niemandem, dass jemand getippt hatte ([WebKit 268797](https://bugs.webkit.org/show_bug.cgi?id=268797)). Jetzt nennt die Mitteilung ihr Ziel, und iOS öffnet es selbst (ab iOS 18.4).
- Lag Vink stundenlang im Hintergrund, lässt iOS das Ziel manchmal trotzdem fallen. Dann bietet Vink die Mitteilung unten an: „Zuletzt gemeldet: …“, mit „Ansehen“.
- **Mit der Entwarnung geht die alte Mitteilung weg.** Gedacht war das immer so, aber iOS ließ „Batterien schwach“ neben „Behoben: Batterien schwach“ liegen. Auch eine Erinnerung ersetzt jetzt die vorige. Feuert von derselben Alarmart noch etwas anderes, bleibt dessen Mitteilung.
- Wacht das Netz erst nach der App auf, versucht es die Seite „Keine Verbindung“ in den ersten Sekunden öfter.
- Beim Update: Vink am iPhone einmal ganz schließen und neu öffnen, sonst gilt noch der alte Weg.

## 0.3.6 (2026-12-24)

- Wer Vink vom Home-Bildschirm öffnet und einem Link nach Pleje, Home Assistant, Grafana, vmalert oder Prometheus folgt, landet jetzt in Safari. Bisher ging ein Fenster innerhalb von Vink auf, in dem man nicht angemeldet war. Das gilt ab iOS 17 und für Adressen mit `https`, im Browser ändert sich nichts.

## 0.3.5 (2026-12-24)

Ein Durchgang gegen Fehler, mit nachgebauten Störungen und Proben im Browser.
Neue Funktionen gibt es keine.

**Alarme, die nicht ankamen**

- Riss die Verbindung zum Push-Dienst mitten in seiner Antwort ab, wartete Vink für immer, und bis zum Neustart kam kein weiterer Alarm. Jetzt gilt er nach acht Sekunden als verstummt.
- Waren Push-Dienst und Ersatzweg zugleich nicht zu erreichen, galt der Alarm trotzdem als gemeldet. Jetzt holt Vink ihn nach. Ein verbundener Alertmanager bekommt dafür 503 und versucht es von selbst noch einmal.
- Ein sehr langer Alarmtext überschritt die Grenze des Push-Dienstes und kam nirgends an. Vink kürzt ihn jetzt.
- Bei 429, 5xx oder einem Abriss versucht Vink es gleich noch einmal. Antwortet ein Ziel gar nicht, hält es die übrigen Alarme weniger lange auf.
- Ein vertippter VAPID-Kontakt oder ein Nullzeichen in einem Label ließ jeden Alarm scheitern.

**Falsche Entwarnungen**

- Nach einem Neustart von Alertmanager ist seine Liste erst leer. Vink meldete dann „behoben“ für alles, was noch brannte. Jetzt wartet es, bis Alertmanager zehn Minuten läuft.
- Kamen Webhook und Abgleich zugleich, konnte Behobenes wieder aufleben oder Neues verschwinden.
- Nannte Grafana bei der Entwarnung einen anderen Beginn, feuerte der Alarm für immer weiter.
- Dienten Schlüssel für Grafana und eigene Apps zugleich, entwarnte die App die Alarme von Grafana.
- Meldeten zwei Quellen einen Alarm mit demselben Namen, ersetzte die Entwarnung der einen auf dem Handy den Alarm der anderen.

**Stumm und laut**

- „Nur kritische, mit Entwarnung“ bekam nie eine Entwarnung.
- „Bis morgen, 8 Uhr“ galt am Abend vor der Sommerzeit einen Tag zu lang.
- Eine Wartung „außer Kritischem“ verschluckte `CRITICAL`, wenn sonst alle `critical` schreiben.
- Ein abgebrochener Wisch schaltete einen Alarm stumm, zweimal Tippen legte zwei Schaltungen an.

**In der App**

- „Alles ruhig“ blieb stehen, wenn Vink neu gestartet war, das VPN fehlte oder iOS die App eingefroren hatte. Jetzt verbindet sich die Seite selbst wieder, und solange das nicht geht, steht es da.
- Nach der Anmeldung mit Passwort kam bis zum nächsten Laden nichts live an.
- Mitteilungen stehen nur dann auf „an“, wenn Vink das Gerät wirklich kennt.
- Fehlt das Netz, bleibt die Seite stehen, statt der Fehlerseite zu weichen. Kommt das Abmelden nicht an, bleibt alles, wie es war.
- Eine erst geplante Wartung steht am Alarm nicht mehr als „stumm“.

Dazu Schutz-Kopfzeilen auf jeder Antwort, und Einladungen und Links werden geprüft, bevor das teure Verschlüsseln des Passworts beginnt.

**Beim Update:** Meldet eine Regel gescheiterte Zustellungen von Alertmanager
(`alertmanager_notifications_failed_total`), schlägt sie jetzt auch an, wenn
Vink niemanden erreicht hat.

## 0.3.4 (2026-12-23)

- Auf „Aktiv“ und „Stumm“ gleitet alles weich nach, wenn ein Alarm behoben, stummgeschaltet oder aufgehoben wird. Bisher sprangen die Gruppen darunter, und eine ganze Gruppe verschwand schlagartig.

## 0.3.3 (2026-12-22)

- Trennt man Pleje genau dann, wenn sich eine Seite neu anmeldet, kennen sich danach beide oder keiner. In seltenen Fällen hielt Pleje die Verbindung bisher weiter für bestehend.

## 0.3.2 (2026-12-22)

Nachgebessert rund um Konten und Schlüssel. Zu sehen ist davon nichts.

- Sitzungen stehen nur noch als Prüfsumme in der Datenbank. Wer sie oder eine Sicherung liest, ist damit nicht mehr angemeldet.
- Entfernten sich zwei Personen im selben Moment gegenseitig, blieb niemand übrig. Jetzt gewinnt eine.
- Beim Ändern des Passworts gilt dieselbe Bremse wie beim Anmelden, und ein offener Link zum neuen Passwort verfällt.
- Antwortet die Datenbank nicht, zählt das nicht mehr als falsches Passwort.
- Offene Ereignisströme enden mit ihrem Schlüssel oder ihrer Sitzung. Bisher hörte ein widerrufener Schlüssel weiter mit, bis die Verbindung abriss.

**Beim Update** bleiben alle angemeldet. Wer danach auf eine ältere Fassung
zurückgeht, muss sich neu anmelden.

## 0.3.1 (2026-12-22)

Die Verbindung zu Pleje hält jetzt auch, wenn sich beide im selben Moment
melden oder jemand währenddessen trennt.

- Meldeten sich Vink und Pleje zugleich, konnte einer am Ende einen Schlüssel haben, der nicht mehr galt.
- Vermittelt Home Assistant und klappt es nicht gleich, tauscht Vink den geliehenen Schlüssel beim nächsten Versuch. Bisher behielt es ihn für immer.
- Trennt Home Assistant oder ein Skript die Verbindung, erfährt es auch Pleje.
- Pleje darf seine Verbindung mit dem eigenen Schlüssel erneuern. Bisher bekam es 403 und zeigte Vink als „nur in eine Richtung“.
- Ein Link, der keine Webadresse ist, wird nicht mehr gespeichert.

## 0.3.0 (2026-12-22)

- **Pleje verbinden** (Einstellungen › Apps): Am Alarm steht, welche Batterie ein Gerät braucht, ob sie im Vorrat ist und wann sie zuletzt gewechselt wurde, oder welche Aufgabe überfällig ist. „Batterie gewechselt“, „Als erledigt eintragen“ und „Auf die Einkaufsliste“ gehen gleich dort, mit Rückgängig. Zelle und Vorrat stehen auch in der Mitteilung und in „Aktiv“. Umgekehrt kann Pleje Überfälliges als Alarm melden. Vorrat und Einkaufsliste kommen aus Styr ([verbindungen.md](verbindungen.md)).
- **Home Assistant** bekommt eine eigene Integration, dazu Schnittstelle zum Stummschalten, für Wartung und zum Zuhören ([api.md](api.md)).
- Alarme mit der Anmerkung `home_assistant` führen mit einem Tipp dorthin.
- Endet ein stummgeschalteter Alarm, kommt keine Entwarnung mehr, auch ohne Alertmanager.
- „Wartung jetzt“ lässt Alarme über Vink selbst laut, wie eine geplante Wartung schon immer.
- Neue Variable, freiwillig: `EIGENE_ADRESSE`.

## 0.2.0 (2026-12-22)

Die erste Fassung für andere. Vorher lief Vink nur in einem Haushalt.

- **Lokale Konten:** Anmeldung mit Benutzername und Passwort, erstes Konto beim ersten Öffnen, weitere Personen per Einladungslink, Link zum neuen Passwort. OpenID Connect geht weiter, allein oder daneben, mit Regeln, wer ein Konto bekommt.
- **Quellen in der App verbinden** (Einstellungen › Quellen): Alertmanager, Regeln aus vmalert oder Prometheus, Messwerte, Ersatzweg. Vink prüft beim Verbinden, ob dort das Richtige antwortet. Alles ist freiwillig.
- **Grafana** als Absender, über einen Contact Point „Webhook“.
- **Eigene Apps und Skripte** melden ihren Stand mit `PUT /api/v1/alarme`; lesen geht mit `GET /api/v1/alarme` und `GET /api/v1/info` ([api.md](api.md)).
- **Schlüssel** für Absender und Programme (Einstellungen › Schlüssel), mit dem fertigen Eintrag zum Kopieren.
- **Stummschalten ohne Alertmanager:** Ist keiner verbunden, führt Vink die Schaltungen selbst.
- **Eigene Bereiche** (Einstellungen › Bereiche) statt fest eingebauter. Ohne eigene ist jede Regelgruppe ein Bereich.
- **`/metrics`** für Prometheus, zusätzlich zum Schicken an `METRIK_URL`.
- Docker-Compose-Datei, die ohne Vorbereitung startet, und Beispiele mit Tailscale und mit kompletter Überwachung.

**Beim Update von 0.1:** Die Migration benennt `benutzer.authentik_sub` in
`oidc_sub` um und läuft von selbst. Umbenannte Variablen:

| Alt | Neu |
|---|---|
| `VMALERT_URL` | `REGELN_URL` |
| `VMALERT_OEFFENTLICH` | `REGELN_OEFFENTLICH` |
| `VM_URL` | `MESSWERTE_URL` |
| `HA_ERSATZ_URL` | `ERSATZ_URL`, dazu `ERSATZ_NAME` |

`ALERTMANAGER_URL`, `REGELN_URL` und `MESSWERTE_URL` haben **keine Vorgabe
mehr**. Wer sich auf `http://alertmanager:9093`, `http://vmalert:8880` oder
`http://victoria-metrics:8428` verlassen hat, trägt sie ein oder verbindet sie
in der App. Sonst fehlen Regeln, Kurven und der Abgleich, ohne dass etwas
einen Fehler meldet.

Neue Konten über OIDC brauchen jetzt eine Einladung; wie bisher geht es mit
`OIDC_ANMELDUNG=alle`. Die Bereiche einmal unter Einstellungen › Bereiche
anlegen.

## 0.1.0 (2026-12-18)

Die erste Fassung für den eigenen Haushalt: Alarme aus Alertmanager per Web
Push, Ansicht, Verlauf, Stummschalten, geplante Wartung, Regeln aus vmalert,
Verlaufskurve, „Schwelle ausprobieren“ und Nachtruhe.
