# Vink verbinden: Pleje, Home Assistant und Styr

Vink weiß, **was gerade nicht stimmt**. Pleje weiß, **was dann zu tun ist**,
Styr, **was dafür da ist**, und Home Assistant **kennt die Geräte und kann
reagieren**. Verbinden ist freiwillig, Vink funktioniert auch allein.

| Verbindung | Was sie bringt | Wo eingerichtet |
|---|---|---|
| Pleje | Am Alarm steht, welche Batterie ein Gerät braucht und ob sie da ist. Wechsel und erledigte Pflege trägst du gleich dort ein. Umgekehrt meldet Pleje Überfälliges als Alarm | in Vink oder in Pleje, einmal genügt |
| Home Assistant | Alarme schalten Licht oder lösen Automationen aus, Wartung wird ein Schalter, und Home Assistant meldet eigene Alarme | in Home Assistant, mit der Integration „Vink“ |
| Styr | Vorrat und Einkaufsliste am Alarm | nichts einzurichten, kommt über Pleje |

Wo Alarme aus Alertmanager, vmalert, Prometheus oder Grafana herkommen, steht
unter „Quellen“, nicht hier.

## Vom Alarm bis zum Vorrat

So greifen alle vier ineinander:

1. Home Assistant meldet, dass ein Bewegungsmelder nur noch 4 % hat.
2. Vink schickt die Mitteilung, und die sagt gleich, worum es geht:
   „Bewegungsmelder Flur 4 % · AAA × 2, keine im Vorrat“.
3. Ein Tipp auf **Auf die Einkaufsliste**, und in Styr stehen zwei AAA.
4. Nach dem Einbau ein Tipp auf **Batterie gewechselt**: Pleje hält den Tag
   fest, Home Assistant ebenso (mit Battery Notes), und Styr nimmt zwei
   Zellen aus dem Vorrat.
5. Der Alarm schweigt, bis das Gerät seinen neuen Stand meldet, höchstens
   einen Tag. Ist er danach noch aktiv, lag es nicht an der Batterie.

Vertippt? **Rückgängig** nimmt den Wechsel überall zurück.

## Pleje

Laufen Vink ab 0.6.5 und [Pleje ab 0.5.4](https://github.com/bryggers/pleje-homeassistant)
auf demselben Home Assistant, öffne in Vink **Profilbild › Apps**.
Tippe unter **Gefunden** bei Pleje auf **Verbinden**. Öffne Pleje in der
Seitenleiste. Zeigen beide Apps dieselbe Zahl, tippe in Pleje auf **Erlauben**.
Die Apps tauschen ihre Schlüssel selbst aus. Der Pleje-Port kann geschlossen bleiben.
Wenn Pleje erst später startet, öffne **Apps** erneut. Vink sucht dann sofort wieder.
Fragt Vink nach einem Schlüssel, aktualisiere beide Apps oder lege wie unten
beschrieben einen Schlüssel in Pleje an. Lass dann die interne Adresse stehen.

In Docker genügt auf einem Rechner ein gemeinsamer Hostname
oder eine IP mit den Standardports (Styr 3000, Pleje 3100, Vink 3300, Kvit 3400).
Auch getrennte Namen wie `vink.example.net` und `pleje.example.net` gehen.
Beide Adressen müssen aus den Containern erreichbar sein. Dann findet Vink Pleje selbst:

1. In Vink **Profilbild › Apps** öffnen. Beim ersten Start kommst du über
   **Pleje oder Home Assistant** direkt dorthin. Tippe unter **Gefunden** bei
   Pleje auf **Verbinden**. Vink zeigt eine Zahl.
2. Pleje fragt nach, auch mit einer Mitteilung, wenn du sie dort eingeschaltet
   hast. Steht dort dieselbe Zahl, **Erlauben** antippen.

Aus Pleje geht es genauso. Die Adresse steht dabei: Unter einer geteilten Domain,
etwa `vink.duckdns.org`, kann `pleje.duckdns.org` jemand anderem gehören. Verbinde
und erlaube nur, was du kennst.

Fehlt **Gefunden**, prüfe die Ports und die Namen. Aus einem Container
verweist `localhost` auf ihn selbst. Verwende eine Adresse, die beide Apps
erreichen können. Auf einem Rechner hilft ein gemeinsames Docker-Netz,
[ohne](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#eine-app-läuft-schon)
oder [im alten Aufbau mit `vink-ts`](../docker/beispiele/tailscale/ALTE-FASSUNG.md#mit-den-anderen-apps-verbinden).
Auch `vink-mueller.duckdns.org` genügt
nicht, weil sich `pleje-mueller` jeder holen könnte. Dann geht es mit einem Schlüssel:

1. In Pleje auf dein Profilbild, dann **Schlüssel**. Einen Schlüssel „Vink“
   anlegen, der **alles** darf, und kopieren. Er beginnt mit `pleje_` und ist
   nur dieses eine Mal zu sehen.
2. In Vink **Profilbild › Apps › Pleje** (oder **Andere Adresse …**): Adresse
   und Schlüssel einsetzen, **Verbinden**.

Vink meldet sich dabei auch bei Pleje an, dort musst du nichts eintragen.
Andersherum geht es genauso: in Pleje unter Verbindungen „Vink“ eintragen.

**Überfälliges als Alarm.** Ist der Schalter an, meldet Pleje wichtige
Aufgaben, die überfällig sind, und leere Batterien, für die keine Zellen da
sind. Schalte ihn aus, wenn diese Alarme schon auf anderem Weg kommen, etwa
aus eigenen Regeln über Alertmanager, sonst kommt alles doppelt. Später
ändern lässt er sich in Pleje, unter Verbindungen › Vink.

Mit **Als erledigt eintragen** am Alarm landet die Aufgabe im Verlauf von
Pleje. Unter **Erledigt** steht das Datum des letzten Eintrags im Verlauf.
Das Startdatum aus „Zuletzt gemacht“ legt den ersten Termin fest.

**Welcher Alarm zu welcher Batterie gehört**, erkennt Vink an der
Gerätekennung aus Home Assistant, egal in welchem Label sie steht, oder am
Namen in einem der Labels `device`, `device_name`, `friendly_name`, `geraet`
oder `geraetename`. Pleje kennt die Batterien aus Home Assistant. Welche Zelle
hineingehört, weiß es mit der Integration **Battery Notes**.

Antwortet Pleje nicht, fehlt nur der Abschnitt am Alarm. Eine Mitteilung
wartet darauf höchstens anderthalb Sekunden.

## Pleje als Home-Assistant-App, Vink in Docker

Läuft Vink separat in Docker, kann Pleje als App in Home Assistant laufen.
Der Zugriff über die Seitenleiste (Ingress) reicht dann nur für Menschen.
Die Server brauchen einen direkten Weg in beiden Richtungen.

1. In Home Assistant unter **Einstellungen › Apps › Pleje › Konfiguration › Netzwerk**
   den internen Port `3000/tcp` zum Beispiel auf `3100` legen. Bei
   **Öffentliche Adresse (ORIGIN, optional)** die direkte Adresse von Pleje
   eintragen, speichern und Pleje neu starten. Die Felder erscheinen erst mit den
   Schaltern **Deaktivierte Ports einblenden** und
   **Nicht verwendete optionale Konfigurationsoptionen einblenden**.
   Den Port nur im vertrauenswürdigen Heimnetz oder für einen HTTPS-Proxy freigeben.
2. In Vink unter **Profilbild › Apps › Pleje** die LAN-Adresse des
   Home-Assistant-Rechners mit diesem Port eintragen, etwa
   `http://192.168.1.20:3100`. Den Schlüssel wie oben in Pleje anlegen.
   Die Adresse der Seitenleiste und der interne Supervisor-Name funktionieren
   von einem anderen Docker-Rechner aus nicht.
3. Pleje muss Vink erreichen. Bei einem zweiten Rechner zum Beispiel
   `ORIGIN=http://192.168.1.21:3300` setzen. Bei einer abweichenden Browseradresse
   stattdessen `EIGENE_ADRESSE=http://192.168.1.21:3300` ergänzen und
   `docker compose up -d` erneut ausführen. `VINK_PORT` darf dafür nicht nur an
   `127.0.0.1` gebunden sein. Hast du Vink nach der gemeinsamen Anleitung
   eingerichtet, [gib den Port zusätzlich im Heimnetz frei](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#docker-dienste-im-heimnetz-freigeben).
4. In Vink **Verbinden** wählen und in beiden Apps prüfen, ob der Partner
   als verbunden erscheint. Bei „einseitig“ oder „nur in eine Richtung“ den
   Hinweis in Vink beachten und die Verbindung wie unten beschrieben reparieren. Einen bestehenden
   Verbund braucht Home Assistant nicht noch einmal zu vermitteln.

## Home Assistant

Öffne in Vink **Einstellungen › Apps › Home Assistant › Integration einrichten**
oder gehe direkt zu [Vink im Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=bryggers&repository=vink-homeassistant&category=integration).

1. Installiere die Integration. Falls die Einrichtung nicht von selbst startet,
   öffne **Einstellungen › Geräte & Dienste › Integration hinzufügen › Vink**.
2. Gib die Adresse ein, unter der Home Assistant Vink erreicht. Lass den
   Schlüssel leer und öffne den Link neben der Zahl.
3. Vergleiche die Zahlen. Stimmen sie überein, wähle in Vink die Freigaben,
   tippe auf **Erlauben** und bestätige in Home Assistant. Die Zahl gilt fünf Minuten.
4. Wähle in Home Assistant, welche Alarme es melden soll.

Home Assistant sieht immer die Alarmzahlen, die Schwere und den Status von Vink.
Anfangs darf es außerdem eigene Alarme melden und beheben. Soll es zum Beispiel
bei jedem kritischen Alarm ein Licht einschalten, reicht dafür die Schwere. Soll eine Automation
auf den Namen des Alarms reagieren, gib auch die Details frei. Die Liste am
Sensor „Aktive Alarme“ bleibt aus dem Verlauf von Home Assistant heraus.
Für Namen und Texte im Ereignis „Mitteilung“ schalte in Home Assistant unter
**Konfigurieren › Einstellungen** zusätzlich **Persönliche Details in Ereignissen und Verlauf speichern** ein.
Den Zugriff auf behobene Alarme in Vink kannst du getrennt freigeben.

Stummschalten, Wartung, Ersatzweg und das Verbinden mit Pleje haben eigene
Schalter. Kritisches bleibt bei Stummschaltungen und Wartungen laut, solange du
es nicht ausdrücklich einschließt. Mit der Freigabe allein beginnt keine Wartung.

Ist bereits eine andere Home-Assistant-Installation als Ersatzweg eingetragen,
bleibt sie beim Koppeln erhalten. Einen Wechsel musst du ausdrücklich bestätigen.
Entfernst du danach den alten Eintrag, bleibt der neue Ersatzweg eingerichtet.

Unter **Einstellungen › Schlüssel › Freigaben ändern** passt du die Auswahl für
jeden Zugang einzeln an. Sie gilt sofort. Mit **Widerrufen** beendest du den
Zugriff. Unter **Neuer Schlüssel › Home Assistant** kannst du die Freigaben
auch für einen Schlüssel wählen, den du von Hand einträgst.

Vorhandene Schlüssel mit vollem Zugriff behalten ihre Rechte. Wähle für den
gewünschten Schlüssel **Zugriff einschränken** und sichere die Auswahl. Danach
brauchen Programme, die Webhooks an Vink schicken oder Metriken abrufen,
einen eigenen Schlüssel. Falls Vink den bisherigen Ersatzweg von Home Assistant
noch keinem Schlüssel zuordnen kann, weist es vor dem Sichern darauf hin.
Stelle dann zuerst den Schlüssel um, der den Ersatzweg bekommen soll, und
schalte **Ersatzweg einrichten und trennen** ein. Lässt du den Schalter aus,
trennt Vink den bisherigen Ersatzweg.

**Home Assistant meldet selbst.** Ohne Prometheus entstehen Alarme am
einfachsten hier: ausgewählte Sensoren (Rauch, Wasser, Tür), schwache
Batterien, Geräte ohne Verbindung, offene Reparaturen. Jede Quelle ist ein
eigener Schalter in den Optionen der Integration, alle sind anfangs aus.

**Ersatzweg.** Auf Wunsch meldet Home Assistant einen Alarm, solange in Vink
kein Gerät angemeldet ist oder keines erreicht wird. Ohne Freigabe für Details
bekommt es nur Status und Schwere. Bei einer Gruppe zählt die höchste
Schwere der noch offenen Alarme. Vink übergibt der Integration auch
Meldungen von Grafana im Format von Alertmanager (Version 4).
Entziehst du die Freigabe für den Ersatzweg oder widerrufst du seinen
Schlüssel, entfernt Vink diesen Ersatzweg.

## Styr

Styr hat keine eigene Verbindung zu Vink, und das ist Absicht: Styr ist die
App der ganzen Familie, Alarme gehen nur an die, die sich um die Technik
kümmern. Was Styr beiträgt, kommt über Pleje: der Vorrat an Batterien und die
Einkaufsliste. Verbinde dafür in Pleje unter Verbindungen Styr. In Vink steht
dann unter Apps „Styr – über Pleje“.

## Wenn es nicht klappt

| Vink sagt | Was hilft |
|---|---|
| Unter dieser Adresse antwortet niemand | Adresse prüfen. Der **Server** von Vink muss sie erreichen, nicht nur dein Handy |
| Unter dieser Adresse antwortet kein Pleje | Die Adresse gehört zu etwas anderem |
| Die Adresse leitet weiter | Die Adresse nehmen, die nach dem Öffnen oben im Browser steht; oft fehlt nur `https://` |
| Pleje kennt diesen Schlüssel nicht | Neu kopieren, oder er wurde gelöscht: neuen anlegen |
| Einseitig oder nur in eine Richtung, der Schlüssel darf nur lesen | In Pleje einen neuen Schlüssel für „alles“ anlegen. In Vink unter **Profilbild › Apps › Pleje** die Adresse stehen lassen, den neuen Schlüssel einsetzen und auf **Verbinden** tippen. |
| Einseitig oder nur in eine Richtung, der Rückweg fehlt | Aus dem Netz von Pleje muss Vink erreichbar sein. `VINK_PORT` darf dafür nicht nur an `127.0.0.1` gebunden sein. Bei getrennter Browser- und Serveradresse `EIGENE_ADRESSE` in Vink setzen, danach `docker compose up -d` ausführen. In Vink unter **Profilbild › Apps › Pleje** mit unveränderter Adresse und leerem Schlüsselfeld **Verbinden** wählen. |
| Pleje weiß dazu gerade nichts | Pleje oder Home Assistant antworten gerade nicht, oder die Aufgabe ist schon erledigt |

## Ändern und trennen

- **Neuer Schlüssel, gleiche Adresse:** nur das Schlüsselfeld ausfüllen.
- **Neue Adresse:** auch den Schlüssel neu eingeben. Vink schickt den alten
  nie an eine andere Adresse.
- **Pleje trennen:** im selben Blatt ganz unten. Beide Seiten vergessen
  einander, und was Pleje gemeldet hat, verschwindet still.
- **Home Assistant trennen:** die Integration dort löschen, danach den
  Schlüssel in Vink widerrufen.

Wie das unter der Haube läuft, steht in [api.md](api.md), „Verbund“.
