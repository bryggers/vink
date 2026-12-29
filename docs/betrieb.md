# Betrieb

Alle Befehle laufen im Ordner mit der Compose-Datei.

## Aktualisieren

```sh
docker compose pull && docker compose up -d
```

Vorher sichern. Migrationen laufen beim Start, vor dem Server; scheitert
eine, startet Vink nicht und lässt die Datenbank, wie sie war. Was sich
geändert hat, steht im [Änderungsverlauf](aenderungsverlauf.md).

Wer lieber bei einer bestimmten Fassung bleibt, trägt sie in `.env` ein, etwa
`VINK_IMAGE=ghcr.io/bryggers/vink:0.6.2`. Welche es gibt, steht bei den
[Releases](https://github.com/bryggers/vink/releases).

## Sicherung

Mit der Standarddatei läuft ein dritter Dienst. Er sichert zwischen 3 und 4 Uhr
die mitgelieferte Datenbank und das Volume `geheim`. Er prüft den Dump und
löscht erst nach einer erfolgreichen Sicherung Stände ab 30 Tagen.
Pro Tag gibt es einen Stand. Vorzeitig sichern geht mit
`docker compose run --rm sicherung jetzt`. Die Meldungen stehen in
`docker compose logs sicherung`.

Kopiere `sicherungen/`, deine `.env` und die Compose-Dateien, auch eine
`docker-compose.override.yml`, regelmäßig verschlüsselt auf einen anderen
Rechner. Die Dateien enthalten Schlüssel.
Für eine externe Datenbank brauchst du eine eigene Sicherung.

Auf einem leeren Rechner vor dem ersten Start die Dateien zurückkopieren.
Steht in der `docker-compose.override.yml` ein gemeinsames Netz, legst du es
zuerst an, etwa mit `docker network create bryggers`.
Das Datum aus `sicherungen/vink-JJJJ-MM-TT` einsetzen.

```sh
docker compose run --rm sicherung zurueck 2026-12-28 &&
docker compose up -d
```

Der erste Befehl startet die Datenbank, prüft die Prüfsummen und spielt den
Stand in einer Transaktion ein. Die Datenbank behält ihr neues Passwort.
Die Schlüssel für Mitteilungen kommen aus der Sicherung. Bei vorhandenen
Tabellen bricht der Befehl ab.

## Alternative mit eigener Sicherung

Wichtig sind zwei Dinge: die Datenbank und `/geheim` mit dem
Datenbank-Passwort und den VAPID-Schlüsseln. Beides sichert
[docker/sicherung/backup_run.sh](../docker/sicherung/backup_run.sh), prüft den
Dump und räumt nach 30 Tagen auf. Einmal neben die Compose-Datei legen, hier
unter `/opt/vink`, dann per Cron:

```
10 3 * * * root VINK_DIR=/opt/vink VINK_BACKUP_ZIEL=/backup/vink /opt/vink/backup_run.sh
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
docker compose stop vink &&
docker compose exec -T db psql -U vink -d postgres -c 'drop database vink' -c 'create database vink' &&
gunzip -c vink-20270105.sql.gz | docker compose exec -T db psql -q -U vink -d vink &&
docker compose start vink
```

**Auf einem neuen Rechner** zuerst `/geheim` zurückholen, noch bevor die
Datenbank zum ersten Mal startet: Sie übernimmt daraus ihr Passwort, und die
Geräte behalten ihre Mitteilungen.

```sh
docker compose run --rm -T --no-deps --user root --entrypoint tar vink xzf - -C / < geheim-20270105-031000.tar.gz &&
docker compose up -d --wait db &&
gunzip -c vink-db-20270105-031000.sql.gz | docker compose exec -T db psql -q -U vink -d vink &&
docker compose up -d
```

Im Tailscale-Beispiel heißt der Dienst überall `vink-db` statt `db`, und `geheim`
ist ein Ordner. Der ganze Weg steht
[dort](../docker/beispiele/tailscale/LIESMICH.md#sicherung).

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
