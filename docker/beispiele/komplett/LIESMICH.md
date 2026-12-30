# Vink mit kompletter Überwachung

Für alle, die noch kein Prometheus und keinen Alertmanager haben: ein
Compose-Projekt, das alles mitbringt.

```
node-exporter ─> VictoriaMetrics <─ vmalert ─> Alertmanager ─> Vink ─> Handy
  Messwerte        speichert          prüft       bündelt        meldet
```

| Dienst | Was | Von außen |
|---|---|---|
| `vink` | Die App | Port 3300 |
| `db` | PostgreSQL für Vink | nein |
| `sicherung` | Sichert jede Nacht Datenbank und Schlüssel | nein |
| `alertmanager` | Bündelt Alarme und schickt sie an Vink | nein |
| `vmalert` | Prüft die Regeln aus [regeln/](regeln/) | nein |
| `victoriametrics` | Speichert die Messwerte, 90 Tage | nein |
| `node-exporter` | Platten, Speicher und Last dieses Rechners | nein |

## Starten

```sh
git clone https://github.com/bryggers/vink.git
cd vink/docker/beispiele/komplett
mkdir -p sicherungen
echo 'ORIGIN=http://192.168.1.20:3300' > .env   # Adresse dieses Rechners
chmod 600 .env
docker compose up -d
```

Dann die Adresse öffnen und das erste Konto anlegen. Alertmanager, Regeln
und Messwerte sind schon verbunden, unter „Regeln“ stehen die Regeln aus
diesem Ordner. Passwörter und der Schlüssel, mit dem sich Alertmanager bei
Vink ausweist, entstehen beim ersten Start.

Mitteilungen brauchen HTTPS, siehe
[docs/installation.md](../../../docs/installation.md#https).

## Ausprobieren

Einen Alarm von Hand auslösen (nach 30 Sekunden kommt er an):

```sh
docker compose exec alertmanager amtool alert add Probealarm severity=warning \
  --annotation=summary='"Nur eine Probe"' --alertmanager.url=http://localhost:9093
```

Er verschwindet nach fünf Minuten von selbst wieder, mit einer Entwarnung.

## Aktualisieren

```sh
git pull && mkdir -p sicherungen &&
docker compose run --rm sicherung jetzt &&
docker compose pull && docker compose up -d
```

## Sicherung

Der Dienst `sicherung` arbeitet wie in der einfachen Installation, von Hand mit
`docker compose run --rm sicherung jetzt`. Wie du zurückspielst, steht unter
[Betrieb](../../../docs/betrieb.md#eine-sicherung-zurückspielen). Messwerte und
Stummschaltungen bleiben dabei, nur `docker compose down -v` löscht sie mit.
Ein zweiter Ordner auf demselben Rechner ist auch hier [dieselbe App](../../../docs/betrieb.md#eine-sicherung-prüfen).

Kopiere zusammen mit `sicherungen/` auch `.env`, `alertmanager.yml`, `scrape.yml`
und `regeln/` verschlüsselt auf einen anderen Rechner, darin stehen Schlüssel. Die
Messwerte sichert niemand.

## Anpassen

- **Weitere Rechner:** dort [node_exporter](https://github.com/prometheus/node_exporter)
  starten, in [scrape.yml](scrape.yml) eintragen, dann
  `docker compose restart victoriametrics`.
- **Eigene Regeln:** Dateien in [regeln/](regeln/) ändern oder dazulegen,
  dann `docker compose restart vmalert`.
- **Zweiter Empfänger für den Fall, dass Vink ausfällt:** in
  [alertmanager.yml](alertmanager.yml) steht ein auskommentiertes Beispiel.
