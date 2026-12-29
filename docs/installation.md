# Installation

Die Standarddatei startet Vink, PostgreSQL und die nächtliche Sicherung.
Das Abbild `ghcr.io/bryggers/vink` gibt es für amd64 und arm64.

## Mit Docker Compose

Voraussetzung ist Docker Engine ab 25 mit Compose ab 2.24.

```sh
mkdir vink && cd vink
curl -LO https://raw.githubusercontent.com/bryggers/vink/main/docker/docker-compose.yml
echo 'ORIGIN=http://192.168.1.20:3300' >> .env   # Adresse dieses Rechners
docker compose up -d
```

`ORIGIN` ist die Adresse, unter der du Vink im Browser öffnest, mit Port und
ohne Schrägstrich am Ende. Stimmt sie nicht, lassen sich keine Formulare
abschicken; Vink weist auf der Anmeldeseite darauf hin. Ohne `.env` gilt
`http://localhost:3300`.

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
```

`ADDRESS_HEADER` sagt Vink, in welcher Kopfzeile die Adresse des Geräts
steht. Danach zählt die Bremse gegen Passwortraten. Nur setzen, wenn wirklich
ein Proxy davorsteht, sonst kann sich jeder eine Adresse ausdenken.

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
Vink als eigener Knoten im Tailnet, mit Zertifikat, ohne Proxy und ohne
offenen Port.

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
| Der Schalter für Mitteilungen fehlt oder ist gesperrt | Kein HTTPS, oder auf dem iPhone nicht vom Home-Bildschirm geöffnet; der Text darunter sagt, was fehlt |
| „Keine Mitteilungen, es fehlt VAPID_…“ im Log | Eigene Compose-Datei ohne `/geheim`: Schlüssel mit `npx web-push generate-vapid-keys` erzeugen und mit `VAPID_SUBJECT` eintragen |
| Quelle „antwortet nicht“ | Die Adresse gilt vom Container aus: `localhost` ist dort Vink selbst. Auf demselben Rechner `http://host.docker.internal:9093` nehmen |

Das Log zeigt `docker compose logs vink`.
