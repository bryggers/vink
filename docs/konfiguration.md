# Einstellungen

Vink liest seine Einstellungen beim Start aus der Umgebung, mit der
Compose-Datei also aus `.env` daneben. Mit ihr ist nur `ORIGIN` von Hand zu
setzen. Die Spalte „Standard“ gilt für das Abbild; ohne Docker fehlen
`ORIGIN`, `BODY_SIZE_LIMIT` und die `VAPID_…`-Werte. Passt ein Wert nicht, startet Vink nicht und sagt im Log, woran es
liegt. Nach einer Änderung `docker compose up -d`.

Vorlage zum Kopieren: [app/.env.example](../app/.env.example).

Alertmanager, Regeln, Messwerte und Ersatzweg lassen sich auch in der App
verbinden (**Einstellungen › Quellen**). Was dort steht, hat Vorrang.
Trennen in der App holt den Wert aus der Umgebung zurück.

## Server

| Variable | Standard | |
|---|---|---|
| `ORIGIN` | `http://localhost:3300` | Adresse im Browser, ohne Schrägstrich am Ende |
| `DATABASE_URL` | aus `/geheim/db_passwort` | PostgreSQL, `postgres://vink:passwort@db:5432/vink`. Einzige Pflichtangabe ohne die mitgelieferte Compose-Datei |
| `TZ` | `Europe/Berlin` | Zeitzone für Uhrzeiten, Tage und die Nachtruhe, für alle Geräte gleich |
| `EIGENE_ADRESSE` | wie `ORIGIN` | Unter welcher Adresse andere Server Vink erreichen, z. B. `http://vink:3000`. Nur nötig, wenn sie sich von der im Browser unterscheidet. Pleje bekommt sie beim [Verbinden](verbindungen.md) genannt |
| `HAUSHALT_NAME` | – | Name dieser Instanz für Programme (`GET /api/v1/info`) |
| `ADDRESS_HEADER` | – | Kopfzeile mit der Adresse des Geräts, hinter einem Proxy `X-Forwarded-For`. Nur dann setzen |
| `XFF_DEPTH` | `1` | Zahl der Proxys davor |
| `PORT` | `3000` | Port im Container |
| `BODY_SIZE_LIMIT` | `4M` | Größte Anfrage |
| `DB_VERBINDUNGEN` | `10` | Höchstzahl gleichzeitiger Verbindungen zur Datenbank |

## Anmeldung

Erklärt in [docs/anmeldung.md](anmeldung.md).

| Variable | Standard | |
|---|---|---|
| `LOKALE_KONTEN` | an ohne OIDC, sonst aus | `an` oder `aus`: Benutzername und Passwort |
| `OIDC_ISSUER` | – | Adresse des Anbieters. Braucht `OIDC_CLIENT_ID` |
| `OIDC_CLIENT_ID` | – | Kennung von Vink beim Anbieter |
| `OIDC_CLIENT_SECRET` | – | Leer bei einem öffentlichen Client |
| `OIDC_NAME` | `SSO` | Beschriftung: „Mit … anmelden“ |
| `OIDC_SCOPES` | `openid profile email`, dazu `offline_access` und bei `OIDC_GRUPPEN` `groups`, wenn angeboten | Durch Leerzeichen getrennt |
| `OIDC_ANMELDUNG` | `eingeladen` | `eingeladen` oder `alle`: wer ein neues Konto bekommt |
| `OIDC_GRUPPEN` | – | Kommaliste. Wer in einer davon ist, bekommt ein Konto |
| `OIDC_EMAILS` | – | Kommaliste von Adressen oder Domains (`@example.org`) |

## Mitteilungen

Mit der Compose-Datei entstehen die Schlüssel beim ersten Start. Ohne sie:
`npx web-push generate-vapid-keys`. Wer sie wechselt, muss auf jedem Gerät
die Mitteilungen neu einschalten.

| Variable | Standard | |
|---|---|---|
| `VAPID_PUBLIC_KEY` | aus `/geheim/vapid.json` | Öffentlicher Schlüssel |
| `VAPID_PRIVATE_KEY` | aus `/geheim/vapid.json` | Privater Schlüssel. Leer = keine Mitteilungen |
| `VAPID_SUBJECT` | `https://github.com/bryggers/vink` | Kontakt für den Push-Dienst, `mailto:…` oder `https://…` |

## Alarme und Quellen

Erklärt in [docs/quellen.md](quellen.md).

| Variable | Standard | |
|---|---|---|
| `EINGANG_SCHLUESSEL` | – | Fester Schlüssel für `POST /eingang`, für Einrichtungen, die alles in Dateien halten. Sonst Schlüssel in der App anlegen |
| `ALERTMANAGER_URL` | – | Etwa `http://alertmanager:9093` |
| `ALERTMANAGER_TOKEN` | – | Bearer-Token, wenn nötig |
| `IGNORIEREN` | `Watchdog,InfoInhibitor` | Alarmnamen, die Vink nie zeigt. `keine` = alles zeigen |
| `UEBERNAHME_AM` | – | Beim Umstieg von einem anderen Empfänger: Zeitpunkt der Umstellung, `2027-01-01T12:00:00Z` |
| `REGELN_URL` | `MESSWERTE_URL` | vmalert oder Prometheus, etwa `http://vmalert:8880` |
| `REGELN_TOKEN` | – | Bearer-Token, wenn nötig |
| `REGELN_OEFFENTLICH` | – | Dieselbe Oberfläche, wie du sie im Browser öffnest |
| `MESSWERTE_URL` | `REGELN_URL`, wenn das ein Prometheus ist | Prometheus oder VictoriaMetrics |
| `MESSWERTE_TOKEN` | – | Bearer-Token, wenn nötig |
| `ERSATZ_URL` | – | Webhook für Alarme, die kein Gerät bekommen kann |
| `ERSATZ_TOKEN` | – | Bearer-Token, wenn nötig |
| `ERSATZ_NAME` | `Ersatzweg` | Wie er in der Oberfläche heißt, etwa `Home Assistant` |

Benutzer und Passwort einer Quelle gehen als `https://name:passwort@host`.

## Überwachung

| Variable | Standard | |
|---|---|---|
| `METRIK_URL` | – | Zahlen über Vink jede Minute dorthin schicken, siehe [docs/betrieb.md](betrieb.md#vink-selbst-überwachen) |

## Geheimnisse aus Dateien

Im Container geht für jedes Geheimnis auch der Pfad zu einer Datei, etwa für
Docker-Secrets: `OIDC_CLIENT_SECRET_DATEI=/run/secrets/oidc`. Das gilt für
`DATABASE_URL`, `OIDC_CLIENT_SECRET`, `EINGANG_SCHLUESSEL`,
`ALERTMANAGER_TOKEN`, `REGELN_TOKEN`, `MESSWERTE_TOKEN`, `ERSATZ_URL`,
`ERSATZ_TOKEN` und `VAPID_PRIVATE_KEY`.

Der Ordner für die selbst erzeugten Geheimnisse heißt `/geheim`
(`VINK_GEHEIM`), der Datenbank-Dienst darin `db` (`VINK_DB_HOST`).

## Nur für die Entwicklung

| Variable | |
|---|---|
| `SCHEIN_BENUTZER` | In `npm run dev` ohne Anmeldung als diese Person angemeldet. Im gebauten Server ohne Wirkung |
