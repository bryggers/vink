# Vink im Tailnet

Vink mit HTTPS, ohne Reverse-Proxy und ohne offenen Port: Ein
Tailscale-Container meldet sich als eigener Knoten im Tailnet an, holt das
Zertifikat und reicht die Anfragen an Vink weiter. Vink hängt an seinem
Netz-Namensraum (`network_mode: service:vink-ts`). Erreichbar ist es dann für
alle Geräte im Tailnet unter `https://<TS_HOSTNAME>.<tailnet>.ts.net`, auch
als App auf dem Home-Bildschirm mit Mitteilungen.

| Container | Was |
|---|---|
| `vink-ts` | Tailscale-Sidecar mit `tailscale serve` auf Port 443 |
| `vink` | Die Anwendung, Port 3000 im Namensraum des Sidecars |
| `vink-db` | PostgreSQL 18, kein Port nach außen |

## Einrichten

Auf einem Linux-Host mit Docker Engine ab 24 und Compose ab 2.20. In der
Admin-Konsole von Tailscale müssen MagicDNS und HTTPS-Zertifikate eingeschaltet
sein (unter „DNS“).

```sh
git clone https://github.com/bryggers/vink.git
cd vink/docker/beispiele/tailscale
cp serve.json.example serve.json
cp env.example .env && chmod 600 .env   # TS_HOSTNAME und ORIGIN eintragen
mkdir -p ts-state
```

Den Knoten einmal von Hand anmelden. So liegt kein Auth-Key im Klartext auf
der Platte:

```sh
docker run -d --name vink-ts-init \
  --device /dev/net/tun --cap-add NET_ADMIN --cap-add NET_RAW \
  -v "$PWD/ts-state:/var/lib/tailscale" \
  --entrypoint tailscaled tailscale/tailscale:latest \
  --state=/var/lib/tailscale/tailscaled.state --socket=/var/run/tailscale/tailscaled.sock
docker exec -d vink-ts-init tailscale up --hostname=vink --accept-dns=false
docker exec    vink-ts-init tailscale status   # zeigt die Anmelde-Adresse
```

Öffne die Adresse und melde den Knoten an. Fehlt sie noch, wiederhole den letzten
Befehl. Nach der Anmeldung nennt er statt der Adresse den Knoten. Entferne den
Init-Container erst dann, sonst war die Anmeldung umsonst:

```sh
docker rm -f vink-ts-init
```

`--hostname` muss zu `TS_HOSTNAME` passen. In der Admin-Konsole danach
„Disable key expiry“ für den Knoten, sonst fällt er nach 180 Tagen aus dem
Tailnet. Wer lieber einen Auth-Key nimmt, trägt `TS_AUTHKEY` in `.env` ein und
lässt den Init-Container weg.

Dann starten:

```sh
docker compose up -d
curl -s https://vink.tailnet-name.ts.net/gesundheit   # ok
```

Fehlt die Anmeldung noch, steht ein neuer Link in `docker compose logs vink-ts`.

Beim ersten Start legt der Datenbank-Dienst ein Passwort in
`./geheim/db_passwort`, Vink seine VAPID-Schlüssel in `./geheim/vapid.json`.
`./geheim` gehört danach uid 1001 und Gruppe 70, `./postgres` uid 70. Kein
`chown -R` über den Ordner: Gehört `./postgres` danach jemand anderem, nimmt
Postgres keine neuen Verbindungen mehr an.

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
Neustart, siehe [Wenn der Sidecar neu startet](#wenn-der-sidecar-neu-startet).

## Aktualisieren

```sh
sudo VINK_DIR="$PWD" bash ../../sicherung/backup_run.sh &&
docker compose pull vink && docker compose up -d --no-deps vink
```

Die erste Zeile [sichert](#sicherung) vorher. Liegt das Skript woanders, passt du den Pfad an.

`--no-deps` lässt den Sidecar in Ruhe. Migrationen laufen beim Start von Vink.

## Wenn der Sidecar neu startet

Startet `vink-ts` neu (Host-Neustart, Update), bleibt `vink` im alten
Namensraum hängen: Beide melden `Up`, Vink ist trotzdem nicht erreichbar.
`docker compose restart vink` behebt das.
[sidecar_waechter.sh](sidecar_waechter.sh) erledigt das per Cron alle fünf
Minuten von selbst:

```
*/5 * * * * root /pfad/zu/sidecar_waechter.sh
```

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
sudo tar xzf geheim-….tar.gz &&
docker compose up -d --wait vink-db &&
gunzip -c vink-db-….sql.gz | docker compose exec -T vink-db psql -q -U vink -d vink &&
docker compose up -d
```
