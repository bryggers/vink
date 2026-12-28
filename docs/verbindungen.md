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

Ein Beispiel für Vink und Pleje. Auf einem Rechner genügt ein gemeinsamer Hostname
oder eine IP mit den Standardports (Styr 3000, Pleje 3100, Vink 3300, Kvit 3400).
Auch getrennte Namen wie `vink.example.net` und `pleje.example.net` gehen.
Beide Adressen müssen aus den Containern erreichbar sein. Prüfe vor dem Verbinden
die angezeigte Adresse und vergleiche die Zahl auf beiden Seiten. Dann findet Vink Pleje selbst:

1. In Vink **Profilbild › Apps**. Unter **Gefunden** bei Pleje auf
   **Verbinden**, Vink zeigt eine Zahl.
2. Pleje fragt nach, auch mit einer Mitteilung, wenn du sie dort eingeschaltet
   hast. Steht dort dieselbe Zahl, **Erlauben** antippen.

Aus Pleje geht es genauso. Die Adresse steht dabei: Unter einer geteilten Domain,
etwa `vink.duckdns.org`, kann `pleje.duckdns.org` jemand anderem gehören. Verbinde
und erlaube nur, was du kennst.

Fehlt **Gefunden**, läuft Vink unter einer IP-Adresse, die Namen passen nicht
zusammen, oder der Server erreicht Pleje nicht. Auch `vink-mueller.duckdns.org` genügt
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

**Welcher Alarm zu welcher Batterie gehört**, erkennt Vink an der
Gerätekennung aus Home Assistant, egal in welchem Label sie steht, oder am
Namen in einem der Labels `device`, `device_name`, `friendly_name`, `geraet`
oder `geraetename`. Pleje kennt die Batterien aus Home Assistant, dafür
braucht es dort die Integration **Battery Notes**.

Antwortet Pleje nicht, fehlt nur der Abschnitt am Alarm. Eine Mitteilung
wartet darauf höchstens anderthalb Sekunden.

## Home Assistant

Du brauchst die Integration „Vink“ (Repo
[vink-homeassistant](https://github.com/bryggers/vink-homeassistant),
über den Marketplace oder von Hand nach `custom_components/vink`).

1. In Vink **Profilbild › Schlüssel › Neuer Schlüssel**, als Zweck
   **Home Assistant**. Kopieren.
2. In Home Assistant **Einstellungen › Geräte & Dienste › Integration
   hinzufügen › Vink**. Adresse und Schlüssel einsetzen.
3. Wählen, was Home Assistant tun soll. Alles lässt sich später ändern.

Danach gibt es in Home Assistant:

- **Sensoren** für aktive und kritische Alarme, dazu „Alarm“ und „Kritischer
  Alarm“ zum Auslösen von Automationen,
- das Ereignis **Mitteilung**, mit genau dem, was Vink gerade aufs Handy
  geschickt hat,
- den Schalter **Wartung**: alles stumm, außer Kritischem,
- Aktionen zum Melden, Beheben und Stummschalten.

**Home Assistant meldet selbst.** Ohne Prometheus entstehen Alarme am
einfachsten hier: ausgewählte Sensoren (Rauch, Wasser, Tür), schwache
Batterien, Geräte ohne Verbindung, offene Reparaturen. Jede Quelle ist ein
eigener Schalter in den Optionen der Integration, alle sind anfangs aus.

**Ersatzweg.** Auf Wunsch meldet Home Assistant einen Alarm, solange in Vink
kein Gerät angemeldet ist oder keines erreicht wird.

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
| Verbunden, nur in eine Richtung | Pleje erreicht Vink nicht, oder der Schlüssel darf nur lesen. Der Grund steht dabei. Unterscheidet sich die Adresse im Browser von der zwischen den Servern, hilft `EIGENE_ADRESSE` in der Umgebung von Vink |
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
