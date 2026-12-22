# Schnittstelle

Für Programme, die Alarme schicken oder lesen. Alle Antworten sind JSON,
Zeiten ISO 8601 in UTC.

## Schlüssel

`Authorization: Bearer vink_…`, angelegt unter **Einstellungen › Schlüssel**.
Vink zeigt einen Schlüssel nur einmal und speichert nur seinen Hash. Er
öffnet keine Seite der App.

| Bereich | In der App | Darf |
|---|---|---|
| `melden` | Alertmanager, Grafana, App oder Skript | `POST /eingang`, `PUT /api/v1/alarme`, `GET /api/v1/info` |
| `lesen` | Nur lesen | jedes `GET` unter `/api/v1/`, `GET /metrics` |
| `haushalt` | Voller Zugriff | alles davon |

Fehler haben immer die Form `{"fehler": "…"}` mit einem Satz, was nicht
passt:

| Status | Bedeutung |
|---|---|
| 400 | Körper nicht lesbar oder unvollständig |
| 401 | Schlüssel fehlt oder gilt nicht mehr |
| 403 | Schlüssel hat den falschen Bereich, oder `Content-Type: application/json` fehlt |
| 413 | Zu viele Alarme auf einmal, oder mehr als 4 MB |
| 500 | Vink konnte es gerade nicht verarbeiten, später noch einmal versuchen |

## `PUT /api/v1/alarme`: den Stand melden

Schickt **alles, was gerade gilt**. Vink vergleicht mit dem letzten Stand
desselben Schlüssels: Neues wird gemeldet, was fehlt, gilt als behoben und
bekommt eine Entwarnung. Eine leere Liste heißt: alles in Ordnung.
Denselben Stand mehrfach zu schicken, ist unschädlich und erwünscht.

```http
PUT /api/v1/alarme
Authorization: Bearer vink_…
Content-Type: application/json

{
  "alarme": [
    {
      "labels": { "alertname": "FilterFaellig", "severity": "warning", "geraet": "Lüftung" },
      "annotations": {
        "summary": "Filter ist fällig",
        "description": "Lüftung: seit 3 Tagen",
        "link": "https://pflege.example.org/aufgabe/12"
      },
      "startsAt": "2027-01-05T08:00:00Z"
    }
  ]
}
```

| Feld | |
|---|---|
| `labels` | Pflicht, darin `alertname`. Alle Labels zusammen sind die Identität des Alarms: Ändert sich eines, ist es ein anderer Alarm. Messwerte gehören deshalb in `annotations` |
| `labels.severity` | `critical`, `warning` (Standard) oder `info` |
| `annotations` | Freiwillig. `summary` wird die Überschrift, `description` der Text, `link`, `runbook_url` und `dashboard_url` werden Verweise |
| `startsAt` | Freiwillig, seit wann. Ohne Angabe gilt der Zeitpunkt, an dem Vink ihn zum ersten Mal sieht |
| `generatorURL` | Freiwillig, wo der Alarm entstand |

`Content-Type: application/json` ist Pflicht; `curl -d` schickt von sich aus
etwas anderes und bekommt 403. Höchstens 500 Alarme. Antwort `200`:

```json
{ "feuernd": 1, "neu": 1, "behoben": 0 }
```

`neu` und `behoben` zählen, was sich mit diesem Aufruf geändert hat.
Stummgeschaltetes zählt mit, meldet sich aber nicht.

## `GET /api/v1/alarme`: was gerade feuert

```json
{
  "jetzt": "2027-01-05T09:12:44.120Z",
  "zahlen": { "alle": 2, "laut": 1, "kritisch": 0 },
  "alarme": [
    {
      "id": 412,
      "name": "PlatteFastVoll",
      "titel": "Platte fast voll",
      "text": "/daten auf nas ist zu 91 % voll.",
      "schwere": "warning",
      "stumm": false,
      "beginn": "2027-01-05T04:52:10.000Z",
      "labels": { "alertname": "PlatteFastVoll", "severity": "warning", "host": "nas" },
      "link": "https://vink.example.org/alarm/412"
    }
  ]
}
```

`laut` und `kritisch` zählen ohne Stummgeschaltetes. Hier steht alles, nicht
nur, was mit diesem Schlüssel gemeldet wurde.

## `GET /api/v1/info`: wer antwortet

Taugt auch, um Adresse und Schlüssel zu prüfen.

```json
{
  "app": "vink",
  "version": "0.2.0",
  "instanz_id": "0f8b6c1e-5a52-4c1e-9d0b-3d1f0a5f7a11",
  "haushalt_name": null,
  "link": "https://vink.example.org",
  "ha_pfad": null,
  "funktionen": {
    "alertmanager": true,
    "regeln": true,
    "messwerte": true,
    "web_push": true,
    "ersatzweg": false,
    "oidc": false
  }
}
```

`instanz_id` bleibt über Neustarts und Updates gleich. `ha_pfad` ist für
einen Betrieb in Home Assistant vorgesehen und bisher immer `null`.

## `POST /eingang`: Webhook

Nimmt, was Alertmanager (`webhook_configs`, Fassung 4) und Grafana (Contact
Point „Webhook“) schicken. Anders als bei `PUT /api/v1/alarme` entscheidet
hier der Absender, wann er sich meldet: Jeder Aufruf wird eine Mitteilung.
Eigene Programme sind mit `PUT` besser bedient.

Antwort `200`, sobald eingetragen und zugestellt ist. Bei `500` versucht
Alertmanager es von selbst noch einmal.

```json
{ "zugestellt": 2, "ersatz": false, "still": false, "stumm": false, "alarme": 1 }
```

## `GET /metrics`

Zahlen über Vink selbst für Prometheus, siehe
[docs/betrieb.md](betrieb.md#vink-selbst-überwachen).

## `GET /gesundheit`

Ohne Schlüssel. `ok` mit Status 200, solange die Datenbank antwortet, sonst 503.

## Verlässlichkeit

Unter `/api/v1/` kommen Felder dazu, vorhandene bleiben. Wer Antworten liest,
übergeht unbekannte Felder. Änderungen stehen im
[Änderungsverlauf](aenderungsverlauf.md).
