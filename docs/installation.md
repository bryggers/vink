# Installation

Läuft Vink schon in Docker, kannst du [Home Assistant über die Integration verbinden](verbindungen.md#home-assistant). Alle Alarme bleiben in Vink.

## Mit Home Assistant OS

[Öffne Vink in Home Assistant](https://my.home-assistant.io/redirect/supervisor_addon/?addon=fd31855b_vink&repository_url=https%3A%2F%2Fgithub.com%2Fbryggers%2Fvink-homeassistant) und bestätige die Quelle.
Tippe auf **Installieren**. Die App bringt die Datenbank mit. Lege vor dem Start unter
**Konfiguration** das erste Konto an. Die [Anleitung für Home Assistant](https://github.com/bryggers/vink-homeassistant/blob/main/vink/DOCS.md)
erklärt die Anmeldung, die Integration für Alarme und die Sicherung.

## Mit Docker Compose

Die Standarddatei startet Vink, PostgreSQL und die nächtliche Sicherung.
Das Abbild `ghcr.io/bryggers/vink` gibt es für amd64 und arm64.

Du brauchst ein Linux mit 64 Bit, Docker Engine ab 24 und Compose ab 2.20.
`docker version` und `docker compose version` zeigen beide. Fehlt ein Befehl oder
ist eine Fassung zu alt, nimm Docker aus dem
[Paketverzeichnis von Docker](https://docs.docker.com/engine/install/). Das Snap-Paket, das Ubuntu
beim Installieren anbietet, findet die Dateien nur im eigenen Home-Ordner. Woanders
heißt es „no configuration file provided: not found“. Statt der
Befehlszeile gehen auch [Portainer oder Dockge](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#mit-portainer-oder-dockge).

Ersetze `192.168.1.20` durch die Adresse deines Servers. Der letzte Befehl
wartet, bis die App bereit ist.

```sh
mkdir -p vink/sicherungen && cd vink
curl -LO https://raw.githubusercontent.com/bryggers/vink/main/docker/docker-compose.yml
echo 'ORIGIN=http://192.168.1.20:3300' >> .env   # Adresse dieses Rechners
chmod 600 .env
docker compose up -d --wait
```

`ORIGIN` ist die Adresse, unter der du Vink im Browser öffnest, mit Port und
ohne Schrägstrich am Ende. Stimmt sie nicht, lassen sich keine Formulare
abschicken; Vink weist auf der Anmeldeseite darauf hin. Steht sie nicht in der
`.env`, gilt `http://localhost:3300`. Die Datei muss trotzdem da sein,
`touch .env` legt eine leere an.

Beim ersten Start entstehen von selbst:

- das Passwort der Datenbank (`/geheim/db_passwort`)
- die VAPID-Schlüssel für Mitteilungen (`/geheim/vapid.json`)

Beide liegen im Volume `vink_geheim`. Es gehört mit in die
[Sicherung](betrieb.md#sicherung): Mit neuen VAPID-Schlüsseln müsste jedes
Gerät die Mitteilungen neu einschalten.

Dann die Adresse öffnen. Die erste Person legt ihr Konto an, weitere lädt
sie unter **Einstellungen › Personen** ein
([docs/anmeldung.md](anmeldung.md)). Bis das erste Konto angelegt ist, kann
das jeder tun, der die Adresse erreicht. Also gleich nach dem Start
erledigen.

Geht beim ersten Start der Rechner aus und Vink kommt danach nicht hoch, führst du
`docker compose up -d` noch einmal aus. Hilft das nicht, startest du den Rechner neu
und versuchst es wieder. Bringt auch das nichts, fängst du mit
`docker compose down -v` von vorn an. Das löscht alles, was schon in Vink steht.

### Andere Wege

- **Noch keine Überwachung:** [docker/beispiele/komplett](../docker/beispiele/komplett/LIESMICH.md)
  bringt node-exporter, VictoriaMetrics, vmalert und Alertmanager mit, fertig
  verbunden.
- **Eigene Datenbank:** `DATABASE_URL` in `.env` setzen und die Dienste `db` und `sicherung`
  samt `depends_on` aus der Compose-Datei nehmen. Seine Tabellen legt Vink
  beim Start selbst an. Getestet ist PostgreSQL 18.
- **Selbst gebautes Abbild:** im geklonten Repo `docker build -t vink:lokal app`,
  dann `VINK_IMAGE=vink:lokal` in `.env`.
- **Ohne Docker:** mit Node.js 26 in `app/` nacheinander `npm ci`,
  `npm run build`, `npm run db:migrate` und `npm start`. Alle
  Einstellungen kommen aus der Umgebung, `DATABASE_URL` schon beim Bauen.
  Was sonst Compose und das Startskript setzen, gehört dann selbst
  hinein: `ORIGIN` (ohne sie scheitert jedes Formular),
  `BODY_SIZE_LIMIT=4M` und alle drei `VAPID_…`-Werte.

## HTTPS

Browser erlauben Mitteilungen und Apps auf dem Home-Bildschirm nur über
HTTPS (Ausnahme: `localhost`). Ohne HTTPS funktioniert alles andere.

### Hinter einem Reverse-Proxy

Beispiel mit [Caddy](https://caddyserver.com), das sich um das Zertifikat
selbst kümmert:

```
vink.example.org {
	reverse_proxy 127.0.0.1:3300
}
```

Dazu in `.env`:

```sh
ORIGIN=https://vink.example.org
ADDRESS_HEADER=X-Forwarded-For
VINK_PORT=127.0.0.1:3300
```

`ADDRESS_HEADER` sagt Vink, in welcher Kopfzeile die Adresse des Geräts
steht. Danach zählt die Bremse gegen Passwortraten. Nur setzen, wenn wirklich
ein Proxy davorsteht, sonst kann sich jeder eine Adresse ausdenken. Aus demselben
Grund lauscht Vink mit `VINK_PORT` hier nur noch für den Proxy auf demselben Rechner.

**Proxy in einem Container:** Er leitet an `http://vink:3000` weiter und braucht dafür
Vinks Docker-Netz. Das kommt in seine Compose-Datei, bei Caddy so:

```yaml
services:
  caddy:
    networks: [default, vink_default]
networks:
  vink_default:
    external: true
```

Die Zeile mit `VINK_PORT` bleibt auch dann stehen, sonst ist der Port im ganzen Heimnetz
offen.

**Nur im Heimnetz:** Zeigt der Name auf eine Adresse wie `192.168.1.20`, bekommt
Caddy das Zertifikat nur über die
[DNS-Challenge](https://caddyserver.com/docs/automatic-https#dns-challenge),
denn von außen ist der Rechner nicht zu erreichen. Eine FRITZ!Box verwirft
solche Namen ab Werk, und im WLAN findet kein Gerät Vink. Trag den ganzen Namen
dort unter **Heimnetz › Netzwerk › Netzwerkeinstellungen** beim
DNS-Rebind-Schutz als Ausnahme ein. Je nach FRITZ!OS steckt der hinter „weitere
Einstellungen“ oder „Erweiterte Netzwerkeinstellungen ändern“.

**Schickt schon jemand Alarme an `http://192.168.1.20:3300`,** etwa Alertmanager,
Grafana, Home Assistant oder Pleje, trägst du dort jetzt die neue Adresse ein und
löst einen Probealarm aus. Unter der alten kommt nichts mehr an.

Mit nginx dieselben Kopfzeilen setzen (`proxy_set_header X-Forwarded-For
$remote_addr;`). Live-Aktualisierungen laufen über Server-Sent Events, dafür
braucht es keine Sonderregel.

Vink muss nicht aus dem Internet erreichbar sein. Mitteilungen gehen vom
Server über den Push-Dienst des Browsers (Apple, Google, Mozilla) ans Handy;
nach außen braucht Vink dafür nur ausgehendes HTTPS. Den Inhalt sehen diese
Dienste nicht, er ist verschlüsselt. Zum Öffnen der App muss das Handy den
Server allerdings erreichen, etwa per VPN.

### Mit Tailscale

[docker/beispiele/tailscale](../docker/beispiele/tailscale/LIESMICH.md):
Vink mit eigenem Namen im Tailnet, mit Zertifikat, ohne Proxy und ohne offenen
Port. Das geht auch, wenn Vink schon läuft.

## Auf dem Handy

**iPhone und iPad** (ab iOS 16.4):

1. Die Adresse in Safari öffnen und anmelden.
2. Teilen › **Zum Home-Bildschirm**.
3. Vink vom Home-Bildschirm öffnen, noch einmal anmelden.
4. Profilbild oben rechts › **Mitteilungen** einschalten, dann „Probe senden“.

**Ein dauerhaft dunkles Symbol** gibt es auf Wunsch. Öffne in Safari die Adresse von Vink
mit `/dunkel/farbe.html` am Ende. Prüfe das farbige Symbol und tippe auf
**Teilen › Zum Home-Bildschirm**. Dieser Eintrag bleibt auch im hellen Stil dunkel.
Dein bisheriger Eintrag bleibt erhalten. Prüfe Anmeldung und Mitteilungen im neuen Eintrag.

In Safari selbst gibt es keine Mitteilungen, das ist eine Vorgabe von iOS.

**Mac:** in Safari Ablage › **Zum Dock hinzufügen**, dann ebenso. In Chrome,
Edge und Firefox gehen Mitteilungen auch ohne Installation.

**Android:** in Chrome Menü › **App installieren**, dann ebenso.

Jedes Gerät hat seine eigenen Einstellungen: nur Kritisches, ohne
Entwarnungen, Nachtruhe.

## Wenn etwas klemmt

| Zeichen | Ursache |
|---|---|
| „Cross-site POST form submissions are forbidden“ oder ein Hinweis zur Adresse | `ORIGIN` stimmt nicht mit der Adresse im Browser überein |
| Der Container startet nicht, im Log steht der Name einer Variable | Der Wert passt nicht, die Meldung sagt, was erwartet wird ([docs/konfiguration.md](konfiguration.md)) |
| Passwort vergessen, und niemand sonst kommt hinein | Der Link entsteht auf dem Server: [Niemand kommt mehr hinein](anmeldung.md#niemand-kommt-mehr-hinein) |
| Der Schalter für Mitteilungen fehlt oder ist gesperrt | Kein HTTPS, oder auf dem iPhone nicht vom Home-Bildschirm geöffnet; der Text darunter sagt, was fehlt |
| „Keine Mitteilungen, es fehlt VAPID_…“ im Log | Eigene Compose-Datei ohne `/geheim`: Schlüssel mit `npx web-push generate-vapid-keys` erzeugen und mit `VAPID_SUBJECT` eintragen |
| Quelle „antwortet nicht“ | Die Adresse gilt vom Container aus: `localhost` ist dort Vink selbst. Auf demselben Rechner `http://host.docker.internal:9093` nehmen |

Das Log zeigt `docker compose logs vink`.
