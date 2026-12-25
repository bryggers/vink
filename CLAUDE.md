# Vink – Projektgedächtnis (Kern)

**Vink** (dänisch *et vink*: ein Wink, ein Zeichen, ein Hinweis) bringt
Alarme aus Alertmanager, Grafana und eigenen Apps aufs Handy, als App auf dem
Home-Bildschirm, mit Ansicht, Verlauf, Stummschalten und Wartung. Jeder
betreibt es selbst. Der Name steht groß („Vink“), technisch klein (`vink`).

Diese Datei ist der schlanke Einstieg und enthält nur, was immer gilt.
Fachliches steht in `docs/` und wird bei Bedarf gelesen. Zu einer eigenen
Instanz gehört eine `CLAUDE.local.md` daneben (nicht im Repo).

## Stand

| | |
|---|---|
| Stack | SvelteKit 3, Svelte 5, PostgreSQL 18, Drizzle, Node-Adapter, `web-push` |
| Betrieb | Docker, gebaut aus dem Repo: [docker/docker-compose.yml](docker/docker-compose.yml) |
| Eingänge | `POST /eingang` (Webhook), `PUT /api/v1/alarme` (voller Stand) |
| Anmeldung | Lokale Konten und/oder OIDC, direkt in der App |
| Lizenz | AGPL-3.0-or-later |

## Wegweiser

| Datei | Inhalt |
|---|---|
| [docs/architektur.md](docs/architektur.md) | Datenfluss, Tabellen, warum so. **Vor Fragen zum Aufbau lesen** |
| [docs/oberflaeche.md](docs/oberflaeche.md) | Ansichten, Farben, Bedienung, Entscheidungen |
| [docs/api.md](docs/api.md) | Schnittstelle für Programme, Zusagen nach außen |
| [docs/quellen.md](docs/quellen.md) | Alertmanager, Grafana, Prometheus, Home Assistant anschließen |
| [docs/verbindungen.md](docs/verbindungen.md) | Pleje, Home Assistant und Styr verbinden |
| [docs/anmeldung.md](docs/anmeldung.md) | Konten, Einladungen, OIDC |
| [docs/konfiguration.md](docs/konfiguration.md) | Alle Variablen |
| [docs/installation.md](docs/installation.md), [docs/betrieb.md](docs/betrieb.md) | Aufsetzen, HTTPS, Sicherung, Überwachung |
| [docs/lizenzen.md](docs/lizenzen.md) | Abhängigkeiten, Symbole |
| [docs/aenderungsverlauf.md](docs/aenderungsverlauf.md) | Verlauf, neue Einträge oben |

## Entwickeln

```sh
cd app
npm ci
cp .env.lokal.example .env
mkdir -p .lokal
npm run dev:db          # PGlite auf 54330, läuft weiter
npm run db:migrate
npm run dev             # http://127.0.0.1:5178, angemeldet als „anna“
npm run probewelt       # Alertmanager, vmalert und Messwerte, alles erfunden
npm run check && npm test && npm run build
```

Nach einer Änderung am Meldeweg (`eingang.ts`, `alarme.ts`, `push.ts`) den Würfeltest länger
laufen lassen, mit ein paar Startwerten: `WUERFEL=3000 SAAT=7 npx vitest run tests/wuerfel.test.ts`.

PGlite nimmt nur eine Verbindung, darum `DB_VERBINDUNGEN=1`. Nach einer
Änderung am Servercode kann die erste Anfrage in `npm run dev` einmal 500
geben, bis die alte Verbindung zu ist.

## Regeln für dieses Projekt

- **Nichts von einer echten Anlage ins Repo:** keine Namen, Adressen, Hosts,
  Regeln oder Bildschirmfotos. Beispiele kommen aus der Probewelt
  (`app/werkzeuge/probewelt/`) oder heißen `example.org`.
- **Freiwilliges ist ohne Einrichtung aus**, und die Oberfläche zeigt nur, was
  verbunden ist.
- Alles, was Vink bei anderen abruft, geht über `lib/server/abruf.ts`.
- Zeit wird in der eingestellten Zone gerechnet, nur über `lib/zeit.ts`.
- Eine neue Variable steht in `app/src/env.ts`, `app/.env.example` und
  `docs/konfiguration.md` (ein Test prüft das).
- Schema ändern: `schema.ts`, dann `npm run db:generate`, das SQL **lesen**
  (drizzle-kit vergisst beim Umbenennen gern etwas) und mit einem Altbestand
  testen (`tests/migration.test.ts`). Alte Migrationen nie ändern.
- Felder unter `/api/v1/` kommen dazu, vorhandene bleiben.
- Bezeichner, Kommentare, Oberfläche und Doku sind deutsch. Kommentare sagen,
  was gilt und warum, nicht, wie es früher war; das steht im Verlauf.
- Nach jeder Änderung an Verhalten oder Einrichtung die passende Datei in
  `docs/` und den Änderungsverlauf nachziehen.
