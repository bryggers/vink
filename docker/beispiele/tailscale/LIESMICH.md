# Vink mit eigenem Namen im Tailnet

Neben Vink läuft ein kleiner Container mit Tailscale. Er meldet sich als eigenes
Gerät an, holt das Zertifikat und reicht jede Anfrage an Vink weiter. Danach
öffnest du `https://vink.<dein Tailnet>.ts.net`, von jedem Gerät in deinem
Tailnet, ohne Proxy und ohne offenen Port. Auch die App auf dem Home-Bildschirm und
die Mitteilungen gehen so.

Stört dich ein Port in der Adresse nicht, ist [Tailscale auf dem Rechner
selbst](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#https)
einfacher: ein Gerät für alle Apps.

## Einrichten

Auf einem Linux-Rechner mit Docker Engine ab 24 und Compose ab 2.20. Schalte in der
Verwaltung von Tailscale unter **DNS** MagicDNS und HTTPS-Zertifikate ein. Dort steht
auch der Name deines Tailnets.

Führe den Block in einem leeren Ordner aus, oder in dem, in dem Vink schon läuft,
auch nach der gemeinsamen Anleitung. Was du eingetragen hast, bleibt. Gibt es bei dir
schon den Container `vink-ts`, [steigst du stattdessen um](ALTE-FASSUNG.md#umsteigen).

```bash
{
umask 077
read -rp 'Name deines Tailnets, etwa tail1234.ts.net: ' TAILNET
docker network inspect bryggers >/dev/null 2>&1 || docker network create bryggers
mkdir -p sicherungen
test -e docker-compose.yml || curl -fsSLO https://raw.githubusercontent.com/bryggers/vink/main/docker/docker-compose.yml
test -e docker-compose.override.yml || printf 'services:\n  vink:\n    networks: [default, bryggers]\nnetworks:\n  bryggers:\n    external: true\n' > docker-compose.override.yml
cat > tailscale.yml <<'ENDE'
services:
  tailscale:
    image: tailscale/tailscale:latest
    restart: unless-stopped
    environment:
      TS_HOSTNAME: vink
      TS_STATE_DIR: /var/lib/tailscale
      TS_SERVE_CONFIG: /config/serve.json
    volumes:
      - tailscale:/var/lib/tailscale
      # z: Mit SELinux, etwa auf Fedora, darf der Container sonst nicht hinein.
      - ./serve.json:/config/serve.json:ro,z
volumes:
  tailscale:
ENDE
cat > serve.json <<'ENDE'
{
  "TCP": { "443": { "HTTPS": true } },
  "Web": { "${TS_CERT_DOMAIN}:443": { "Handlers": { "/": { "Proxy": "http://vink:3000" } } } }
}
ENDE
touch .env
fehlt() { grep -q "^$1=." .env || echo "$1=$2" >> .env; }
sed -i -e '/^ORIGIN=/d' -e '$a\' .env
echo "ORIGIN=https://vink.$TAILNET" >> .env
fehlt VINK_PORT 127.0.0.1:3300
fehlt ADDRESS_HEADER x-forwarded-for
fehlt EIGENE_ADRESSE http://vink:3000
fehlt COMPOSE_FILE docker-compose.yml:docker-compose.override.yml:tailscale.yml
}
```

Melde den Container an. Der Befehl nennt eine Adresse. Öffne sie, lass das Gerät zu,
dann endet er von selbst:

```bash
docker compose run --rm --entrypoint sh tailscale -c '
  tailscaled --tun=userspace-networking --statedir=$TS_STATE_DIR >/dev/null 2>&1 & sleep 2
  tailscale up --hostname=$TS_HOSTNAME --accept-dns=false && tailscale status'
```

Schalte in der Verwaltung unter **Machines** für dieses Gerät „Disable key expiry“ ein,
sonst fällt es nach 180 Tagen aus dem Tailnet. Dann starten:

```bash
docker compose up -d
```

Öffne `https://vink.<dein Tailnet>.ts.net`. Beim ersten Mal dauert es etwas, bis das
Zertifikat da ist. Wie es mit einem neuen Vink weitergeht, steht in der
[Anleitung](../../../docs/installation.md).

Lief Vink schon, gilt die alte Adresse nicht mehr. Trag die neue überall ein, wo die
alte steht: in Alertmanager, Grafana und deinen Skripten, in Home Assistant und beim OIDC-Anbieter. Löse danach einen Probealarm aus.
Was nicht im Tailnet ist, etwa Alertmanager in einem Container auf diesem Rechner, kennt den
neuen Namen nicht. Häng es an das Docker-Netz `bryggers` und trag dort
`http://vink:3000/eingang` ein.
Auf dem Home-Bildschirm fügst du Vink neu hinzu.

## Mit den anderen Apps verbinden

Das geht wie in der
[gemeinsamen Anleitung](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#verbinden).
Alle Apps im Docker-Netz `bryggers` finden sich unter **Gefunden**. Ob eine davon
einen eigenen Namen im Tailnet hat, spielt dafür keine Rolle.

Hinaus geht Vink über den Rechner und kennt das Tailnet deshalb nicht.
Steht dein Alertmanager nur im Tailnet, nimmst du in Vink seine Adresse im Heimnetz oder hängst Vink an sein Docker-Netz.

## Sichern und aktualisieren

Beides steht in der [Anleitung](../../../docs/betrieb.md#sicherung).
`docker compose pull && docker compose up -d` erneuert auch den Container mit Tailscale.
Für einen neuen Rechner kopierst du `tailscale.yml` und `serve.json` mit, löschst das
alte Gerät in der Verwaltung, sonst heißt das neue `vink-1`, und meldest den Container
noch einmal an.

## Installationen mit `vink-ts`

Bis 0.6.3 stand hier ein anderer Aufbau mit den Containern `vink-ts` und `vink-db`.
Er läuft weiter. Nach einem Stromausfall bleibt Vink darin aber manchmal aus.
[Was dann hilft, und wie du umsteigst](ALTE-FASSUNG.md)
