# Tailscale mit `vink-ts`, der alte Aufbau

Für Installationen nach der früheren Fassung dieses Beispiels: mit der
`docker-compose.yml` aus diesem Ordner und den Containern `vink-ts`, `vink` und
`vink-db`. Neu richtest du Vink [anders](LIESMICH.md) ein.

## Wenn Vink nicht mehr antwortet

Vink hängt hier am Netz des Tailscale-Containers. Startet der allein neu, bleibt
Vink im alten Netz zurück. Nach einem Stromausfall startet Docker bis Fassung 28
Vink manchmal gar nicht erst. Beides behebt im Ordner mit der `docker-compose.yml`:

```sh
docker compose up -d && docker compose restart vink
```

[sidecar_waechter.sh](sidecar_waechter.sh) macht das per Cron alle fünf Minuten von
selbst, nach 0.6.3 auch nach einem Stromausfall. Läuft er bei dir schon, ersetz ihn
durch die neue Fassung.

```
*/5 * * * * root /pfad/zu/sidecar_waechter.sh
```

## Umsteigen

Im [neuen Aufbau](LIESMICH.md) kommt Vink nach jedem Neustart von selbst wieder, und es
sichert sich nachts selbst. Adresse, Konten, Anmeldungen und Einträge bleiben. Rechne
mit ein paar Minuten, in denen Vink aus ist.

Zuerst im alten Ordner, während Vink noch läuft. `neu` ist der neue Ordner, den es noch
nicht gibt:

```bash
umask 077
alt=$PWD neu=~/bryggers/vink
stand=$neu/sicherungen/vink-$(date +%F)
mkdir -p "$stand/geheim"
docker compose exec -T vink-db pg_dump -U vink -Fc vink > "$stand/daten.dump" &&
sudo cat geheim/db_passwort > "$stand/geheim/db_passwort" &&
sudo cat geheim/vapid.json > "$stand/geheim/vapid.json" &&
(cd "$stand" && sha256sum daten.dump geheim/* > SHA256SUMS) &&
grep -v -E '^(TS_|EIGENE_ADRESSE=)' .env > "$neu/.env" &&
docker compose down && cd "$neu" && ls "$stand"
```

Stehen am Ende `SHA256SUMS`, `daten.dump` und `geheim` da, führst du in derselben Bash den
ersten Block aus der [neuen Anleitung](LIESMICH.md#einrichten) aus. Statt den Container
neu anzumelden, übernimmst du das Gerät und spielst dann den Stand ein:

```bash
docker compose run --rm --entrypoint sh -v "$alt/ts-state:/alt:ro" tailscale -c 'cp -a /alt/. $TS_STATE_DIR/' &&
docker compose run --rm sicherung zurueck "$(basename "$stand")" &&
docker compose up -d
```

Heißt das Gerät bei dir nicht `vink`, trag den Namen vorher in `tailscale.yml` bei
`TS_HOSTNAME` und in der `.env` bei `ORIGIN` ein. Hattest du die `docker-compose.yml` oder
die `docker-compose.override.yml` geändert, etwa für ein weiteres Docker-Netz, übernimm
das in die neue `docker-compose.override.yml`. Es gehört jetzt an `vink`, nicht an
`vink-ts`. Mit Apps im Netz `bryggers` meldet sich Vink unter seinem neuen Namen von
selbst wieder an.

Alertmanager, Grafana und Skripte erfahren ihn nicht. Steht dort
`http://vink-ts:3000/eingang`, trag `http://vink:3000/eingang` ein und löse einen
Probealarm aus. Sonst klingelt kein Handy mehr.

Läuft alles, nimmst du die alten Einträge aus dem Cron und löschst irgendwann den alten
Ordner. Bis dahin kommst du zurück, indem du im neuen Ordner `docker compose down` und
im alten `docker compose up -d` ausführst.

## Alertmanager

Läuft Alertmanager im selben Tailnet, nimmt er die Adresse von Vink wie jeder
andere. Läuft er auf demselben Host in einem eigenen Compose-Projekt, geht es
ohne Umweg über Tailscale: sein Netz an `vink-ts` hängen (nicht an `vink`, das
kein eigenes Netz hat). In [docker-compose.yml](docker-compose.yml) steht das
auskommentiert. Vink ist dann `http://vink-ts:3000/eingang`, und Vink erreicht
Alertmanager unter dessen Containernamen.

## Mit den anderen Apps verbinden

Der Sidecar holt nur Anfragen herein. Nach draußen geht Vink über das
Docker-Netz und den DNS des Rechners und kennt die Namen aus dem Tailnet
deshalb meist nicht. Läuft Pleje nach demselben Beispiel auf diesem
Rechner, hilft ein gemeinsames Docker-Netz. Lege neben `docker-compose.yml`
eine `docker-compose.override.yml` an.

```yaml
services:
  vink-ts:
    networks: [default, bryggers]
networks:
  bryggers:
    external: true
```

In `.env` kommt der Name des Sidecars in diesem Netz dazu:

```env
EIGENE_ADRESSE=http://vink-ts:3000
```

Dann das Netz anlegen und neu starten:

```sh
docker network inspect bryggers >/dev/null 2>&1 || docker network create bryggers
docker compose up -d
```

Mach dasselbe im Ordner von Pleje mit `pleje-ts`. In Vink steht Pleje danach unter
**Gefunden** mit `pleje-ts:3000`.

Compose legt den Sidecar dabei neu an. Ist Vink danach nicht erreichbar, hilft ein
Neustart, siehe [oben](#wenn-vink-nicht-mehr-antwortet).

## Aktualisieren

```sh
sudo VINK_DIR="$PWD" bash ../../sicherung/backup_run.sh &&
docker compose pull vink && docker compose up -d --no-deps vink
```

Die erste Zeile [sichert](#sicherung) vorher. Liegt das Skript woanders, passt du den Pfad an.

`--no-deps` lässt den Sidecar in Ruhe. Migrationen laufen beim Start von Vink.

## Sicherung

Wie bei jeder Installation mit [docker/sicherung/](../../sicherung/), siehe
[docs/betrieb.md](../../../docs/betrieb.md#sicherung):

```
10 3 * * * root VINK_DIR=/pfad/zu/docker/beispiele/tailscale bash /pfad/zu/docker/sicherung/backup_run.sh
```

Zurückspielen in einem leeren Ordner, neben den Compose-Dateien, `serve.json` und der gesicherten `.env`. Läuft Vink auf
diesem Rechner noch, hältst du es vorher in seinem Ordner mit `docker compose down` an. Zum Ausprobieren taugt das
nicht: Der neue Ordner nimmt ihm die Container weg, und was jemand einträgt, landet dort. Kopier auch `ts-state` mit,
dann bleibt es derselbe Knoten. Gibt es den Ordner nicht mehr, löschst du den alten Knoten in der Admin-Konsole, sonst
heißt der neue `vink-1`, und öffnest nach dem letzten Befehl den Link aus `docker compose logs vink-ts`. `geheim` ist
hier ein Ordner, und die Datenbank heißt `vink-db`. Steht in der `docker-compose.override.yml` das Netz `bryggers`,
legst du es vorher mit `docker network create bryggers` an:

```sh
S=20261230-031000   # die Zeit aus dem Dateinamen
sudo sh -c "cp /pfad/zum/alten/ordner/backup/*$S* ." && sudo chown "$USER" *$S* &&
mv env-$S.bak .env && mv docker-compose-$S.yml.bak docker-compose.yml
test ! -e docker-compose-$S.override.yml.bak || mv docker-compose-$S.override.yml.bak docker-compose.override.yml
gzip -t geheim-$S.tar.gz vink-db-$S.sql.gz &&
sudo tar xzf geheim-$S.tar.gz &&
docker compose up -d --wait vink-db &&
gunzip -c vink-db-$S.sql.gz | docker compose exec -T vink-db psql -q -o /dev/null -v ON_ERROR_STOP=1 -U vink -d vink &&
docker compose up -d
```

### Zurück auf die vorige Fassung

Das geht im selben Ordner mit der Sicherung von vorher. Trag die alte Nummer in `.env` ein,
etwa `VINK_IMAGE=ghcr.io/bryggers/vink:…`, dann:

```sh
S=20261230-031000   # die Zeit aus dem Dateinamen
sudo gzip -t backup/vink-db-$S.sql.gz &&
docker compose down && sudo mv postgres postgres.vorher &&
docker compose up -d --wait vink-db &&
sudo gunzip -c backup/vink-db-$S.sql.gz | docker compose exec -T vink-db psql -q -o /dev/null -v ON_ERROR_STOP=1 -U vink -d vink &&
docker compose up -d
```
