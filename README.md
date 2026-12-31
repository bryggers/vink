<p align="center">
  <img src="docs/bilder/symbol-rund.svg" width="88" alt="Vink-Symbol">
</p>

<h1 align="center">Vink</h1>

*Vink* ist Dänisch und heißt Wink oder Hinweis. Die App schickt Alarme aufs Handy und zeigt, was gerade nicht stimmt.
Selbst prüft sie nichts. Das machen Prometheus, Grafana, Home Assistant oder ein eigenes Skript.

Bei uns läuft sie seit Dezember 2026. Ein fertiges Produkt ist sie nicht, und die Oberfläche gibt es nur auf Deutsch.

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

## Eine Platte läuft voll

1. Prometheus merkt, dass auf dem NAS über 85 % belegt sind, und Alertmanager gibt es an Vink weiter.
2. Das Handy meldet sich. Ein Tipp auf die Mitteilung zeigt, wie sich die Platte in den letzten 24 Stunden gefüllt hat und wo die Schwelle liegt.
3. Passt es gerade nicht, wischt man den Alarm in der Liste nach links. Dann ist eine Stunde Ruhe.
4. Nach dem Aufräumen kommt die Entwarnung.

## Und sonst

- Mit Nachtruhe weckt nur, was kritisch ist. Morgens steht in einer Mitteilung, wie viel sonst noch war.
- Wird am Donnerstag der Strom abgestellt, plant man dafür eine Wartung. Dann meldet sich nur Kritisches, sofern Vink selbst noch Strom hat.
- Meldet sich eine Regel ständig, probiert man eine andere Schwelle aus. Vink rechnet nach, wie oft sie sich damit in der letzten Woche gemeldet hätte.
- Mit [Pleje](https://github.com/bryggers/pleje) steht bei einer leeren Batterie gleich dabei, welche Zelle hineingehört und ob noch eine da ist.
- Dass es selbst ausgefallen ist, kann Vink schlecht melden. Dafür gibt es [fertige Regeln](docs/betrieb.md#vink-selbst-überwachen), die man an Vink vorbei schickt, etwa per E-Mail.

## Was man braucht

| Vorhanden | Dann geht |
|---|---|
| nur Docker | Alarme aus eigenen Skripten, mit Verlauf, Stummschalten und Wartung |
| Alertmanager oder Grafana | alles, was dort schon Alarm schlägt |
| Prometheus, oder vmalert mit VictoriaMetrics | dazu die Regeln, die Kurven und was sich gerade anbahnt |
| [Pleje](https://github.com/bryggers/pleje) | wichtige überfällige Aufgaben, die du direkt am Alarm abhaken kannst |
| [Home Assistant](https://github.com/bryggers/vink-homeassistant) | Alarme aus dem Haus, etwa Rauch, Wasser oder schwache Batterien |

Wer eine eigene Serverüberwachung aufbauen will, fängt mit [diesem Beispiel](docker/beispiele/komplett/LIESMICH.md) an. Es startet Messwerte, Regeln, Alertmanager und Vink zusammen.

Wie die Apps zusammenarbeiten, steht bei [Bryggers](https://github.com/bryggers).

## Installieren

### Mit Home Assistant OS

[![Vink in Home Assistant öffnen](https://my.home-assistant.io/badges/supervisor_addon.svg)](https://my.home-assistant.io/redirect/supervisor_addon/?addon=fd31855b_vink&repository_url=https%3A%2F%2Fgithub.com%2Fbryggers%2Fvink-homeassistant)

Füge die Quelle hinzu und tippe auf **Installieren**. Lege vor dem Start unter **Konfiguration** einen Benutzernamen und ein Passwort mit mindestens zehn Zeichen fest. Speichere und starte Vink. Öffne die Benutzeroberfläche und melde dich an. Leere danach das Passwortfeld in der Konfiguration und speichere erneut.

Für Alarme von Home Assistant brauchst du zusätzlich die Integration **Vink**.
[Anleitung für App und Integration](https://github.com/bryggers/vink-homeassistant/blob/main/vink/DOCS.md)

### Mit Docker Compose

Du brauchst Docker ab 24 mit Compose ab 2.20 auf amd64 oder arm64.
Ersetze vor dem Kopieren `192.168.1.20` durch die Adresse des Rechners, auf dem Docker läuft.

```sh
mkdir -p vink/sicherungen && cd vink
curl -LO https://raw.githubusercontent.com/bryggers/vink/main/docker/docker-compose.yml
echo 'ORIGIN=http://192.168.1.20:3300' >> .env   # Adresse dieses Rechners
chmod 600 .env
docker compose up -d --wait
```

Öffne die Adresse hinter `ORIGIN=` und lege das erste Konto an.

- Mit Pleje oder Home Assistant wähle unter **Aktiv** den Eintrag **Pleje oder Home Assistant**. [So probierst du deinen ersten Alarm mit Pleje aus](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#der-erste-alarm-ohne-alertmanager).
- Für Alertmanager, Grafana oder ein Skript gibt es unter **Einstellungen › Schlüssel** einen fertigen Eintrag zum Kopieren.

Mitteilungen brauchen [HTTPS](docs/installation.md#https). Auf dem iPhone muss Vink dafür auf dem Home-Bildschirm liegen, das will Apple so.

Wer ein Konto hat, sieht alles und darf alles. Für einen Haushalt oder ein kleines Team passt das, ins offene Internet gehört Vink nicht.

## Anleitungen

- [Installation, HTTPS und iPhone](docs/installation.md)
- [Alertmanager, Grafana, Prometheus und eigene Skripte](docs/quellen.md)
- [Pleje, Home Assistant und Styr](docs/verbindungen.md)
- [Konten, Einladungen und OpenID Connect](docs/anmeldung.md)
- [Alle Einstellungen](docs/konfiguration.md)
- [Sicherung, Updates und Überwachung](docs/betrieb.md)
- [Schnittstelle](docs/api.md) und [Aufbau](docs/architektur.md)

## Entwickeln

Gebaut mit SvelteKit und PostgreSQL. Zum Entwickeln werden Datenbank und Alertmanager nachgespielt. Wie das geht, steht in [CLAUDE.md](CLAUDE.md#entwickeln).

## Lizenz

[AGPL-3.0-or-later](LICENSE), dazu die [Lizenzen der Abhängigkeiten](docs/lizenzen.md).
