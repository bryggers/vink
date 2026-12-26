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

`git pull` holt den Stand von `main`, auch zwischen zwei
[Releases](https://github.com/bryggers/vink/releases). Wer lieber bei denen
bleibt, nimmt stattdessen die Nummer, hier die von 0.4.4:

```sh
git fetch --tags
git checkout v0.4.4
docker compose up -d --build vink
```

Danach geht `git pull` erst wieder nach `git checkout main`.

## Sicherung

Wichtig sind zwei Dinge: die Datenbank und `/geheim` mit dem
Datenbank-Passwort und den VAPID-Schlüsseln. Beides sichert
[docker/sicherung/backup_run.sh](../docker/sicherung/backup_run.sh), prüft den
Dump und räumt nach 30 Tagen auf. Per Cron, hier für ein Repo unter
`/opt/vink`:

```
10 3 * * * root VINK_DIR=/opt/vink/docker VINK_BACKUP_ZIEL=/backup/vink /opt/vink/docker/sicherung/backup_run.sh
```

`VINK_DIR` ist der Ordner mit deiner Compose-Datei; die übrigen Einstellungen
stehen im Kopf des Skripts.
[push_backup_metrics.sh](../docker/sicherung/push_backup_metrics.sh) meldet
auf Wunsch das Alter der jüngsten Sicherung an Prometheus oder
VictoriaMetrics. Die Sicherung enthält Geheimnisse, also nicht offen
herumliegen lassen.

Von Hand, etwa vor einem Update:

```sh
docker compose exec -T db pg_dump -U vink vink | gzip > vink-$(date +%Y%m%d).sql.gz
```

**Zurückspielen** in eine leere Datenbank:

```sh
docker compose stop vink
docker compose exec -T db psql -U vink -d postgres -c 'drop database vink' -c 'create database vink'
gunzip -c vink-20270105.sql.gz | docker compose exec -T db psql -q -U vink -d vink
docker compose start vink
```

**Auf einem neuen Rechner** zuerst `/geheim` zurückholen, noch bevor die
Datenbank zum ersten Mal startet: Sie übernimmt daraus ihr Passwort, und die
Geräte behalten ihre Mitteilungen.

```sh
docker compose run --rm -T --no-deps --user root --entrypoint tar vink xzf - -C / < geheim-20270105-031000.tar.gz
docker compose up -d --wait db
gunzip -c vink-db-20270105-031000.sql.gz | docker compose exec -T db psql -q -U vink -d vink
docker compose up -d
```

Im Tailscale-Beispiel ist `geheim` ein Ordner neben der Compose-Datei, dort
genügt für den ersten Schritt `sudo tar xzf geheim-….tar.gz`.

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
- Sitzungen, Schlüssel, Einladungen und Passwort-Links speichert Vink nur als
  Hash, Passwörter als Argon2id. Tokens für verbundene Quellen, der Schlüssel
  für Pleje und Refresh-Tokens des Anmeldedienstes liegen im Klartext in der
  Datenbank und damit auch in der Sicherung, denn Vink muss sie benutzen. Ins
  Log kommt nichts davon.
- Der Container läuft nicht als root und braucht keine besonderen Rechte.
