# Vink mit kompletter Überwachung

Für alle, die noch kein Prometheus und keinen Alertmanager haben: ein
Compose-Projekt, das alles mitbringt.

```
node-exporter ─> VictoriaMetrics <─ vmalert ─> Alertmanager ─> Vink ─> Handy
  Messwerte        speichert          prüft       bündelt        meldet
```

| Dienst | Was | Von außen |
|---|---|---|
| `vink` | Die App | Port 3000 |
| `db` | PostgreSQL für Vink | nein |
| `alertmanager` | Bündelt Alarme und schickt sie an Vink | nein |
| `vmalert` | Prüft die Regeln aus [regeln/](regeln/) | nein |
| `victoriametrics` | Speichert die Messwerte, 90 Tage | nein |
| `node-exporter` | Platten, Speicher und Last dieses Rechners | nein |

## Starten

```sh
git clone https://github.com/bryggers/vink.git
cd vink/docker/beispiele/komplett
echo 'ORIGIN=http://192.168.1.20:3000' > .env   # Adresse dieses Rechners
docker compose up -d --build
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
  --annotation=summary='Nur eine Probe' --alertmanager.url=http://localhost:9093
```

Er verschwindet nach fünf Minuten von selbst wieder, mit einer Entwarnung.

## Anpassen

- **Weitere Rechner:** dort [node_exporter](https://github.com/prometheus/node_exporter)
  starten, in [scrape.yml](scrape.yml) eintragen, dann
  `docker compose restart victoriametrics`.
- **Eigene Regeln:** Dateien in [regeln/](regeln/) ändern oder dazulegen,
  dann `docker compose restart vmalert`.
- **Zweiter Empfänger für den Fall, dass Vink ausfällt:** in
  [alertmanager.yml](alertmanager.yml) steht ein auskommentiertes Beispiel.
