# Quellen anschließen

Es gibt zwei Richtungen:

- **Alarme kommen zu Vink.** Alertmanager, Grafana, eine App oder ein Skript
  schickt sie. Dafür braucht der Absender einen Schlüssel
  (**Einstellungen › Schlüssel**).
- **Vink fragt nach.** Es liest aktive Alarme, Regeln und Messwerte und
  schaltet in Alertmanager stumm. Dafür braucht Vink die Adressen
  (**Einstellungen › Quellen**).

| | Alarme kommen an | Stummschalten | Tab „Regeln“ | Kurve im Alarm |
|---|---|---|---|---|
| Nur ein Schlüssel | ja | in Vink | – | – |
| dazu Alertmanager verbunden | ja, auch bei verlorenem Webhook | in Alertmanager | – | – |
| dazu vmalert oder Prometheus | | | ja | mit Prometheus |
| dazu Messwerte | | | | ja |

Alle Adressen gelten vom Server aus, auf dem Vink läuft. Beim Verbinden fragt
Vink dort nach und sagt, was antwortet oder woran es liegt. Dieselben Werte
lassen sich auch als [Umgebungsvariablen](konfiguration.md) setzen; was in
der App steht, hat Vorrang.

## Was in einem Alarm stehen sollte

Vink kommt mit jedem Alarm zurecht. Gut lesbar wird er so:

| Feld | Wofür |
|---|---|
| Label `alertname` | Name der Art, Pflicht. Alarme mit demselben Namen stehen zusammen |
| Label `severity` | `critical`, `warning` oder `info`. Andere Schreibweisen (`page`, `error`, `high`, `none` …) ordnet Vink zu, Unbekanntes gilt als Warnung |
| Annotation `summary` | Überschrift: „Platte fast voll“ |
| Annotation `description` | Eine Zeile zum einzelnen Fall: „/daten auf nas ist zu 91 % voll.“ |
| Annotationen `runbook_url`, `dashboard_url`, `link` | Adressen; im Alarm als „Anleitung“, „Dashboard“ und „Mehr dazu“ |

`critical` ist, was auch nachts wecken darf: Es kommt in der Nachtruhe durch
und bleibt in einer Wartung laut.

## Alertmanager

### Alarme schicken

Unter **Einstellungen › Schlüssel** einen Schlüssel für „Alertmanager“
anlegen und den Eintrag in `alertmanager.yml` übernehmen:

```yaml
route:
  receiver: vink
  group_by: [alertname]

receivers:
  - name: vink
    webhook_configs:
      - url: https://vink.example.org/eingang
        send_resolved: true
        http_config:
          authorization:
            credentials: vink_…
```

- `group_by: [alertname]` macht aus jeder Alarmart eine Mitteilung. Eine
  spätere zur selben Gruppe ersetzt die ältere auf dem Handy.
- `send_resolved: true` bringt die Entwarnungen.
- `repeat_interval` in der Route bestimmt, wie oft Alertmanager an etwas
  erinnert, das noch aktiv ist.
- Läuft beides im selben Docker-Netz, geht auch `http://vink:3000/eingang`.

**Neben einem anderen Empfänger** (E-Mail, Telegram) bekommt Vink eine eigene
Route mit `continue: true`:

```yaml
route:
  receiver: mail
  routes:
    - receiver: vink
      group_by: [alertname]
      continue: true
    - receiver: mail
```

**Beim Umstieg** schickt Alertmanager alles, was gerade aktiv ist, dem neuen
Empfänger noch einmal. Wer das nicht als Schwall von Mitteilungen möchte,
verbindet erst Alertmanager, setzt `UEBERNAHME_AM` auf den Zeitpunkt der
Umstellung und stellt dann um: Was vorher begann, trägt Vink still ein.

### Alertmanager verbinden

**Einstellungen › Quellen › Alertmanager**, zum Beispiel
`http://alertmanager:9093`. Danach

- gleicht Vink jede Minute ab, was aktiv ist. Ging ein Webhook verloren,
  stimmt die Liste trotzdem.
- liegen Stummschaltungen und Wartungen in Alertmanager und gelten auch für
  dessen andere Empfänger.

Steht Alertmanager hinter einer Anmeldung: Benutzer und Passwort als
`https://name:passwort@host` eintragen oder ein Token angeben.

Von den Hilfsalarmen `Watchdog` und `InfoInhibitor` aus kube-prometheus sagt
Vink nichts (`IGNORIEREN`).

**Mitteilungen kommen nur über den Webhook.** Probier ihn einmal aus, auf dem Rechner mit
Alertmanager (dein Container heißt vielleicht anders):

```sh
docker exec alertmanager amtool alert add Probealarm severity=warning \
  --annotation=summary="Probe" --alertmanager.url=http://localhost:9093
```

Steht der Alarm in Vink, aber auf seiner Seite „0-mal gemeldet“, stimmt in
`alertmanager.yml` die Adresse oder der Schlüssel nicht. Warum, sagt das Log von
Alertmanager.

**Ein zweiter Alertmanager**, etwa im Ferienhaus, bekommt einen eigenen Schlüssel. Vink gleicht
nur den verbundenen ab. Für den zweiten gilt, was er selbst schickt, und stumm schaltet Vink
seine Alarme selbst, wie die von Grafana. Das gilt, sobald der verbundene einmal einen Alarm
geschickt hat, der von oben genügt. Vorher hält Vink beide für einen.

## Grafana

Unter **Alerting › Notification configuration › Contact points** einen neuen vom Typ „Webhook“
anlegen, in älteren Fassungen gleich unter **Alerting › Contact points**. Scheme und Credentials
stehen unter „Optional Webhook settings“:

| Feld | Wert |
|---|---|
| URL | `https://vink.example.org/eingang` |
| HTTP Method | `POST` |
| Authorization Header – Scheme | `Bearer` |
| Authorization Header – Credentials | der Schlüssel aus Vink |

Links zum Dashboard und zum Diagramm übernimmt Vink. Stumm schaltet es
Grafana-Alarme selbst: Der Alarm steht dann weiter in „Aktiv“, meldet sich
aber nicht.

Der Test in Grafana schickt keine Entwarnung. Den Alarm „Notification test“
beendest du auf seiner Seite mit „Als behoben eintragen“.

## Uptime Kuma

Leg unter **Einstellungen › Schlüssel** einen für „App oder Skript“ an. In
Uptime Kuma richtest du unter **Einstellungen › Benachrichtigungen** eine vom
Typ „Webhook“ ein:

| Feld | Wert |
|---|---|
| Post-URL | `https://vink.example.org/eingang` |
| HTTP-Methode | `POST` |
| Anfrage-Body | „Benutzerdefinierter Body“, darin der erste Block |
| Zusätzliche Header | einschalten, darin der zweite Block |

```
{
  "status": "{% if heartbeatJSON.status == 1 %}resolved{% else %}firing{% endif %}",
  "alerts": [{
    "status": "{% if heartbeatJSON.status == 1 %}resolved{% else %}firing{% endif %}",
    "labels": {
      "alertname": {{ monitorJSON.name | default: msg | json }},
      "severity": "{% if monitorJSON %}critical{% else %}warning{% endif %}"
    },
    "annotations": { "description": {{ msg | json }} }
  }]
}
```

```json
{ "Authorization": "Bearer vink_…", "Content-Type": "application/json" }
```

„Testen“ schickt einen Alarm, der stehen bleibt. Auf seiner Seite beendest du
ihn mit „Als behoben eintragen“.

Uptime Kuma meldet nur den Wechsel und versucht es kein zweites Mal. War Vink
gerade aus, fehlt der Alarm. Stell deshalb bei jedem Monitor „Benachrichtigung
erneut senden nach X aufeinanderfolgenden Ausfällen“ ein, bei einer Prüfung je
Minute etwa auf 60. Dann erinnert Vink bei einem langen Ausfall jede Stunde.
Ging nur die Entwarnung verloren, trägst du den Alarm selbst als behoben ein.

## vmalert oder Prometheus (Regeln)

**Einstellungen › Quellen › Regeln**, zum Beispiel `http://vmalert:8880` oder
`http://prometheus:9090`. Das bringt den Tab „Regeln“, „Bahnt sich an“ und das
Stummschalten ganzer Regeln. Vink liest hier nur, Regeln ändern bleibt Sache
der Regeldateien. Es fragt jede Minute nach: Antwortet die Quelle nicht, prüft
vielleicht niemand mehr, ob etwas los ist. „Aktiv“ sagt dann „Stand unbekannt“
statt „Alles ruhig“, und darüber, warum.

Unter „Im Browser“ gehört die Adresse derselben Oberfläche, wie du sie
öffnest. Daraus wird im Alarm „In vmalert ansehen“.

**Bereiche:** Ohne weiteres Zutun ist jede Regelgruppe ein Bereich. Unter
**Einstellungen › Bereiche** lassen sich Gruppen zusammenfassen („Netzwerk“
aus `icmp`, `dns` und `speedtest`). Sie gliedern den Tab „Regeln“ und stehen
bei einer Wartung zur Auswahl. Ein Bereich kann auch Alarme ohne Regel
umfassen. Gib dafür unter **Alarme ohne Regel** das Label und den Wert aus
dem Alarm ein, etwa `quelle` und `home-assistant`. Das geht auch ohne Gruppe.

## Messwerte

**Einstellungen › Quellen › Messwerte**: Prometheus (`http://prometheus:9090`)
oder VictoriaMetrics (`http://victoriametrics:8428`). Sind die Regeln schon
mit einem Prometheus verbunden, nimmt Vink dasselbe.

Damit zeigt ein Alarm den Messwert seiner Regel über 6 Stunden, 24 Stunden
oder 7 Tage mit der Schwelle, und „Schwelle ausprobieren“ rechnet auf der
Seite einer Regel nach, wie oft sie in den letzten 7 Tagen mit einem anderen
Wert aktiv gewesen wäre. Beides geht bei Regeln der Form „Ausdruck, Vergleich,
Zahl“, also den meisten.

## Eigene Apps und Skripte

Sie melden mit `PUT /api/v1/alarme`, was **gerade** gilt, am besten
regelmäßig. Vink vergleicht mit dem letzten Stand desselben Schlüssels und
meldet nur Neues und Entwarnungen. Es braucht also kein Gedächtnis im Skript:

```sh
#!/bin/sh
# Meldet, wenn die letzte Sicherung älter als zwei Tage ist. Per Cron, stündlich.
letzte=$(stat -c %Y /backup/letzte.tar.gz 2>/dev/null || echo 0)
tage=$(( ($(date +%s) - letzte) / 86400 ))
wann="zuletzt vor $tage Tagen"
[ "$letzte" = 0 ] && wann="keine gefunden"
if [ "$tage" -ge 2 ]; then
  stand='[{"labels": {"alertname": "SicherungAlt", "severity": "warning", "host": "nas"},
           "annotations": {"summary": "Sicherung ist alt", "description": "nas: '$wann'"}}]'
else
  stand='[]'
fi
curl -fsS -X PUT https://vink.example.org/api/v1/alarme \
  -H "Authorization: Bearer $(cat /etc/vink-schluessel)" -H 'Content-Type: application/json' \
  -d "{\"alarme\": $stand}"
```

Jede App bekommt ihren eigenen Schlüssel, denn der Stand gilt je Schlüssel.
Labels sind die Identität eines Alarms: Was sich laufend ändert (das Alter,
ein Messwert), gehört in `description`, nicht in ein Label. Einzelheiten in
[docs/api.md](api.md).

Meldet sich eine App gar nicht mehr, bleiben ihre Alarme stehen. Auf der
Seite des Alarms gibt es dafür „Als behoben eintragen“; wird ihr Schlüssel
widerrufen, enden sie von selbst.

## Home Assistant

Am einfachsten mit der Integration „Vink“: Sie meldet Alarme aus Home
Assistant (ausgewählte Sensoren, schwache Batterien, Geräte ohne Verbindung,
Reparaturen und alles, was eine Automation melden will), zeigt dort, was
aktiv ist, und kann stummschalten. Einrichten in fünf Minuten:
[Vink verbinden](verbindungen.md#home-assistant).

Ohne die Integration geht es mit Bordmitteln:

**Alarme aus Home Assistant an Vink** über einen `rest_command` mit einem
Schlüssel für „App oder Skript“:

```yaml
rest_command:
  vink_stand:
    url: https://vink.example.org/api/v1/alarme
    method: put
    headers:
      Authorization: !secret vink_schluessel   # "Bearer vink_…"
    content_type: application/json
    payload: "{{ {'alarme': alarme} | to_json }}"
```

**Aktive Alarme in Home Assistant** als Sensor, mit einem Schlüssel
„Nur lesen“:

```yaml
rest:
  - resource: https://vink.example.org/api/v1/alarme
    headers:
      Authorization: !secret vink_lesen        # "Bearer vink_…"
    scan_interval: 60
    sensor:
      - name: Vink Alarme
        value_template: "{{ value_json.zahlen.laut }}"
        json_attributes: [zahlen, alarme]
```

## Ersatzweg

Unter **Einstellungen › Quellen › Ersatzweg** steht, wohin ein Alarm geht,
wenn ihn kein Gerät bekommen kann: weil noch keines angemeldet ist oder weil
der Push-Dienst bei allen scheitert. Vink schickt ihn unverändert an diese
Adresse, im Format von Alertmanager. Wer nur Nachtruhe hat, gilt als
erreichbar.

Die Integration für Home Assistant richtet ihn mit der [Freigabe für den
Ersatzweg](verbindungen.md#home-assistant) selbst ein. Ohne Freigabe für
Details sendet Vink ihr nur Status und Schwere der Alarme. Von Hand
nimmt ihn dort eine Automation mit Webhook-Auslöser an:

```yaml
automation:
  - alias: Alarm ohne Vink melden
    triggers:
      - trigger: webhook
        webhook_id: eine-lange-zufaellige-kennung
        allowed_methods: [POST]
        local_only: true
    actions:
      - action: notify.mobile_app_mein_handy
        data:
          title: "{{ trigger.json.commonAnnotations.summary | default('Alarm') }}"
          message: "{{ trigger.json.alerts | map(attribute='annotations.description') | select | join('\n') }}"
```

Die Adresse dazu ist `http://homeassistant:8123/api/webhook/` und die
Kennung. Beim Verbinden schickt Vink eine Probe dorthin.

Fällt Vink selbst aus, hilft der Ersatzweg nicht. Dafür gehört ein zweiter
Empfänger in Alertmanager, siehe
[Vink selbst überwachen](betrieb.md#vink-selbst-überwachen).
