<p align="center">
  <img src="docs/bilder/symbol-rund.svg" width="88" alt="Vink-Symbol">
</p>

<h1 align="center">Vink</h1>

<p align="center"><b>Alarme, die ankommen.</b><br>
Mitteilungen aus Alertmanager, Grafana und eigenen Apps, mit Verlauf,<br>
Stummschalten und Wartung, selbst gehostet, als App auf iPhone, iPad und Mac.</p>

<p align="center">
  <a href="docs/installation.md">Installation</a> ·
  <a href="docs/quellen.md">Quellen anschließen</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="docs/architektur.md">Architektur</a>
</p>

<table align="center">
  <tr>
    <td align="center" width="20%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/aktiv-dunkel.png">
        <img src="docs/bilder/aktiv-hell.png" width="150" alt="Aktiv: drei Alarme nach Schwere, darunter stummgeschaltete">
      </picture><br><b>Aktiv</b>
    </td>
    <td align="center" width="20%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/alarm-dunkel.png">
        <img src="docs/bilder/alarm-hell.png" width="150" alt="Ein Alarm mit Verlaufskurve und Schwelle">
      </picture><br><b>Alarm</b>
    </td>
    <td align="center" width="20%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/verlauf-dunkel.png">
        <img src="docs/bilder/verlauf-hell.png" width="150" alt="Verlauf nach Tagen mit Suche und Filter">
      </picture><br><b>Verlauf</b>
    </td>
    <td align="center" width="20%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/stumm-dunkel.png">
        <img src="docs/bilder/stumm-hell.png" width="150" alt="Stummschaltungen und eine geplante Wartung">
      </picture><br><b>Stumm</b>
    </td>
    <td align="center" width="20%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/regeln-dunkel.png">
        <img src="docs/bilder/regeln-hell.png" width="150" alt="Alarmregeln nach Bereichen, eine bahnt sich an">
      </picture><br><b>Regeln</b>
    </td>
  </tr>
</table>

*Et vink* ist dänisch: ein Wink, ein Zeichen, ein Hinweis.

## Was Vink kann

- **Mitteilungen aufs Handy**, auch wenn die App zu ist, über Web Push und ohne App Store. Je Gerät einstellbar: alles oder nur Kritisches, mit oder ohne Entwarnung, mit Nachtruhe und einer Zusammenfassung am Morgen.
- **Aktiv:** was gerade feuert, das Schlimmste zuerst, live. Feuert nichts, steht da, seit wann Ruhe ist.
- **Alarm:** was los ist, seit wann, wie oft in den letzten 30 Tagen, und der Messwert der Regel als Kurve mit ihrer Schwelle.
- **Stummschalten:** einen Alarm, alle seiner Art oder eine ganze Regel, für eine Stunde bis eine Woche, mit einem Wisch und mit Rückgängig.
- **Wartung:** sofort oder für einen Termin, für alles oder nur für das Netzwerk. Kritisches meldet sich weiter, wenn du es nicht ausdrücklich mit abschaltest.
- **Regeln:** alle Alarmregeln in Worten, auch die, die sich gerade anbahnen. „Schwelle ausprobieren“ rechnet nach, wie oft eine Regel mit einem anderen Wert gefeuert hätte.
- **Verlauf:** jeder Alarm und jede Mitteilung ein Jahr lang, mit Suche, und auf welchem Weg sie zugestellt wurde.
- **Zusammen mit anderen:** Mit [Pleje](https://github.com/bryggers/pleje) steht am Alarm gleich, welche Batterie ein Gerät braucht und ob sie da ist, und Erledigtes trägst du dort ein. In [Home Assistant](https://github.com/bryggers/vink-homeassistant) schalten Alarme Licht, und Home Assistant meldet eigene. [So geht’s](docs/verbindungen.md).
- **Ersatzweg:** Ist kein Gerät erreichbar, gibt Vink den Alarm an einen Webhook weiter, etwa an Home Assistant.
- **Mehrere Personen:** eigene Konten mit Passwort oder Anmeldung über [OpenID Connect](docs/anmeldung.md), weitere Personen per Einladungslink.

Vink prüft selbst nichts. Die Regeln bleiben, wo sie sind, in Prometheus,
vmalert, Grafana oder deinen eigenen Programmen. Vink nimmt entgegen, was
sie melden, bringt es aufs Handy und zeigt es an.

Gedacht ist es für einen Haushalt oder ein kleines Team: Wer ein Konto hat,
sieht alle Alarme und darf alles. Die Oberfläche ist deutsch.

## Installieren

Es braucht einen Rechner mit Docker, mehr nicht.

```sh
git clone https://github.com/bryggers/vink.git
cd vink/docker
echo 'ORIGIN=http://192.168.1.20:3000' > .env   # Adresse dieses Rechners
docker compose up -d --build
```

Danach diese Adresse öffnen und das erste Konto anlegen. Passwort der
Datenbank und Schlüssel für Mitteilungen entstehen beim ersten Start von
selbst.

**Noch gar keine Überwachung?** Das Beispiel
[docker/beispiele/komplett](docker/beispiele/komplett/LIESMICH.md) startet
Messwerte, Regeln, Alertmanager und Vink in einem Zug.

Für Mitteilungen und die App auf dem Home-Bildschirm braucht Vink HTTPS.
Wie das mit einem Proxy oder mit Tailscale geht, steht in der
[Anleitung](docs/installation.md#https).

## Alarme anschließen

In der App unter **Einstellungen › Schlüssel** einen Schlüssel anlegen. Den
fertigen Eintrag mit Adresse und Schlüssel zeigt Vink gleich dazu, für
Alertmanager zum Beispiel diesen:

```yaml
receivers:
  - name: vink
    webhook_configs:
      - url: https://vink.example.org/eingang
        send_resolved: true
        http_config:
          authorization:
            credentials: vink_…
```

Eine eigene App oder ein Skript meldet einfach, was gerade gilt. Was neu und
was vorbei ist, merkt Vink selbst:

```sh
curl -X PUT https://vink.example.org/api/v1/alarme \
  -H 'Authorization: Bearer vink_…' -H 'Content-Type: application/json' \
  -d '{"alarme": [{"labels": {"alertname": "SicherungAlt", "severity": "warning"},
                   "annotations": {"summary": "Sicherung ist alt", "description": "nas: seit 3 Tagen"}}]}'
```

Unter **Einstellungen › Quellen** lassen sich außerdem Alertmanager (für
Abgleich und Stummschalten), vmalert oder Prometheus (für die Regeln) und die
Messwerte (für die Kurven) verbinden. Alles davon ist freiwillig, und die
Oberfläche zeigt nur, was verbunden ist. Mehr in
[docs/quellen.md](docs/quellen.md), auch zu Grafana. Ohne Prometheus kommen
Alarme am einfachsten aus [Home Assistant](docs/verbindungen.md#home-assistant).

## Betrieb

| Thema | Doku |
|---|---|
| Installation, HTTPS, iPhone einrichten | [docs/installation.md](docs/installation.md) |
| Alertmanager, Grafana, Prometheus, eigene Apps | [docs/quellen.md](docs/quellen.md) |
| Pleje, Home Assistant und Styr verbinden | [docs/verbindungen.md](docs/verbindungen.md) |
| Konten, Einladungen, Anmeldung mit Authentik, Keycloak oder Pocket ID | [docs/anmeldung.md](docs/anmeldung.md) |
| Alle Einstellungen | [docs/konfiguration.md](docs/konfiguration.md) |
| Sicherung, Aktualisieren, Vink selbst überwachen | [docs/betrieb.md](docs/betrieb.md) |
| Schnittstelle für Programme | [docs/api.md](docs/api.md) |

## Entwickeln

Vink ist eine SvelteKit-App mit PostgreSQL und Drizzle. Zum Entwickeln
braucht es weder einen Postgres-Server noch einen Alertmanager noch ein
Konto: PGlite ersetzt die Datenbank, eine erfundene Probewelt spielt
Alertmanager, vmalert und Messwerte, und eine Schein-Anmeldung meldet als
„anna“ an.

```sh
cd app
npm ci
cp .env.lokal.example .env
npm run dev:db          # läuft weiter, zweites Terminal für den Rest
npm run db:migrate
npm run dev             # http://127.0.0.1:5178, drittes Terminal
npm run probewelt       # schickt Alarme und läuft weiter
```

Vor einem Pull Request müssen `npm run check`, `npm test` und
`npm run build` durchlaufen. Bezeichner, Kommentare und Oberfläche sind
deutsch.

| Ordner | Inhalt |
|---|---|
| [app/](app/) | Die App: SvelteKit, Datenbankschema, Migrationen, Tests, Dockerfile |
| [docker/](docker/) | Compose-Datei, Beispiele mit Tailscale und mit kompletter Überwachung, Sicherung |
| [docs/](docs/) | Anleitungen, Architektur, API, Gestaltung |

## Verwandt

- [Vink für Home Assistant](https://github.com/bryggers/vink-homeassistant): die Integration dazu.
- [Pleje](https://github.com/bryggers/pleje): was im Haus dran ist, Wartung, Batterien und Material.
- [Styr](https://github.com/sty-re/styr): Einkaufsliste, Vorrat, Essensplan und Rezepte. Gestaltung, Konten und Einladungen von Vink stammen von dort.

## Lizenz

AGPL-3.0-or-later, siehe [LICENSE](LICENSE). Die Lizenzen der Abhängigkeiten
und Symbole stehen in [docs/lizenzen.md](docs/lizenzen.md).
