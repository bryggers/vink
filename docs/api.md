# Schnittstelle

Für Programme, die Alarme schicken oder lesen. Alle Antworten sind JSON,
Zeiten ISO 8601 in UTC.

## Schlüssel

`Authorization: Bearer vink_…`, angelegt unter **Einstellungen › Schlüssel**.
Vink zeigt einen Schlüssel nur einmal und speichert nur seinen Hash. Er
öffnet keine Seite der App. Ohne Schlüssel gehen [Anklopfen](#anklopfen) und [Home Assistant verbinden](#home-assistant-verbinden).

| Bereich | In der App | Darf |
|---|---|---|
| `melden` | Alertmanager, Grafana, App oder Skript | `POST /eingang`, `PUT /api/v1/alarme`, `GET /api/v1/info`. Pleje mit dem Schlüssel aus dem [Verbund](#verbund) auch `GET /api/v1/verbund`, dort nur die eigene Verbindung |
| `lesen` | Nur lesen | jedes `GET` unter `/api/v1/`, `GET /metrics` |
| `haushalt` | Home Assistant, Pleje, voller Zugriff | mit `freigaben` nur die [ausgewählten Rechte](#freigaben-für-home-assistant), sonst alles davon, dazu Stummschalten, Wartung und Verbund |
| `klopfen` | (von selbst, beim [Anklopfen](#anklopfen)) | nur, sich zu verbinden, fünf Minuten lang |

`POST`, `PUT` und `DELETE` brauchen `Content-Type: application/json`, auch
ohne Körper. Sonst hält Vink die Anfrage für ein Formular von einer fremden
Seite und lehnt sie ab („Cross-site … form submissions are forbidden“, 403).

Alle anderen Fehler haben die Form `{"fehler": "…"}` mit einem Satz, was nicht
passt:

| Status | Bedeutung |
|---|---|
| 400 | Körper nicht lesbar oder unvollständig |
| 401 | Schlüssel fehlt oder gilt nicht mehr |
| 403 | Bereich oder Freigabe fehlt, oder `Content-Type: application/json` fehlt |
| 404 | Das gibt es nicht (mehr) |
| 409 | Geht so gerade nicht, etwa weil der Alarm schon behoben ist |
| 413 | Zu viele Alarme auf einmal, oder mehr als 4 MB |
| 422 | Eine andere App antwortet nicht wie erwartet (Verbund) |
| 429 | Es hat gerade zu oft geklopft (Anklopfen) |
| 500 | Vink konnte es gerade nicht verarbeiten, später noch einmal versuchen |
| 503 | Alertmanager ist nicht erreichbar, dort liegen die Stummschaltungen. Bei `/eingang`: Gerade ist niemand zu erreichen, später noch einmal versuchen |

## Freigaben für Home Assistant

Bei einer neuen Kopplung gibt `GET /api/v1/info` neben `"bereich": "haushalt"`
die Freigaben dieses Schlüssels zurück. Voreingestellt ist diese Auswahl.

```json
{
  "freigaben": {
    "details": false, "verlauf": false, "melden": true, "stumm": false,
    "wartung": false, "kritisch": false, "ersatzweg": false, "pleje": false
  }
}
```

Auch mit achtmal `false` bleiben `info`, die aktiven Alarme samt Zahlen,
`GET /api/v1/stumm` und der Ereignisstrom lesbar. Für alles Weitere prüft
Vink die Freigaben bei jeder Anfrage. Fehlt eine, antwortet Vink mit 403.

| Freigabe | Erlaubt |
|---|---|
| `details` | Alarmnamen, Titel, Texte, Labels, Links und Angaben zu Stummschaltungen lesen |
| `verlauf` | `?zustand=alle` und einzelne behobene Alarme lesen |
| `melden` | Nur den eigenen Stand mit `PUT /api/v1/alarme` melden |
| `stumm` | Alarme stummschalten und Stummschaltungen aufheben. Für das Aufheben einer Wartung unter `/stumm/{id}` braucht es zusätzlich `wartung` |
| `wartung` | Wartung beginnen und beenden |
| `kritisch` | Zusätzlich zu `stumm` oder `wartung` auch Kritisches stummschalten |
| `ersatzweg` | Unter `/verbund` Home Assistant samt Ersatzweg lesen, eintragen und trennen |
| `pleje` | Unter `/verbund` Pleje lesen, vermitteln und trennen. Einen weiteren Schlüssel anfordern kann Home Assistant damit nicht |

Ohne `details` enthalten Alarme nur `id`, `schwere`, `zustand`, `stumm`, `beginn`,
`ende`, `von_dir` sowie leere Werte für `name`, `titel` und `labels` (`{}`).
Bei Stummschaltungen fehlen `titel`, `wer` und `anlass`. Das Ereignis
`mitteilung` enthält nur `art`, `schwere`, `feuernd`, `behoben` und `alarm_ids`.
Am Ersatzweg bleiben Status und Schwere der Alarme. Auch im Verlauf gelten diese Grenzen.

Ohne `kritisch` lehnt Vink eine Stummschaltung ab, die aktive kritische Alarme
träfe, auch nach Namen oder für eine ganze Gruppe. Künftige kritische Alarme
bleiben laut. `GET /api/v1/verbund` zeigt nur die freigegebenen Verbindungen.
`/eingang` und `/metrics` bleiben für eingeschränkte Schlüssel gesperrt.

Ändert jemand die Freigaben, schließt Vink die Ereignisströme dieses Schlüssels.
Beim Neuverbinden die Freigaben mit `/info` neu lesen. Fehlt `freigaben`,
gilt der volle Umfang des jeweiligen Bereichs.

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
| `annotations` | Freiwillig. `summary` wird die Überschrift, `description` der Text, `link`, `runbook_url`, `dashboard_url`, `home_assistant` und `pleje` werden Verweise |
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
  "zahlen": {
    "alle": 2, "laut": 1, "kritisch": 0, "warnung": 1, "info": 0, "stumm": 1,
    "gilt": true, "stand_um": "2027-01-05T09:12:31.004Z"
  },
  "alarme": [
    {
      "id": 412,
      "name": "PlatteFastVoll",
      "titel": "Platte fast voll",
      "text": "/daten auf nas ist zu 91 % voll.",
      "schwere": "warning",
      "zustand": "feuert",
      "stumm": false,
      "beginn": "2027-01-05T04:52:10.000Z",
      "ende": null,
      "labels": { "alertname": "PlatteFastVoll", "severity": "warning", "host": "nas" },
      "von_dir": false,
      "link": "https://vink.example.org/alarm/412",
      "pfad": "/alarm/412"
    }
  ]
}
```

`laut` ist, was nicht stummgeschaltet ist; `kritisch`, `warnung` und `info`
teilen es auf. Hier steht alles, nicht nur, was mit diesem Schlüssel gemeldet
wurde; das zeigt `von_dir`.

`gilt` ist `false`, solange Vink nicht sicher weiß, was gerade aktiv ist: Alertmanager
antwortet nicht oder ist eben erst gestartet, oder die Quelle der Regeln (vmalert, Prometheus)
antwortet nicht. Eine `0` heißt dann nicht, dass alles ruhig ist.
`stand_um` sagt, wann Vink es zuletzt sicher wusste, `null`: seit dem Start noch nie.

- `?zustand=alle&tage=7` liefert auch Behobenes der letzten Tage (1 bis 365,
  höchstens 400 Einträge), neueste zuerst. Die Zahlen gelten trotzdem für jetzt.
- `GET /api/v1/alarme/{id}` liefert einen: `{ "alarm": { … } }`.

## Stummschalten

Mit dem Bereich `haushalt`. Es wirkt wie in der App: Ist Alertmanager
verbunden, liegen die Stummschaltungen dort.

**`GET /api/v1/stumm`** (auch mit `lesen`): was läuft und was geplant ist.

```json
{
  "wartung": { "bis": "2027-01-05T11:00:00.000Z", "anlass": "Wartung", "auch_kritisches": false },
  "stumm": [
    {
      "id": "7d0c…", "titel": "Platte fast voll",
      "von": "2027-01-05T09:00:00.000Z", "bis": "2027-01-05T10:00:00.000Z",
      "geplant": false, "wartung": false, "wer": "Home Assistant"
    }
  ]
}
```

`wartung` oben ist die laufende Wartung oder `null`.

**`POST /api/v1/stumm`** → `{ "id": "7d0c…", "bis": "…" }`

```json
{ "alarm_id": 412, "minuten": 60, "umfang": "dieser" }
```

`umfang` ist `dieser` (Standard) oder `alle` (alle seiner Art). Statt
`alarm_id` geht `{ "name": "PlatteFastVoll", "minuten": 60 }`, auch wenn
gerade nichts feuert; das gilt für alle dieser Art. `minuten` 1 bis 43200.

Läuft dieselbe Stummschaltung schon mindestens so lange, ändert sich nichts, und
`bis` nennt ihr Ende. `409`: Der Alarm mit dieser `alarm_id` ist schon behoben, oder
Alertmanager kennt ihn nach einem Neustart noch nicht. Bei
`503` hat Alertmanager nicht geantwortet, vielleicht hat es trotzdem geklappt: `GET`
sagt, was gilt. Noch einmal schicken geht. Kommt der erste Versuch doch noch an, ersetzt
ihn der zweite.

**`DELETE /api/v1/stumm/{id}`** hebt es auf → `{ "id": "7d0c…", "aufgehoben": true }`

### Wartung

Alles stumm, außer Kritischem und den Alarmen über Vink selbst.

- **`POST /api/v1/wartung`** mit `{ "minuten": 60, "anlass": "Umbau", "auch_kritisches": false }`
  → `{ "bis": "…" }`. Nur `minuten` (1 bis 10080) ist Pflicht. Läuft schon
  eine Wartung, gilt danach die neue.
- **`DELETE /api/v1/wartung`** beendet sie → `{ "beendet": true }`, oder
  `false`, wenn keine lief. Geplante Wartungen bleiben.

## `GET /api/v1/ereignisse`: zuhören

Server-Sent Events, alle 25 Sekunden ein Kommentar `: herzschlag`.

| Ereignis | Nutzlast | Wann |
|---|---|---|
| `alarme` | `{}` | An Alarmen oder Stummschaltungen ist etwas anders: beides neu laden. Kommt auch mehrmals kurz nacheinander, etwa vor und nach einer Mitteilung |
| `mitteilung` | siehe unten | Vink meldet sich, genau mit dem, was aufs Handy geht |

```json
{
  "art": "alarm", "name": "PlatteFastVoll",
  "titel": "Platte fast voll", "text": "/daten auf nas ist zu 91 % voll.",
  "schwere": "warning", "feuernd": 1, "behoben": 0,
  "alarm_ids": [412], "link": "https://vink.example.org/alarm/412"
}
```

`art` ist `alarm` oder `entwarnung`. Stummgeschaltetes kommt hier nicht vor. War ein Alarm
vorbei, bevor Vink ihn melden konnte, kommt trotzdem erst `alarm`, dann `entwarnung`. Erreichte er
erst lange nach seinem Ende jemanden, beginnt der Titel der `entwarnung` mit „Vorbei: “, und hatte Vink
dazwischen neu gestartet, kommt nur sie. Ein Gerät, das länger nicht antwortet, liest später
womöglich einen anderen Text als hier: was dann gilt.
Nach dem Verbinden einmal alles laden: Verpasstes wird nicht nachgereicht.
Wird der Schlüssel widerrufen, endet die Verbindung. Ebenso, wenn ein Programm
sie offen hält, aber nicht liest: nach 100 Mitteilungen oder gut einer Minute.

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
  "bereich": "melden",
  "funktionen": {
    "alertmanager": true,
    "regeln": true,
    "messwerte": true,
    "web_push": true,
    "ersatzweg": false,
    "oidc": false,
    "pleje": true,
    "home_assistant": true
  }
}
```

`instanz_id` bleibt über Neustarts und Updates gleich. `bereich` ist der des
Schlüssels, mit dem gefragt wurde. Beim Schlüssel vom [Anklopfen](#anklopfen) steht
dazu `klopft_bei`, die App, bei der es klopft, oder `null`, wenn bei keiner mehr.
`funktionen` sagt, was eingerichtet ist,
nicht ob es gerade antwortet. `ha_pfad` ist für
einen Betrieb in Home Assistant vorgesehen und bisher immer `null`.

## Verbund

Damit sich zwei Apps gegenseitig kennen, genügt eine Eingabe
([Anleitung](verbindungen.md)). Die eine meldet sich mit einem gültigen
Schlüssel (Bereich `haushalt`) bei der anderen und stellt ihr dabei einen
eigenen aus. Pleje und Styr sprechen dasselbe Protokoll.

Der Schlüssel, den Vink für Pleje ausstellt, hat den Bereich `melden`. Er darf
außerdem Plejes eigene Verbindung erneuern und trennen, eine andere nicht
(**403**).

**`POST /api/v1/verbund`** für Pleje:

```json
{ "app": "pleje", "url": "https://pleje.example.org", "schluessel": "pleje_…", "link": "https://pleje.example.org" }
```

| Feld | |
|---|---|
| `url`, `schluessel` | wie der Server von Vink Pleje erreicht |
| `link` | Adresse für Browser, freiwillig. Nur `http(s)`, anderes fällt weg |
| `brauche_schluessel` | `true`: Der Absender hat sich mit einem geliehenen Schlüssel angemeldet. Die Antwort enthält einen eigenen für ihn (`schluessel`, Bereich `melden`). Ein früherer gilt weiter, bis der neue zum ersten Mal benutzt wird; `GET /api/v1/info` zählt nicht |
| `leihweise` | `true`: `schluessel` gehört jemand anderem, Home Assistant vermittelt. Vink meldet sich damit bei Pleje an und lässt sich einen eigenen geben. Klappt das nicht gleich, versucht Vink es jeden Tag wieder |
| `deine_url` | nur mit `leihweise`: unter welcher Adresse der Absender Vink erreicht. Vink nennt sie Pleje als seine |
| `melden` | nur mit `leihweise`: ob Pleje Überfälliges als Alarm hierher meldet |
| `ersetzen` | `true`: ein anderes, schon verbundenes Pleje ablösen |

Vink fragt unter `url` nach und speichert nur, wenn dort Pleje antwortet →
`{ "app": "vink", "instanz_id", "version", "link", "ha_pfad", "gegenseitig": true }`.
**409**, wenn schon ein anderes Pleje verbunden ist oder inzwischen getrennt
wurde, **422**, wenn unter `url` keines antwortet. Auf `brauche_schluessel` folgt nie ein Rückruf, sonst riefen
sich zwei Apps im Kreis.

Bei `leihweise: true` prüft Vink, ob Pleje die Verbindung ausdrücklich
bestätigt und einen eigenen Schlüssel für Vink zurückgibt. Fehlt diese
Bestätigung, lautet die Antwort `gegenseitig: false`, und in `grund` steht
ein Satz dazu. Ist Pleje erreichbar, kann Vink weiterhin Daten von dort lesen,
mit dem eigenen Schlüssel, wenn es schon einen hatte, der noch gilt. Meldet Pleje später einen
gestörten oder fehlenden Rückweg, gibt auch `GET /api/v1/verbund`
`gegenseitig: false` zurück. Die Zugangsdaten bleiben erhalten.

**Für Home Assistant** meldet sich die Integration:

```json
{ "app": "home_assistant", "link": "https://ha.example.org", "ersatz_url": "https://ha.example.org/api/webhook/…" }
```

`ersatz_url` ist freiwillig und wird der [Ersatzweg](quellen.md#ersatzweg).
Vink schickt sofort, noch vor der Antwort, eine Probe dorthin
(`commonLabels.alertname` = `VinkProbe`); kommt sie nicht an, **422**. **409**,
wenn schon ein anderer Ersatzweg eingerichtet ist; mit `"ersetzen": true` geht
es trotzdem.

- **`GET /api/v1/verbund`** → `{ "pleje": { "stand", "url", "gegenseitig", "melden", "instanz_id" }, "home_assistant": { "stand", "url", "ersatzweg" } }`; `stand` ist `verbunden`, `aus` oder `fehler`.
- **`DELETE /api/v1/verbund/{app}`** trennt → `{ "app": "pleje", "getrennt": true }`. Mit der Kopfzeile `x-instanz` nennt Pleje seine Kennung: Ist Vink mit einem anderen Pleje verbunden, bleibt diese Verbindung stehen.
  Mit dem Schlüssel, den Vink der App ausgestellt hat, kommt es von ihr
  selbst, dann sagt Vink dort nicht noch einmal Bescheid. Mit jedem anderen
  erfährt sie es.
- Erst ab 0.6.2: `instanz_id` in `GET /api/v1/verbund`, diese Abfrage auch mit
  dem Schlüssel aus dem Verbund (die Antwort enthält dann nur `pleje`), `grund`
  in der Antwort auf `leihweise` und die Kopfzeile `x-instanz`. Auch dass
  `gegenseitig` einen später gestörten Rückweg zeigt, gilt erst seitdem.

## Home Assistant verbinden

`POST /api/v1/home-assistant` nimmt JSON ohne Anmeldung an.
Mit `{"action":"start","app":"vink"}` erhält die Integration eine sechsstellige
Zahl (`user_code`), einen geheimen `device_code` und die Frist `expires_in` in
Sekunden. Nur die Zahl steht im Link `/home-assistant?code=123456`.
Die angemeldete Person wählt in Vink die [Freigaben](#freigaben-für-home-assistant) und bestätigt den Zugriff.

Mit `{"action":"redeem","app":"vink","device_code":"…"}` erhält die Integration
einmalig `api_key` für den Bereich `haushalt`. Bis zur Freigabe antwortet die
App mit 202. Bei fehlender Berechtigung oder vollem Schlüsselspeicher gilt 409,
bei Ablehnung, Ablauf oder erneutem Abruf 410 und bei zu vielen Starts 429.
Offene Anfragen verfallen nach fünf Minuten und bei einem Neustart.
Verwende HTTPS oder ein vertrautes privates Netz.

## Anklopfen

Verbinden, ohne einen Schlüssel zu kopieren. Unterscheiden sich die Adressen nur
im Namen (`vink.example.net`, `pleje.example.net`), finden sich die Apps selbst.
Die eine klopft an und gibt einen Schlüssel mit, der nur zum Verbinden taugt. In
der anderen tippt jemand **Erlauben**, dann tauscht sie ihn über den
[Verbund](#verbund) gegen einen eigenen (`brauche_schluessel`). Pleje spricht dasselbe
Protokoll.

**`GET /api/v1/anklopfen?von=https://pleje.example.net`** →
`{ "app": "vink", "nachbar": true }`. `nachbar` sagt, ob Vink aufmachte, wenn es
von dort klopft. Mehr erfährt hier niemand.

**`POST /api/v1/anklopfen`**

```json
{ "app": "pleje", "url": "https://pleje.example.net", "schluessel": "pleje_…", "zahl": "47", "wer": "anna" }
```

| Feld | |
|---|---|
| `url` | die eigene Adresse des Absenders. Sie muss die sein, die Vink für diesen Nachbarn selbst ausrechnet, sonst **403** |
| `schluessel` | der vom Klopfen. Vink fragt damit beim Absender nach, und dessen `GET /api/v1/info` muss `"bereich": "klopfen"` und `"klopft_bei": "vink"` sagen, sonst **422**. Ein anderer Schlüssel genügt nicht. Fehlt `klopft_bei`, ist es eine ältere Fassung, dann zählt der Bereich allein |
| `zahl` | zweistellig, steht auf beiden Bildschirmen, damit man sie vergleicht |
| `wer` | Benutzername dessen, der getippt hat, freiwillig. Heißt hier jemand so, geht die Mitteilung nur an diese Person, sonst an alle |

→ `{ "app": "vink", "bis": "2026-12-27T10:04:30.000Z" }`. So lange steht die
Frage in Vink, viereinhalb Minuten. **409**, wenn schon eine andere Instanz
verbunden ist. **429** nach zehnmal Klopfen in zehn Minuten; wer sich nicht
ausweist, zählt nicht mit. Ebenso, wenn Vink gerade zwanzigmal zugleich beim
Nachbarn nachfragt.

**`DELETE /api/v1/anklopfen`** mit `{ "app", "schluessel" }` heißt: Daraus wird
nichts. Es gilt in beide Richtungen, wenn drüben niemand mehr klopft und wenn dort
jemand ablehnt. Mit `"gescheitert": true` sollte es sein, ging aber nicht. Es zählt
nur der Schlüssel, mit dem geklopft wurde → `{ "app": "vink", "erledigt": true }`.

Der Schlüssel vom Klopfen öffnet nur `GET /api/v1/info` und den
[Verbund](#verbund) der App, für die er ist, sonst **403**. Eintragen kann sie
sich damit einmal, danach **409**. Als ihre Adresse gilt die, bei der geklopft
wurde, gleich was in `url` steht. Trennt sie damit, endet nur, was über ihn kam.
Er endet nach fünf Minuten, beim Abbrechen und beim Neustart, auch wenn die
Verbindung steht.

## `POST /eingang`: Webhook

Nimmt, was Alertmanager (`webhook_configs`, Fassung 4) und Grafana (Contact
Point „Webhook“) schicken. Anders als bei `PUT /api/v1/alarme` entscheidet
hier der Absender, wann er sich meldet: Jeder Aufruf wird eine Mitteilung.
Eigene Programme sind mit `PUT` besser bedient. Kann eines nur `POST`, genügt
`alerts`:

```json
{ "alerts": [{ "status": "firing", "labels": { "alertname": "NasWeg", "severity": "critical" }, "annotations": { "summary": "NAS antwortet nicht" } }] }
```

`status` ist `firing` oder `resolved`, und an den Labels erkennt Vink denselben
Alarm wieder. `version` lässt das Programm weg: Mit `"version": "4"` meldet sich
Alertmanager.

Antwort `200`, sobald eingetragen und zugestellt ist. War gerade niemand zu
erreichen, weder ein Gerät noch der [Ersatzweg](quellen.md#ersatzweg), kommt
`503`, und Alertmanager versucht es von selbst noch einmal, genau wie bei `500`. `500` heißt,
dass sich etwas nicht eintragen ließ. Die übrigen Alarme stehen dann trotzdem da, und
gemeldet sind alle; beim zweiten Versuch kommen sie nicht doppelt.
Ist er nicht mit Vink verbunden, oder kommt der Alarm von Grafana, nimmt Vink
ihn trotzdem an und stellt ihn selbst zu, sobald es wieder geht. `503` gibt es
dann nur für eine Erinnerung an etwas, das schon gemeldet ist. Alle Versuche
stehen in einer Zeile im Verlauf.

Steht in einem Aufruf ein Alarm als vorbei, von dem noch niemand weiß, meldet Vink ihn erst
als Alarm und dann als behoben.

Kommt eine Entwarnung erst an, wenn derselbe Alarm schon wieder aktiv ist, beendet sie ihn
nicht, und es geht auch keine Mitteilung hinaus. Dafür vergleicht Vink ihr `endsAt` mit dem
Beginn. Schickt ein Absender kein `startsAt`, gilt als Beginn, wann Vink den Alarm zum
ersten Mal sah. Dann sollte die Uhr des Absenders stimmen.

`zugestellt` zählt die Geräte, die den Alarm in diesem Augenblick haben. Antwortet eines gerade
nicht, wartet Vink nicht darauf, es bekommt ihn später. Im Verlauf zählt es dann mit.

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
