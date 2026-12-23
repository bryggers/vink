# Änderungsverlauf

Neue Einträge oben. Vor einem Update lesen, was unter „Beim Update“ steht.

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
