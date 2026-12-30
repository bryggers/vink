# Betrieb

Alle Befehle laufen im Ordner mit der Compose-Datei.

## Aktualisieren

Hast du mit 0.6.2 oder früher angefangen, erneuerst du zuerst einmal die
[Compose-Datei](#die-compose-datei-erneuern). Danach jedes Mal, im Ordner mit der
`docker-compose.yml`:

```sh
docker compose run --rm sicherung jetzt &&
docker compose pull && docker compose up -d
```

Scheitert die Sicherung, bleibt es bei der alten Fassung. Mit eigener Datenbank
sicherst du dort und lässt die erste Zeile weg.

Migrationen laufen beim Start, vor dem Server; scheitert eine, startet Vink
nicht und lässt die Datenbank, wie sie war. Was sich geändert hat, steht im
[Änderungsverlauf](aenderungsverlauf.md).

Wer lieber bei einer bestimmten Fassung bleibt, trägt sie in `.env` ein, etwa
`VINK_IMAGE=ghcr.io/bryggers/vink:0.6.2`. Welche es gibt, steht bei den
[Releases](https://github.com/bryggers/vink/releases). Zurück auf eine ältere
geht es nur mit der Sicherung von vorher: erst die alte Nummer eintragen, dann
[zurückspielen](#eine-sicherung-zurückspielen). Solange die Zeile dasteht, bleibt es bei dieser Fassung, auch beim Aktualisieren. Willst du
wieder die neueste, nimmst du sie vorher heraus.

Das alte Abbild bleibt liegen, etwa 50 MB. `docker image prune -f` löscht es,
zusammen mit solchen Resten anderer Dienste auf dem Rechner. Mit einer festen
Nummer in der `.env` löschst du das alte mit
`docker image rm ghcr.io/bryggers/vink:0.6.2`.

### Die Compose-Datei erneuern

In ihr steckt die nächtliche Sicherung, und das Aktualisieren ändert sie nicht.
Eigene Änderungen daran kommen vorher in die `.env` oder in eine
`docker-compose.override.yml`.

Hast du mit 0.4 angefangen, läuft Vink auf Port 3000, die neue Datei nimmt 3300.
Soll die Adresse bleiben, schreibst du vorher `VINK_PORT=3000` in die `.env`.

**Nur für die Standarddatei.** Läuft Vink im
[alten Aufbau mit `vink-ts`](../docker/beispiele/tailscale/ALTE-FASSUNG.md) oder nach dem Beispiel
[mit kompletter Überwachung](../docker/beispiele/komplett/LIESMICH.md),
bleibst du bei dessen Datei und aktualisierst, wie es dort steht. Sonst im Ordner mit
der `docker-compose.yml`:

```sh
{ test -e docker-compose.yml.vorher || cp docker-compose.yml docker-compose.yml.vorher; } &&
mkdir -p sicherungen && touch .env &&
curl -fsSLO https://raw.githubusercontent.com/bryggers/vink/main/docker/docker-compose.yml &&
docker compose up -d
sudo chown -R "$USER" sicherungen && chmod -R u+w sicherungen
```

Die alte Datei liegt danach als `docker-compose.yml.vorher` daneben. Fehlt dir etwas
Eigenes, steht es dort.

## Sicherung

Hast du mit 0.6.2 oder früher angefangen, gilt dieser Abschnitt erst, wenn du die
[Compose-Datei erneuert](#die-compose-datei-erneuern) hast.

Mit der Standarddatei läuft ein dritter Dienst. Er sichert jede Nacht nach 3 Uhr
die mitgelieferte Datenbank und das Volume `geheim` in den Ordner `sicherungen`.
War der Rechner da aus, holt er es kurz nach dem Einschalten nach. Er prüft jede
Sicherung und löscht danach, was 30 Tage alt ist. Die sieben jüngsten bleiben immer.
Von Hand, etwa vor einem Update, geht es mit
`docker compose run --rm sicherung jetzt`. Die Meldungen stehen in
`docker compose logs sicherung`. Ist die Platte voll, steht auch dort nichts.
Sieh deshalb ab und zu mit `ls sicherungen` nach, ob es einen Stand von heute gibt.

Ein anderer, eigener Ordner, etwa auf einer zweiten Platte, steht in der `.env`:
`SICHERUNGEN=/mnt/platte/vink`. Leg ihn vorher selbst an, sonst gehört er root. Er
ist dann überall gemeint, wo hier `sicherungen` steht. Die Platte muss eingehängt
sein, bevor Docker startet, sonst landet alles ohne Meldung auf der Systemplatte.
`findmnt -T /mnt/platte/vink` zeigt, wo es wirklich liegt. Auf einer Freigabe mit
Samba geht es genauso, mit NFS nur, wenn root dort schreiben darf
(`no_root_squash`). Probier es gleich mit `docker compose run --rm sicherung jetzt`.

Fällt mitten im Sichern der Strom aus, bleibt ein Ordner `.teil-…` liegen, den nur
`ls -A sicherungen` zeigt. Läuft gerade keine Sicherung, löscht ihn
`rm -rf sicherungen/.teil-*`.

Kopiere `sicherungen/`, deine `.env` und die Compose-Dateien, auch eine
`docker-compose.override.yml`, regelmäßig verschlüsselt auf einen anderen
Rechner. Auf eine zweite Platte geht es im Ordner der App mit
`cp -rf sicherungen .env docker-compose*.yml /mnt/kopie/vink/`, auch jedes weitere Mal. Den
Zielordner legst du vorher an.

Die Dateien enthalten Schlüssel. Lesen darf sie nur, wem der Ordner
`sicherungen` gehört. Hat Docker ihn angelegt, ist das root. Dann führst du hier
einmal `sudo chown -R "$USER" sicherungen` aus, das gilt auch für die nächsten.
Auf FAT, exFAT, NTFS und Netzfreigaben hilft das nicht: Dort liest sie, wer die Platte
oder Freigabe öffnen darf.
Für eine externe Datenbank brauchst du eine eigene Sicherung.

### Eine Sicherung zurückspielen

`ls sicherungen` zeigt, was es gibt. Hinter `zurueck` kommt, was hinter `vink-`
steht. Die zweite Sicherung eines Tages, etwa die vor einem Update, trägt auch die
Uhrzeit. Auf **demselben Rechner**:

```sh
docker compose run --rm sicherung zurueck 2026-12-28-0915 ersetzen &&
docker compose up -d --force-recreate
```

Mit `ersetzen` sichert der erste Befehl zuerst, was jetzt da steht. Der alte Stand
kommt erst an dessen Stelle, wenn er ganz eingespielt ist. Was jemand in diesen Sekunden
einträgt, geht verloren. Personen, Passwörter, Anmeldungen und Schlüssel sind danach wieder
die von damals: Wen du seitdem entfernt hast, den entfernst du noch einmal. Es braucht Platz für eine weitere Sicherung und für die
Datenbank ein zweites Mal. Fällt dabei der Strom aus, führst du beide Befehle noch
einmal aus.

Passt alles, sicherst du gleich noch einmal mit `docker compose run --rm sicherung jetzt`.
Sonst ist der jüngste Stand bis zur Nacht der, den du gerade verworfen hast.

**Startet die Datenbank nicht mehr, oder scheitert schon das Sichern,** gib ihr nach einem
Stromausfall zuerst ein paar Minuten, und sieh mit `df -h` nach, ob die Platte voll ist.
Dann machst du Platz, etwa mit `docker image prune -f`, und versuchst es noch einmal.
Hilft beides nicht, prüfst du die Sicherung, die du haben willst:

```sh
(cd sicherungen/vink-2026-12-28-0915 && sha256sum -c SHA256SUMS)
```

Steht hinter jeder Datei `OK`, löschst du die Datenbank mit `docker compose down -v` und
führst die beiden Befehle noch einmal aus. Alles, was seit dieser Sicherung dazukam, ist
dann weg. Der Ordner `sicherungen` bleibt liegen.

### Eine Sicherung prüfen

Ohne `ersetzen` liest `docker compose run --rm sicherung zurueck 2026-12-28-0915`
den ganzen Stand und meldet, ob er in Ordnung oder beschädigt ist. Solange hier
Daten stehen, ändert der Befehl nichts.

**Probier sie nicht in einem zweiten Ordner auf demselben Rechner aus.** Der Name
`vink` steht fest in der Compose-Datei, deshalb gehört auch der zweite Ordner zu
deinem laufenden Vink: `docker compose up -d` übernimmt dort die echte Datenbank,
`docker compose down -v` löscht sie. Ein zweites, eigenes Vink braucht vor dem
ersten Start in seiner `.env` `COMPOSE_PROJECT_NAME=vink-zwei`, einen anderen Port,
etwa `VINK_PORT=3399`, und das passende `ORIGIN`. Steht dort `SICHERUNGEN`, nimmt es
einen anderen Ordner, sonst sichert nachts nur eins von beiden. Steht in einer
mitkopierten `docker-compose.override.yml` das Netz `bryggers`, nimmst du es dort
heraus. Sonst heißen für die anderen Apps beide `vink`.

### Auf einen neuen Rechner umziehen

Läuft der alte noch, führst du dort zuerst
`docker compose run --rm sicherung jetzt && docker compose down` aus. Sonst fehlt, was seit
der Nacht dazukam, und beide schicken Mitteilungen.

Dann kopierst du die Dateien vor dem ersten Start auf den neuen. Steht in der
`docker-compose.override.yml` ein gemeinsames Netz, legst du es zuerst an, etwa mit
`docker network create bryggers`. Heißt der Rechner jetzt anders, änderst du `ORIGIN` in
der `.env`, ebenso einen Pfad in `SICHERUNGEN`. Dann spielst du den jüngsten Stand ein:

```sh
docker compose run --rm sicherung zurueck 2026-12-28-0915 &&
docker compose up -d --force-recreate
```

**Hast du nur den Ordner `sicherungen`,** folgst du der
[Installation](installation.md) bis vor `docker compose up -d` und legst ihn
dann in den Ordner der App. Was sonst in der `.env` stand, trägst du neu ein.
Dann kommen die beiden Befehle darüber.

Die Geräte behalten ihre Mitteilungen, die Schlüssel dafür stecken in der Sicherung.
Bei einer neuen Adresse legst du Vink auf jedem Telefon neu auf den Home-Bildschirm und
schaltest die Mitteilungen dort wieder ein. Trag die neue Adresse auch überall ein, wo
jemand Alarme an Vink schickt, etwa in Alertmanager, Grafana und Home Assistant, und löse
dort einen Probealarm aus.

## Alternative mit eigener Sicherung

Wichtig sind zwei Dinge: die Datenbank und `/geheim` mit dem
Datenbank-Passwort und den VAPID-Schlüsseln. Beides sichert
[docker/sicherung/backup_run.sh](../docker/sicherung/backup_run.sh), prüft den
Dump und räumt nach 30 Tagen auf. Einmal neben die Compose-Datei legen, hier
unter `/opt/vink`, dann per Cron:

```
10 3 * * * root VINK_DIR=/opt/vink VINK_BACKUP_ZIEL=/backup/vink bash /opt/vink/backup_run.sh
```

`VINK_DIR` ist der Ordner mit deiner Compose-Datei; die übrigen Einstellungen
stehen im Kopf des Skripts.
[push_backup_metrics.sh](../docker/sicherung/push_backup_metrics.sh) meldet
auf Wunsch das Alter der jüngsten Sicherung an Prometheus oder
VictoriaMetrics. Die Sicherung enthält Geheimnisse, also nicht offen
herumliegen lassen.

Nur die Datenbank, als einzelne Datei:

```sh
umask 077
docker compose exec -T db pg_dump -U vink vink | gzip > vink-$(date +%Y%m%d).sql.gz
```

**Zurückspielen.** Was jetzt in Vink steht, ist danach weg:

```sh
gunzip -t vink-20270105.sql.gz &&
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

Im alten Aufbau mit `vink-ts` heißt der Dienst überall `vink-db` statt `db`, und `geheim`
ist ein Ordner. Der ganze Weg steht
[dort](../docker/beispiele/tailscale/ALTE-FASSUNG.md#sicherung).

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
