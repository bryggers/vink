# Betrieb

Alle Befehle laufen im Ordner mit der Compose-Datei (`docker/`).

## Aktualisieren

```sh
git pull
docker compose up -d --build vink
```

Vorher sichern. Migrationen laufen beim Start, vor dem Server; scheitert
eine, startet Vink nicht und lässt die Datenbank, wie sie war. Was sich
geändert hat, steht im [Änderungsverlauf](aenderungsverlauf.md).

## Sicherung

Wichtig sind zwei Dinge: die Datenbank und das Volume `geheim` mit dem
Datenbank-Passwort und den VAPID-Schlüsseln.

```sh
docker compose exec -T db pg_dump -U vink vink | gzip > vink-$(date +%Y%m%d).sql.gz
docker compose exec -T vink tar czf - -C / geheim > vink-geheim.tar.gz   # einmal genügt
```

Beides enthält Geheimnisse, also nicht offen herumliegen lassen. Für den
täglichen Lauf per Cron gibt es im Tailscale-Beispiel ein fertiges Skript mit
Prüfung und Aufräumen,
[backup_run.sh](../docker/beispiele/tailscale/backup_run.sh).

**Zurückspielen** in eine leere Datenbank:

```sh
docker compose stop vink
docker compose exec -T db psql -U vink -d postgres -c 'drop database vink' -c 'create database vink'
gunzip -c vink-20270105.sql.gz | docker compose exec -T db psql -q -U vink -d vink
docker compose start vink
```

## Vink selbst überwachen

Eine App, die nicht läuft, kann das nicht melden. Wer sich auf Vink verlässt,
gibt Alertmanager für Alarme über Vink deshalb einen zweiten Weg, etwa
E-Mail:

```yaml
route:
  receiver: vink
  routes:
    - matchers: [ 'alertname=~"Vink.+"' ]
      receiver: mail
```

Fertige Regeln stehen in
[docker/beispiele/komplett/regeln/vink.yml](../docker/beispiele/komplett/regeln/vink.yml).
Heißt ihre Gruppe `vink`, nimmt Vink sie von jeder Wartung aus.

Die Zahlen dafür gibt es auf zwei Wegen:

- **Prometheus fragt ab:** `GET /metrics` mit einem Schlüssel „Nur lesen“.
  Der fertige Eintrag für `scrape_configs` steht in der App beim Anlegen des
  Schlüssels.
- **Vink schickt sie** jede Minute an `METRIK_URL`, etwa
  `http://victoriametrics:8428/api/v1/import/prometheus`.

| Metrik | Bedeutung |
|---|---|
| `vink_aktiv{art="alle"\|"laut"\|"kritisch"}` | Feuernde Alarme: alle, ohne stummgeschaltete, davon kritische |
| `vink_geraete` | Geräte, die Mitteilungen bekommen |
| `vink_eingaenge_total` | Angenommene Webhooks und Standmeldungen seit dem Start |
| `vink_ersatz_fehler_total` | Gescheiterte Versuche über den Ersatzweg seit dem Start |
| `vink_abgleich_ok` | 1, wenn der letzte Abgleich mit Alertmanager gelang. Fehlt, wenn keiner verbunden ist |
| `vink_metriken_zeitstempel` | Wann die Zahlen entstanden |

Für eine einfache Prüfung von außen genügt `GET /gesundheit`: `ok` mit Status
200, solange die Datenbank antwortet. Dieselbe Prüfung macht Docker alle 30
Sekunden selbst.

## Was im Log steht

`docker compose logs vink`. Je Eingang eine Zeile, dazu, was schiefging:

```
[eingang] firing PlatteFastVoll: 1 feuernd, 0 behoben → 2 Gerät(e)
[push] an iPhone fehlgeschlagen: …
[verbindung] alertmanager: http://alertmanager:9093 (Fassung 0.35.0).
```

Dasselbe steht in der App: **Verlauf › Mitteilungen** zeigt je Mitteilung den
Weg, **Einstellungen** je Gerät den letzten Fehler des Push-Dienstes.

## Wie lange Vink was behält

| Was | Wie lange |
|---|---|
| Behobene Alarme, Mitteilungen | ein Jahr |
| Eigene Stummschaltungen, abgelaufen | 30 Tage |
| Sitzungen | 90 Tage ohne Benutzung |

## Sicherheit

- Vink gehört ins eigene Netz oder hinter ein VPN. Es ist für den Betrieb
  hinter HTTPS gebaut, aber nicht dafür, im offenen Internet Angriffe
  auszuhalten.
- Alarmtexte verraten viel über eine Anlage. In einer Mitteilung gehen sie
  verschlüsselt über den Push-Dienst von Apple, Google oder Mozilla; lesen
  kann sie nur das Gerät.
- Schlüssel, Einladungen und Passwort-Links speichert Vink nur als Hash,
  Passwörter als Argon2id. Tokens für verbundene Quellen und Refresh-Tokens
  des Anmeldedienstes liegen im Klartext in der Datenbank, denn Vink muss sie
  benutzen. Sie stehen damit auch in der Sicherung.
- Der Container läuft nicht als root und braucht keine besonderen Rechte.
