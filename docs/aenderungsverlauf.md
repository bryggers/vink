# Änderungsverlauf

Neue Einträge oben. Vor einem Update lesen, was unter „Beim Update“ steht.

## Noch nicht veröffentlicht

- Wer mit der Tastatur auf einen Wischknopf springt, sieht ihn auch dann, wenn die Seite dafür rollen muss. Nach Escape gilt schon der erste Tipp auf die Rückfrage.
- Am Alarm, an der Regel und unter „Stumm“ kannst du eine Stummschaltung sofort aufheben. „Rückgängig“ holt sie bis zum bisherigen Ende zurück. Das gilt auch für abgesagte Wartungen.
- Im Kontextmenü siehst du beim Umschalten zwischen „Nur diesen“ und „Alle dieser Art“ den Tastaturfokus. Beim Drücken verschwinden die Trennlinien am Eintrag.
- In „Verlauf“ und „Regeln“ ist die Suche besser lesbar. Ein Ring zeigt, wenn du sie mit der Tastatur auswählst.
- Hauptknöpfe bleiben im Dunkeln kräftig und werden beim Warten grau. Knöpfe in Listen haben eine getönte Fläche. Bei reduzierter Bewegung bleiben die Zeichen der Leiste beim Drücken gleich groß.

## 0.6.9 (2027-01-01)

- Geht die Antwort des Push-Dienstes verloren, erkennt das Handy Wiederholungen zwölf Stunden lang. Das verhindert doppeltes Klingeln auch nach vielen anderen Mitteilungen. Bei kleineren Alarmgruppen berücksichtigt Vink mehrere frühere Zustellversuche, soweit Platz in der Mitteilung ist.
- Schickt Alertmanager nach einem Fehlversuch eine andere Gruppe, zählt ein seit mindestens zwei Minuten beendeter Alarm darin als behoben. Feuert er nach einer verspäteten Sammelentwarnung erneut, meldet Vink den neuen Alarm.
- Der Ersatzweg zu Home Assistant überträgt auch Grafana-Meldungen mit Details. Ohne Details richtet sich die Dringlichkeit nach den noch offenen Alarmen der Gruppe.
- Beim Verbinden von Home Assistant wählst du in Vink, was es lesen und ändern darf. Anfangs sieht es Alarmzahlen, Schwere und Systemstatus und darf eigene Alarme melden und beheben. Unter **Einstellungen › Schlüssel** änderst du die Freigaben für jeden Zugang einzeln.
- **Beim Update** bleiben die Rechte vorhandener Schlüssel erhalten. Mit **Zugriff einschränken** kannst du einen bisherigen Haushaltsschlüssel auf die [Freigaben für Home Assistant](verbindungen.md#home-assistant) umstellen.

## 0.6.8 (2027-01-01)

- Öffne **Einstellungen › Apps › Home Assistant › Integration einrichten**. Gib in Home Assistant die Adresse von Vink ein und lass das Schlüsselfeld leer. Vergleiche die sechsstellige Zahl in beiden Apps und bestätige den Zugriff.

## 0.6.7 (2026-12-31)

- Startet Pleje später als Vink, öffne **Profilbild › Apps** erneut, sobald Pleje läuft. Vink sucht dann sofort wieder.
- Mit Pleje ab 0.5.6 erscheint Vink auch nach dem Trennen in den offenen Einstellungen von Pleje wieder unter **Gefunden**.

## 0.6.6 (2026-12-31)

- Trennst du Pleje unter **Profilbild › Apps**, sucht Vink sofort wieder nach Pleje. Du kannst direkt auf **Verbinden** tippen und die Zahl vergleichen.
- Mit [Pleje ab 0.5.5](https://github.com/bryggers/pleje-homeassistant) erscheint nach dem Trennen keine Warnung über einen ungültigen Schlüssel mehr.

## 0.6.5 (2026-12-31)

- Du kannst [Vink als App auf Home Assistant OS installieren](installation.md#mit-home-assistant-os). Die Integration für Alarme aus Home Assistant bleibt separat.
- Beim ersten Öffnen wählst du, wer Alarme schicken soll. Vink findet die Pleje-App auf demselben Home Assistant über ihre interne Adresse.
- Bei einer Pflegeaufgabe steht das Datum des letzten Eintrags im Verlauf. Das Startdatum der Aufgabe zählt dafür nicht.
- Beim Anlegen eines Bereichs erklärt Vink, wie du ihn ohne Regelgruppe mit einem Label und einem Wert speicherst.

## 0.6.4 (2026-12-30)

- Scheitert eine Meldung an einem ungültigen Schlüssel, steht unter „Aktiv“, von
  wo sie kam. Dasselbe, wenn Alertmanager verbunden ist, aber noch nie einen
  Alarm geschickt hat. Bisher klingelte dann kein Handy, und niemand erfuhr es.
- Meldet ein zweiter Alertmanager an Vink, etwa aus dem Ferienhaus, bleiben
  seine Alarme jetzt stehen. Bisher räumte der Abgleich mit dem verbundenen sie
  nach einer Minute still weg. Jeder braucht dafür seinen eigenen Schlüssel, und
  der verbundene muss einmal selbst etwas geschickt haben, eine Probe genügt.
- Ging die Uhr eines eigenen Programms vor und nannte es beim Entwarnen einen
  anderen oder keinen Beginn, blieb der Alarm stehen. Jetzt endet er.
- Ein eigenes Programm schickt an `/eingang` nur noch die Liste `alerts`. Alles
  andere ergänzt Vink.
- „Ohne kritischen Alarm: Noch nie, seit …“ nannte den Beginn des ältesten
  Alarms. Feuerte der schon Wochen vor der Einrichtung, sah es aus, als hätte
  Vink die ganze Zeit hingesehen. Jetzt reicht das Datum nicht weiter zurück als
  das erste Konto.
- Entfernst du eine Person, nennt Vink vorher die Schlüssel, die sie angelegt
  hat. Sie gelten weiter.
- Ist Vink über http geöffnet, sagt die Begrüßung, dass Mitteilungen https
  brauchen.
- Durfte der eingetragene Schlüssel nur lesen, blieb nach dem Trennen offen,
  dass Pleje Vink noch kennt. Jetzt steht da: „Trenne dort auch.“
- Die Suche nach den anderen Apps blieb manchmal leer, wenn eine davon fehlt und
  der Rechner lange nach ihrem Namen sucht. Jetzt findet sie die übrigen.
- In Firefox lässt sich eine Zeile jetzt mit der Maus aufziehen. Bisher trug der
  Browser stattdessen den Verweis davon.
- Nach einem falschen Passwort steht auf der Anmeldeseite jetzt, was hilft, wenn
  du es vergessen hast.
- Anmelden über einen Anbieter (OIDC):
  - Mit Authelia ging es nur, wenn beim Client zwei Werte von Hand gesetzt
    waren. Jetzt findet Vink selbst heraus, wo der Anbieter das Secret haben
    will, und fragt noch einmal ohne `offline_access`, wenn der Client das dort
    nicht darf.
  - Mit `OIDC_GRUPPEN` fragt Vink jetzt selbst nach den Gruppen. Bei Authelia
    und Pocket ID musste dafür bisher `groups` in `OIDC_SCOPES` stehen. Darf der
    Client es dort nicht, bleibt alles wie bisher.
  - Kennt Vink die Stelle nicht, die das Zertifikat ausgestellt hat, oder lehnt
    der Anbieter die Scopes ab, steht das jetzt da. Im Log nennt schon die erste
    Zeile den Grund.
  - Wer in Authelia gesperrt wurde, hieß in Vink danach „Unbekannt“. Jetzt
    bleibt der Name.
- Zertifikate aus einer eigenen Stelle, etwa von Caddy mit `tls internal`, kennt
  Vink mit `NODE_EXTRA_CA_CERTS`. Die Anleitung sagt, wie. Bisher hieß es nur,
  unter der Adresse antworte niemand oder es gebe keine Verbindung.
- Ein neues Passwort nimmt auf allen anderen Geräten jetzt auch die Mitteilungen
  weg. Bisher kamen sie dort weiter an, auch bei jemandem, der das alte Passwort
  kannte.
- Lief beim Entfernen einer Person gerade noch eine Anfrage von ihr, konnte sie
  sich damit selbst wieder einladen oder ihr Gerät für Mitteilungen eintragen.
  Das geht nicht mehr.
- Mit dem Schlüssel aus der Verbindung mit Pleje lassen sich keine Alarme von
  Alertmanager mehr beenden, und die Verbindung führt damit nicht auf eine
  andere Adresse.
- Fünf falsche Passwörter sperrten den Benutzernamen überall. Wer ihn kannte,
  sperrte die Person also auch zu Hause aus. Jetzt ist nur dort Pause, wo
  geraten wurde, und überall erst nach fünfzig Versuchen. Aus dem Internet zählt
  bei IPv6 der ganze Anschluss. Wer einen Proxy im Haus umgeht, teilt sich den
  Zähler nicht mehr mit den anderen.
- Ohne Anmeldung nimmt Vink höchstens 100 kB an. Ist es aus dem Internet zu
  erreichen, ließ es sich bisher mit großen Anfragen zum Absturz bringen.
- Steht der Anbieter im Internet, holt Vink das Profilbild nicht mehr aus dem
  Heimnetz.
- Passwörter und Tokens stehen in keiner Fehlermeldung mehr, weder im Log noch
  unter „Quellen“. Stellst du eine Quelle von https auf http um, schickt Vink
  das gespeicherte Token nicht mehr unverschlüsselt mit.
- Steht im Passwort von `DATABASE_URL` ein / oder ?, das kodiert sein müsste,
  sagt Vink das beim Start. Bisher stand im Log nur ein Fehler mit einem Stück
  davon.
- Das Beispiel mit Tailscale ist neu. Es ergänzt die normale Compose-Datei,
  braucht keinen Auth-Key und kommt nach einem Stromausfall von selbst wieder.
  Wer das alte benutzt, kann umsteigen oder ersetzt dort nur
  `sidecar_waechter.sh`: Den Stromausfall behebt erst die neue Fassung.
- Die Anleitung zeigt jetzt die Zeilen, mit denen ein Proxy in einem anderen
  Container Vink erreicht, und sagt, dass „Abmelden“ nur für Vink gilt, nicht
  beim Anbieter. Neu sind außerdem Uptime Kuma, ein zweiter Alertmanager und wie
  du den Weg mit `amtool` prüfst. Die Menüs von Grafana stimmen wieder.

**Beim Update:** Die Datenbank bekommt beim ersten Start zwei Spalten dazu, das
geht von selbst. Meldet noch ein zweiter Alertmanager an Vink, löse am
verbundenen einmal einen Probealarm aus.

## 0.6.3 (2026-12-30)

- Wer die Compose-Datei neu lädt, bekommt eine bessere Sicherung:
  - Sie gehört, wem der Ordner `sicherungen` gehört. Bisher gehörte sie root
    und ließ sich ohne `sudo` nicht kopieren. Hat Docker den Ordner angelegt,
    braucht es einmal `sudo chown -R "$USER" sicherungen`.
  - War der Rechner zwischen 3 und 4 Uhr aus, holt Vink sie nach. Bisher gab es
    an dem Tag keine.
  - `sicherung jetzt` geht mehrmals am Tag. Bisher brach es ab, wenn die Nacht
    schon gesichert war, und vor einem Update fehlte der ganze Tag.
  - Die sieben jüngsten bleiben immer. Bisher löschte die erste Nacht nach fünf
    Wochen Pause alle anderen, genauso wie eine Uhr, die vorging.
  - War die Platte beim letzten Schritt voll, hieß es „gesichert“, obwohl sich
    der Stand nicht zurückspielen ließ. Jetzt fällt es auf, und die Nacht
    versucht es wieder.
  - Mit `SICHERUNGEN` in der `.env` liegt sie in einem anderen Ordner, etwa auf
    einer zweiten Platte oder einer Freigabe.
  - Der Dienst hält sofort an. Bisher wartete Docker bei jedem Anhalten zehn
    Sekunden auf ihn.
  - Zurück geht es auch auf demselben Rechner. Mit `ersetzen` am Ende sichert
    der Befehl zuerst, was jetzt da steht, und spielt dann den alten Stand ein.
    Bisher brach er ab, und die Anleitung nannte keinen Weg. Ohne `ersetzen`
    sagt er nur, ob der Stand in Ordnung oder beschädigt ist.
- Die neue Compose-Datei läuft ab Docker 24 und Compose 2.20, das
  sind die Fassungen auf einer Synology. Bisher brauchte es 25 und 2.24. Neben
  ihr muss jetzt eine `.env` liegen. Hast du keine, legt `touch .env` eine
  leere an.
- Mitteilungen aufs iPhone kamen nicht an, wenn Vink unter einem
  Namen läuft, den es nur zu Hause gibt, etwa `https://nas.local:3300`. Apple
  nimmt ihn nicht als Kontakt an. Ohne eigenen `VAPID_SUBJECT` nennt Vink jetzt
  `https://github.com/bryggers/vink`. Lehnt ein Push-Dienst ab, steht seine
  Antwort im Log.
- Fiel beim allerersten Start der Strom aus, kam Vink danach auch
  mit `docker compose up -d` nicht mehr hoch. Die neue Datenbank steht jetzt
  gleich ganz auf der Platte.
- Auf einer sehr langsamen SD-Karte brach der allererste Start ab,
  weil Docker nur 80 Sekunden auf die Datenbank wartete. Jetzt wartet es gut
  fünf Minuten.
- Ein zweiter Ordner auf demselben Rechner ist dieselbe App:
  `docker compose up -d` übernimmt dort die echte Datenbank, `docker compose
  down -v` löscht sie. Die Anleitung warnt jetzt davor und sagt, wie man eine
  Sicherung stattdessen prüft.
- Auf Fedora mit dem Docker von dort entstand nie eine Sicherung:
  SELinux ließ den Dienst nicht in den Ordner. Das Beispiel mit Tailscale
  startete dort gar nicht. Beides geht jetzt.
- Steht Docker auf dem Protokoll journald, startet Vink jetzt auch.
  Bisher brach es dort ab.
- In Portainer startet die Compose-Datei mit `ENV_DATEI=stack.env`,
  und jeder Wert kommt an. Bisher fehlten dort still alle, die nicht einzeln in
  der Datei stehen. Wie es mit Portainer und Dockge geht, steht in der
  gemeinsamen Anleitung.
- Eine Anmeldung hält 90 Tage ohne Benutzung. Bisher waren es je
  nach Zeitpunkt nur 45.
- Öffnet man Vink über http, obwohl es auf https eingestellt ist,
  nennt die Seite jetzt die richtige Adresse. Bisher riet sie zum Umstellen,
  und danach ging es unter https nicht mehr.
- Beim Start schreibt Vink nichts mehr ins Log, das wie ein Fehler
  aussieht.
- Läuft Pleje unter einem neuen Namen, führen die Karten am Alarm
  und „Pleje öffnen“ nach einer Minute dorthin. Bisher blieb es bei der alten
  Adresse, bis jemand neu verband.
- Das Beispiel mit kompletter Überwachung hat jetzt auch eine
  nächtliche Sicherung.
- Im Fenster einer Verbindung führt „Öffnen“ nicht mehr auf Namen,
  die nur Docker kennt, etwa `http://pleje:3000`.
- Öffnete man Vink unter einer anderen Adresse als der aus
  `ORIGIN`, stand nach dem Absenden noch ein englischer Satz da.
- Ein Alarm, der vor mehr als 30 Tagen begann, fehlte unter
  „Verlauf“, auch wenn er erst heute endete, etwa bei einer lange überfälligen
  Aufgabe aus Pleje. Jetzt steht er dort an dem Tag, an dem er begann.
- Unter „Aktiv“ stand „über den Ersatzweg (Ersatzweg)“, wenn er
  keinen eigenen Namen hatte.
- Ab Docker 25 gilt Vink beim Start nach wenigen Sekunden als
  gesund statt nach einer halben Minute. Wer alle vier Apps nach der
  gemeinsamen Anleitung startet, wartet entsprechend kürzer.
- Die Anleitung nennt den Weg zurück auf demselben Rechner und was
  beim Umstieg auf OIDC zu tun ist. Der Befehl für ein vergessenes Passwort
  nimmt den Namen groß oder klein geschrieben, zeigt für Personen ohne Passwort
  keinen Link und hilft auch, wenn jemand die Person entfernt hat.

**Beim Update:** Einmal die [Compose-Datei
erneuern](betrieb.md#die-compose-datei-erneuern). Sonst bleibt es bei der
bisherigen Sicherung. Eine Migration gibt es nicht.

## 0.6.2 (2026-12-29)

Wer von 0.6.0 kommt, bekommt 0.6.1 gleich mit, das hatte kein eigenes Release.
Einzustellen ist nichts, und eine Migration gibt es nicht.

- 2026-12-29: Über http steht bei den Mitteilungen, dass sie https brauchen.
  Bisher stand dort der Weg zum Home-Bildschirm, und der hilft dann nicht.
- 2026-12-29: Trennte man ein zweites Pleje, das Vink nie angenommen hatte,
  endete auch die Verbindung zum ersten. Behoben ist das erst, wenn auch das
  zweite Pleje 0.5.0 oder neuer ist. Nach einem Umzug meldet sich Vink bei Pleje
  selbst mit der neuen Adresse an, und Pleje ab 0.5.0 bei Vink. Nur wenn Pleje
  mit einem kopierten Schlüssel kam, braucht Vink dafür einen Tipp auf
  „Verbinden“. Setzt jemand in Pleje einen neuen Schlüssel ein, endet der, den
  Vink ihm davor gab. Bestätigt Pleje das Trennen nicht, etwa weil es aus ist,
  sagt Vink, dass man dort auch trennen muss. Steht Pleje unter einer anderen
  Adresse schon da, geht das Anklopfen trotzdem. Vermittelt Home Assistant und
  klappt es nicht, bleibt der eigene Schlüssel.
- 2026-12-29: Beim Verbinden mit Pleje weist Vink auf den direkten Port der
  Home-Assistant-App hin. Eine Adresse der Seitenleiste wird vor der Anfrage
  abgewiesen. Nur wenn Pleje die Gegenrichtung ausdrücklich bestätigt, zeigt
  Vink beide Richtungen als verbunden an. Bei einer Vermittlung durch Home
  Assistant muss zudem ein eigener Schlüssel zurückkommen. Vink erklärt, wie ein
  Leseschlüssel bei gleicher Adresse ersetzt wird. Fehlt der Rückweg, steht
  unter Apps jetzt „einseitig“ statt „verbunden“, auch wenn er erst später
  ausfällt. Eine verspätete Prüfung oder Anmeldung ändert keine inzwischen
  andere Pleje-Instanz.
- 2026-12-29: Mit `VINK_PORT=127.0.0.1:3300` und ohne `ORIGIN` startete Vink
  nicht, die Adresse war ungültig. Mit der neuen Compose-Datei gilt
  `http://localhost:3300`. `docker/sicherung/backup_run.sh` nimmt jetzt auch die
  `docker-compose.override.yml` mit. Das Skript steckt nicht im Abbild, wer
  damit sichert, holt es einmal neu.

## 0.6.1 (2026-12-28)

- **Der Titel steht auf der Höhe des Profilbilds.** In „Aktiv“, „Verlauf“, „Stumm“ und „Regeln“ stand er bisher eine Zeile tiefer, jetzt passt mehr auf den Schirm. Auf iPad und Mac steht er neben „Vink“ in der Seitenleiste auf einer Linie. Reicht der Platz bei sehr großer Schrift nicht, rückt er wieder darunter.

Einzustellen ist nichts, und eine Migration gibt es nicht.

## 0.6.0 (2026-12-28)

- 2026-12-28: **Installation mit Docker Compose.** Die Standarddatei sichert nachts die Datenbank
  und die Schlüssel. Einstellungen stehen in `.env`. Apps auf demselben Rechner finden sich
  auch über ihre Standardports. Die Dateien fürs Anklopfen kommen aus Pleje.
- Vink gibt es fertig gebaut für amd64 und arm64: `ghcr.io/bryggers/vink`. Zum Installieren genügt die Compose-Datei, das Repo braucht man
  nicht mehr.
- Die mitgelieferten Compose-Dateien nehmen Port 3300 statt 3000. Den hatten Styr, Kvit und Grafana auch, auf einem Rechner stießen sie
  zusammen.
- Im Beispiel mit Tailscale zählt die Bremse gegen Passwortraten je Gerät und nicht mehr für alle zusammen.

**Beim Update:** Wer die Compose-Datei neu holt und bei Port 3000 bleiben will, schreibt `VINK_PORT=3000` in die `.env`.

## 0.5.3 (2026-12-28)

- Endet eine stummgeschaltete Warnung, weil derselbe Alarm kritisch wird, steht unter „Stumm“ nicht mehr „Zuletzt: Der Strom ist weg“. Das las sich wie Entwarnung. Jetzt steht dort, was der kritische sagt.
- Nach einem Netzausfall kam die Zusammenfassung der Nacht manchmal bis zu einer Viertelstunde zu spät, wenn der Push-Dienst unter mehreren Adressen steht.
- **Dunkles Symbol für den Home-Bildschirm.** Wer das Symbol auch im hellen Stil dunkel haben möchte, öffnet in Safari `/dunkel/farbe.html` und fügt das Zeichen in der App-Farbe hinzu. Das bisherige Symbol bleibt unverändert.

Einzustellen ist nichts, und eine Migration gibt es nicht.

## 0.5.2 (2026-12-28)

Beim Anklopfen nachgebessert:

- Klopfte Pleje, während Vink offen war, und man tippte auf die Mitteilung davon, ging die Frage zu, statt stehen zu bleiben.
- Kam auf „Erlauben“ keine Antwort an, obwohl es geklappt hat, blieb das unklar. Jetzt fragt Vink nach und sagt es.
- „Fertig“ wartet nicht mehr auf die Seite dahinter.
- Der Einmalschlüssel gilt nur noch bei der App, bei der es klopft, und nur, bis sie verbunden ist. Vorher ließ sich damit danach noch einmal klingeln.

Einzustellen ist nichts, und eine Migration gibt es nicht.

## 0.5.1 (2026-12-27)

Mit Maus und Tastatur durchgegangen:

- „Wartung planen“ stürzte in Chrome ab, sobald man im Datum die erste Ziffer der Jahreszahl tippte, und alles Eingegebene war weg.
- Stand ein Blatt offen und führte eine Mitteilung zu einem anderen Alarm, blieb das Blatt des ersten stehen. Jetzt geht es vorher zu und fragt, wenn etwas getippt ist.
- Ein Doppelklick gilt dem, was der erste Klick traf, und nicht dem, was danach an derselben Stelle liegt. Eine gehaltene Taste drückt einmal.
- Escape und die rechte Maustaste brechen das Ziehen einer Zeile ab. Bisher war der Alarm nach dem Loslassen trotzdem stumm.
- Kommt „Rückgängig“, während ein Blatt offen ist, lässt es sich auch dort drücken. Geht das Blatt erst danach auf, wartet der Hinweis darunter.
- Nach „Wartung jetzt …“ mit der Tastatur liegt der Fokus auf der neuen Zeile und nicht mehr auf nichts.
- Wer bei der Kurve zwei Zeiträume kurz nacheinander wählt, bekommt den zweiten.
- `/` springt auch auf einer deutschen Tastatur in den Verlauf, und nach dem Kreuz im Suchfeld schreibt man gleich weiter.
- Hängt die Leitung beim Anmelden, sagt Vink das nach 15 Sekunden. Bisher stand der Knopf über eine Minute grau da.
- Fällt eine Datei ins Fenster, öffnet der Browser sie nicht mehr anstelle von Vink. Gedruckt wird nur der Inhalt, ohne Seitenleiste.

Einzustellen ist nichts, und eine Migration gibt es nicht.

## 0.5.0 (2026-12-27)

- **Pleje verbinden, ohne einen Schlüssel zu kopieren.** Unterscheiden sich die Adressen nur im Namen, findet Vink Pleje selbst (Einstellungen › Apps). „Verbinden“ antippen, in Pleje die Zahl vergleichen und erlauben, fertig. Umgekehrt klopft Pleje auch bei Vink an. Pleje braucht dafür eine Fassung vom 27. Dezember oder neuer, bei einer älteren steht wenigstens die Adresse schon da.

Einzustellen ist nichts, und eine Migration gibt es nicht.

## 0.4.7 (2026-12-27)

- Hing die Verbindung, nachdem ein Alarm gemeldet war, und zog jemand die Seite immer wieder herunter, stand so lange weiter „Alles ruhig“ da. Jetzt heißt es nach fünf Sekunden „Stand unbekannt“, so oft man auch zieht.
- Reißt in den Einstellungen die Verbindung gleich nach dem Sichern ab, bleibt die Seite stehen. Bisher lud sie ganz neu, und ein eben angelegter Schlüssel oder der Link einer Einladung war weg, obwohl er nur dieses eine Mal zu sehen ist.
- Wer dort gleich nach dem Sichern zurückwischt, sieht trotzdem den neuen Stand.
- Ging die Antwort auf „Person einladen“ oder „Anlegen“ verloren, etwa im Funkloch, stand die Einladung oder der Schlüssel nicht in der Liste, und der zweite Tipp legte noch einen an. Jetzt lädt die Liste erst neu.
- Fehlte die Verbindung gleich nach „Passwort ändern“, lud die Seite ganz neu, und niemand erfuhr, ob es geklappt hat. Jetzt steht es da.
- Der Link einer Einladung steht sofort da. Bisher wartete er, bis die Seite nachgeladen war.
- Wer unter „Bereiche“ sichert, abbricht und gleich den nächsten anlegt, behält dessen Blatt, auch wenn die Antwort zum ersten erst dann kommt.
- Kam „Sichern“ durch, während Vink noch fragte, ob die Änderungen verworfen werden sollen, blieb die Frage allein stehen. Jetzt geht sie mit dem Blatt zu.
- Lange Listen gehen etwas schneller auf.

## 0.4.6 (2026-12-26)

- „Während der Nachtruhe“ klingelte am Morgen jede Minute wieder, solange nur die Antworten des Push-Dienstes verloren gingen. Jetzt klingelt es an einem Morgen nur einmal. Bis eine Antwort kommt, schickt Vink die Zusammenfassung still noch einmal, und das immer seltener.

## 0.4.5 (2026-12-26)

- Ist ein stummer Alarm vorbei und die Stummschaltung gilt noch, steht unter „Stumm“ „Zuletzt:“ vor seiner Zeile. Bisher las sie sich, als wäre es noch so: „Der Strom ist weg, usv1 läuft auf Akku.“

## 0.4.4 (2026-12-26)

- Unter „Stumm“ steht jetzt dieselbe Zeile wie auf „Aktiv“, etwa „Fensterkontakt Bad 5 %“. Bisher standen dort die Labels, bei manchen Quellen also nur eine Kennung. Ist der Alarm vorbei und die Stummschaltung gilt noch, bleibt es dabei. Sagen zwei Alarme einer Regel bis auf den Messwert dasselbe, stehen dort weiter die Labels.
- Meint eine Stummschaltung Alarme mit verschiedenen Überschriften, steht dort der Name der Regel oder „Mehrere Alarme“. Bisher war es die Überschrift des ersten.

## 0.4.3 (2026-12-26)

- Wer einen von mehreren gleichen Alarmen stummschaltet, liest jetzt, welchen: „Fensterkontakt Bad“ stumm bis 16:20. Bisher stand dort die Überschrift der Regel, als wären alle stumm. Ebenso beim Verlängern und Aufheben. Schreibt die Quelle das Gerät nicht dazu, bleibt es bei der Überschrift.

## 0.4.2 (2026-12-26)

**Fällt eine Quelle aus, kommen die anderen trotzdem an, und Vink entwarnt nicht zu früh:**

- Nahm Alertmanager Verbindungen an, antwortete aber nicht, wartete jeder Alarm auf ihn, auch die von Grafana und aus eigenen Apps. Ein kritischer kam so erst nach einer halben Minute an. Jetzt wartet Vink einmal, höchstens acht Sekunden, und nimmt danach, was es zuletzt von ihm wusste.
- Erreichte ein Alarm niemanden und fiel dann auch Alertmanager aus, blieb er liegen. Jetzt meldet ihn Vink, sobald es wieder geht, und danach „Behoben“. Schickt Alertmanager ihn später doch noch, klingelt es nicht noch einmal.
- Antwortet vmalert oder Prometheus nicht, prüft niemand mehr, ob etwas los ist. Trotzdem stand unter „Aktiv“ bald „Alles ruhig“. Jetzt fragt Vink jede Minute nach. Dann steht dort „Stand unbekannt“ und darüber, warum. Programme sehen es an `gilt` ([api.md](api.md)).

**Was ein Gerät verspätet bekommt, sagt, was dann gilt.** War ein Gerät eine Weile gestört, klingelte dort danach alles, als wäre es eben geschehen:

- Auch, was inzwischen jemand stummgeschaltet hatte. Jetzt ruht es und kommt erst, wenn es wieder laut ist und noch feuert.
- Auch, was seit Stunden vorbei war. Jetzt heißt es „Vorbei: …“ und nennt die Zeit. Es drängt nicht, wartet die Nachtruhe ab, und „Behoben“ kommt danach nicht noch einmal. Das gilt ab zwei Minuten nach dem Ende, und solange vmalert oder Prometheus schweigt, gar nicht: Dann belegt es niemand.
- „Behoben“ stand auch dort, wo der Alarm nie angekommen war. Jetzt heißt es dort ebenso „Vorbei: …“, auch am Morgen nach der Nachtruhe.
- Und eine Mitteilung, die erst niemanden erreichte und dann in die Nachtruhe fiel, zählte am Morgen doppelt. Jetzt zählt sie einmal.

**Wird aus einer Warnung etwas Kritisches, kommt das sofort.** Wartete die Warnung noch hinter vielen anderen, wartete der kritische Alarm mit demselben Namen mit. Jetzt rückt sie mit vor.

Dazu:

- Endete eine Stummschaltung und gleich danach auch der Alarm, meldete ihn niemand. Jetzt kommen Alarm und „Behoben“.
- Unter „Regeln“ stand bei einer schweigenden Quelle, dass Alarme trotzdem ankommen. Das weiß Vink nicht, also steht es dort nicht mehr.
- Für Mitteilungen lässt sich nur noch ein Push-Dienst im Netz eintragen, keine Adresse im Haus.
- Manchmal blieb auf dem Handy eine Mitteilung liegen, obwohl alles vorbei war: wenn Alertmanager von derselben Alarmart noch etwas auf seiner Liste hatte, das er nie gemeldet hat, wenn ein Alarm gerade wieder begann, als sein Ende kam, oder wenn der nächste über den Ersatzweg ging.

**Beim Update:** Die Datenbank bekommt eine Migration (`0010`), eine Spalte an den Alarmen. Das geschieht beim Start von selbst, und eine ältere Fassung läuft damit weiter.

## 0.4.1 (2026-12-25)

**Kein Alarm bleibt ungemeldet.** War einer vorbei, bevor ihn jemand erfahren konnte, etwa weil der Push-Dienst gerade nicht ging, fiel er bisher weg, auch ein kritischer. Jetzt geht er trotzdem noch als Alarm hinaus, sobald es wieder geht, und danach „Behoben“. Ausgenommen ist nur, was stumm war. Dasselbe gilt

- für einen kurzen Alarm, den Alertmanager oder Grafana erst schickt, wenn er schon vorbei ist,
- für einen, den Alertmanager nicht loswurde und deshalb nicht noch einmal schickt,
- nach einem Neustart von Vink.

War das Handy selbst länger als eine Stunde ohne Netz, verfiel ein kritischer Alarm unterwegs beim Push-Dienst. Jetzt hält er zwölf Stunden wie alles andere.

**Ein Gerät, das hängt, hält die anderen nicht auf, und es verliert dabei nichts.** Bei zehn Alarmen auf einmal wartete das Handy daneben auf den letzten bis zu 24 Sekunden. Jetzt hat jedes Gerät seine eigene Schlange, Kritisches zuerst. Und hängt das einzige, sind alle zehn nach zehn Sekunden auf dem Ersatzweg statt nach 26. Was dem Gerät in der Zeit entgeht, kommt nach, sobald es wieder antwortet. Bisher war es dort verloren, wenn ein anderes es schon hatte.

**Ein kaputter Datensatz hält auch niemanden mehr auf.** Ließ sich ein Alarm nicht eintragen oder nicht lesen, blieben die anderen daneben liegen. Jetzt gehen sie hinaus, und er nach Möglichkeit auch.

**Mitteilungen kommen nicht mehr durcheinander.** Der Push-Dienst liefert nicht immer der Reihe nach, und manchmal hängt er:

- Kam „Behoben“ vom vorigen Mal erst nach dem nächsten Alarm an, nahm es dessen Mitteilung weg und die Zahl am Symbol gleich mit. Jetzt bleibt stehen, was gilt.
- Antwortete der Push-Dienst nicht, erfuhr Vink vom nächsten Alarm erst danach. Jetzt steht er sofort in der App. Auch wer etwas stummschaltet, wartet nicht mehr mit.
- „Behoben“ geht nicht mehr hinaus, solange derselbe Alarm schon wieder aktiv ist. Und es verfällt nicht mehr nach zwölf Stunden: Sonst stünde auf dem Handy weiter, was längst vorbei ist.

**Ein Tipp geschieht genau einmal:**

- Wiederholte unterwegs ein Proxy eine Anfrage, war ein Alarm nach „Rückgängig“ wieder stumm und eine Wartung zweimal geplant. Jetzt erkennt Vink denselben Tipp einen Tag lang wieder und tut nichts mehr.
- Antwortete Alertmanager nicht und speicherte die Stummschaltung erst Sekunden später, blieb der Alarm in Vink laut. Ein zweiter Versuch ergab zwei Schaltungen, und „Rückgängig“ ließ eine übrig. Jetzt sieht Vink in der nächsten halben Minute noch viermal nach, zeigt, was gilt, und behält nur die letzte.
- Schickte ein Proxy eine eigene Fehlerseite, hieß es „Das ging nicht“, obwohl der Alarm stumm war. Jetzt steht da, dass es unklar ist.

**Vink entwarnt noch etwas später, dafür sicher:**

- Nach einem Neustart kennt Alertmanager seine Alarme erst nach und nach wieder. In den ersten zehn Minuten steht unter „Aktiv“ deshalb „Stand unbekannt“ statt „Alles ruhig“, und darüber, warum. Das gilt auch, wenn seine Uhr falsch geht.
- Beim Öffnen nimmt Vink die Zahl am Symbol erst weg, wenn der Server bestätigt hat, dass nichts aktiv ist. Kommt eine Mitteilung an, während Vink offen ist, weiß es die Seite sofort, auch ohne Live-Verbindung.
- Hielt ein Proxy die Live-Verbindung offen und schickte nichts, merkte die Seite nicht, dass sie nichts mehr erfuhr. Jetzt fragt sie selbst nach, bis Vink sich darüber meldet.
- Kam eine Entwarnung ohne Beginn noch einmal an, nachdem derselbe Alarm neu angefangen hatte, galt auch der neue als behoben.
- Unter „Regeln“ stand nach dem Aufwachen „Stand unbekannt“ und an den Bereichen darunter trotzdem „4 ruhig“. Regeln, die vmalert oder Prometheus nach dem Start noch nie ausgewertet hat, heißen jetzt „Noch nicht geprüft“.
- Weiß Vink gerade nicht, was Alertmanager noch kennt, nennt eine Mitteilung keine Zahl. Programme sehen es an `gilt` und `stand_um` ([api.md](api.md)).

**Stummschalten trifft, was gemeint war, und sagt, was danach gilt:**

- Ein Tipp gilt genau dem Alarm, der dastand. Ist er in Alertmanager schon vorbei und fängt gerade neu an, geschieht nichts, und Vink sagt es.
- Nennt eine Regel keine feste Schwere, traf „Regel stummschalten“ auch ihre kritische Stufe. Die bleibt jetzt laut, außer man wählt „Auch Kritisches stummschalten …“. Trifft es noch andere Regeln, steht das dabei.
- „Außer Kritischem“ gilt für jede Schreibweise („CRITICAL“, „Page“ …), auch wenn sie in der Wartung zum ersten Mal vorkommt.
- Kam eine Liste der Stummschaltungen erst nach dem Aufheben an, konnte sie den nächsten Alarm wieder stumm machen.
- Nach dem Aufheben hieß es „meldet sich wieder“, auch wenn noch eine andere Stummschaltung galt.
- Benennt jemand einen Bereich um, während „Wartung planen“ offen ist, plant Vink nicht mehr für den falschen, sondern sagt es.
- Eine Wartung mit mehr als acht Bereichen ließ sich nicht ganz absagen, verlängern oder wiederherstellen. Der Rest blieb stumm.

**Vink lässt sich mit VoiceOver flüssig bedienen.** Zu sehen ist kein Unterschied.

- Ein neuer kritischer Alarm ist sofort zu hören, solange Vink offen ist, einmal und auf jeder Seite. Alles andere unterbricht niemanden.
- „Alles ruhig“ sagt Vink nur an, wenn es in diesem Augenblick belegt ist. Zu hören ist auch, dass es gerade nichts weiß.
- Wer einen Alarm stummschaltet, hört, was bis wann stumm ist, und steht danach auf dem nächsten. Bisher begann VoiceOver wieder oben auf der Seite.
- Die Kurve ist ein Satz: „Seit 4 Stunden über der Schwelle von 85 %, zuletzt 91 %.“ Und „3 Tg. 4 Std.“ klingt nicht mehr wie „drei T G vier Stunden“.

**Der Verlauf zeigt wirklich 30 Tage,** nicht nur die letzten 400 Alarme, und die Suche findet alles darin. Wer einen Treffer öffnet und zurückgeht, findet Suche und Filter wieder vor. Die Seite öffnet bei vielen Alarmen deutlich schneller.

**Blätter und Seitenwechsel laufen ruhig.** Nachgesehen Bild für Bild in Safaris Motor.

- Ein Blatt kam manchmal leer herein und füllte sich erst, als es stand. Und es sprang los, statt anzulaufen.
- Bei jedem Seitenwechsel wurde der Text dicht über der Leiste kurz scharf und dann wieder weich.
- Wer aus den Einstellungen auf eine Seite ging und zurück, sah zwei Bewegungen übereinander.
- War das Netz nur eine Sekunde weg, blieb in Chrome und auf Android ein Tipp manchmal bis zu zwanzig Sekunden ohne Wirkung. Safari und das iPhone waren nicht betroffen.

Dazu:

- Meldet sich eine Gruppe aus vielen Alarmen, steht das Schlimmste zuerst in der Mitteilung. Bisher standen dort die ersten drei, und ein kritischer konnte in „und 198 weitere“ verschwinden.
- Schaltet eine Wartung auch Kritisches stumm, behaupten „Aktiv“ und „Stumm“ nicht mehr, dass sich nur Kritisches meldet.
- Bleibt der „Verlauf“ über Mitternacht offen, wird aus „Heute“ „Gestern“, und die Säulen rücken weiter. Endet eine Stummschaltung, während „Stumm“ offen ist, verschwindet sie dort von selbst.
- Der Hinweis nach dem Stummschalten nennt den Alarm, den man gemeint hat, auch wenn eine Regel mehrere mit verschiedenen Namen hat.
- Wer doppelt tippt, löscht nichts mehr, bevor die Frage zu lesen war. Und ein zweiter Tipp auf „Rückgängig“ öffnet nicht mehr den Alarm darunter.
- Am iPad ist die Zahl am ausgewählten Bereich wieder zu lesen, sie stand grau auf der Farbe. Unter kleinen Blättern ist kein leerer Streifen mehr, und in der schmalen Leiste steht der Vorname statt eines abgeschnittenen Namens.
- Unter „Aktiv“ war die Lücke vor dem „·“ doppelt so breit, sobald dort noch ein Zusatz stand.

**Beim Update:** Die Datenbank bekommt zwei Migrationen (`0008`, `0009`): zwei Spalten, eine Sequenz und eine Tabelle. Das geschieht beim Start von selbst, und eine ältere Fassung läuft damit weiter. Wartungen, die schon laufen, behalten ihre bisherigen Abgleicher.

## 0.4.0 (2026-12-25)

**Vink sieht aus und bewegt sich wie eine App von iOS 27.**

- Karten sind runder, einzeilige Zeilen überall gleich hoch, Trennlinien enden vor dem Rand. Überschriften, Schalter und Umschalter haben die Maße von iOS.
- Die angetippte Zeile bleibt grau, bis die Seite da ist, und blendet beim Zurückkommen aus. Dauert ein Wechsel länger als 0,8 Sekunden, dreht sich oben ein Kringel. „‹ …“ und die Knöpfe oben stehen still, nur der Inhalt schiebt.
- Jeder Bereich merkt sich zehn Minuten lang, wo man war. Noch ein Tipp auf ihn führt an seinen Anfang.
- Wer ein Blatt mit Getipptem schließt, wird gefragt: „Änderungen verwerfen“ oder „Weiter bearbeiten“. „Sichern“ ist grau, solange es nichts zu sichern gibt. „Wartung planen“, ein neuer Bereich und ein neuer Schlüssel öffnen gleich mit Tastatur.

**Ein stummer kritischer Alarm ist nicht mehr „Alles ruhig“.** Oben steht dann „1 kritischer Alarm aktiv, stummgeschaltet.“ Bei stummen Warnungen bleibt es ruhig.

**Ein Alarm ist jetzt „aktiv“ und „feuert“ nicht mehr**, überall in der App. An der Schnittstelle ändert sich nichts, dort heißt der Zustand weiter `feuert`.

Dazu:

- Zahl und Einheit bleiben in einer Zeile, kein Absatz endet mit einem einzelnen Wort und keine Zeile beginnt mit dem Punkt zwischen zwei Angaben.
- Wer etwas stummgeschaltet hat, steht mit Namen da statt mit dem Benutzernamen.
- Dieselbe Sache heißt überall gleich: „Nur diesen“, „Erneut versuchen“, „Keine Verbindung zu Vink.“, „… gibt es nicht mehr.“ „Löschen“ heißt, dass es danach weg ist.

**Beim Update** ist nichts zu tun, es gibt keine Migration.

## 0.3.10 (2026-12-25)

**Ohne Netz entwarnt nichts mehr.** 0.3.9 zeigt dann, was auf einer Seite zuletzt stand, und das ging in drei Fällen zu weit:

- Wechselte man ohne Netz schnell hintereinander die Bereiche, konnte dabei „Alles ruhig“ von vorhin stehen bleiben. Jetzt heißt es sofort „Prüfe Alarme …“, auch auf der Seite, auf der Vink bleibt, und es fragt neu, bis es Antwort hat.
- Ein Alarm hieß „Behoben“ und die Seite „Stumm“ versprach „Jeder Alarm meldet sich“, obwohl das längst nicht mehr stimmen musste. Bekommt Vink nichts heraus, steht dort jetzt „Stand unbekannt“.
- Ein Proxy, der eine 404 im Format von SvelteKit schickt, ersetzte beim Nachladen die Liste der Alarme.
- Antwortete das Netz eine Weile gar nicht, blieb der erste Tipp danach manchmal bis zu zwanzig Sekunden hängen.

## 0.3.9 (2026-12-25)

**Keine falsche Entwarnung mehr.** „Alles ruhig“ stand manchmal noch da, obwohl Vink schon einen Alarm kannte oder gerade gar nichts wissen konnte:

- nach dem Aufwachen, bis die erste Antwort kam. Jetzt steht dort sofort „Prüfe Alarme …“, und kommt keine Antwort, nach fünf Sekunden „Stand unbekannt“ mit „Erneut versuchen“,
- nach einem abgebrochenen Tipp auf „Aktiv“ oder auf „‹ Aktiv“: Der nächste Tipp zeigte den Stand von damals,
- wenn der Alarm kam, während „Aktiv“ gerade lud,
- solange der Push-Dienst nicht antwortete: Offene Seiten erfuhren den Alarm erst danach,
- wenn das Netz fehlte, während Vink offen war. Es stand nur das Band „Keine Live-Verbindung“ dabei,
- solange Alertmanager nicht antwortete, und gleich nach einem Neustart von Vink, bis er zum ersten Mal geantwortet hatte. Das Band darüber nannte außerdem die Zeit des letzten Versuchs statt des letzten Abgleichs, der gelang,
- solange nur die Live-Verbindung fehlte. Jetzt fragt die Seite dann alle fünf Sekunden selbst nach,
- unter Regeln: „Alle … Regeln ruhig“ neben einem Alarm, der eben kam.

**Ein Tipp trifft immer das, wofür er gedacht war.** War „Wie lange stumm?“ offen und eine Mitteilung führte zu einem anderen Alarm, blieb das Blatt stehen, und „1 Stunde“ galt dem neuen, mit „Alle dieser Art“ sogar für seine ganze Art. Jetzt schließt es sich. Auch wenn ein Tipp lange unterwegs ist, trifft er nichts anderes mehr:

- Ist der Alarm inzwischen behoben und brennt es neu, bleibt der neue laut.
- Heißen zwei Regeln gleich und ihre Reihenfolge ändert sich, gilt „Regel stummschalten“ weiter der, die dasteht.
- „+1 Std.“ nennt das neue Ende. Kommt es zweimal an, bleibt es bei einer Stunde, und was jemand gerade aufgehoben hat, wird davon nicht wieder stumm.

Dazu:

- Nach dem Aufwachen ist ein neuer Alarm nach einer statt nach zwei Anfragen da. Scheitert das Nachladen, bleibt die Seite mit den bekannten Alarmen stehen, auch beim Herunterziehen: Bisher war sie ohne Netz danach ganz weg.
- „Eine Stunde stumm“ zeigt an der Zeile, dass es arbeitet. Geht die Antwort verloren, heißt es, dass es unklar ist, und nicht mehr „noch laut“ oder „nicht angenommen“. Ob der Alarm stumm ist, zeigt die Zeile. Das gilt auch, wenn es zwischen Vink und Alertmanager hakt.
- Schalten zwei denselben Alarm zugleich stumm, gibt es eine Stummschaltung statt zwei. „Rückgängig“ steht nur bei dem, der sie gesetzt hat, und nimmt sie nur zurück, solange niemand etwas daran geändert hat.
- Feuert nur Stummgeschaltetes, heißt es unter „Alles ruhig“ nicht mehr „Kein Alarm feuert“.
- Fällt die Quelle der Regeln aus, während eine Regel offen ist, bleibt sie stehen, statt der Fehlerseite zu weichen.
- Die Zahl am App-Symbol ändert sich nur noch, wenn sie belegt ist.
- Sagt Alertmanager nach einem Neustart nicht, seit wann er läuft, meldet Vink nichts mehr als behoben, nur weil es in seiner noch leeren Liste fehlt.
- Nach einer eigenen Aktion lädt die Seite einmal statt zweimal, und ein aufgesetzter Finger lädt in „Aktiv“ keinen Alarm mehr vor.
- Am Alarm springt nichts mehr, wenn Kurve oder Pleje-Karte nachkommen, und nach „Zurück“ steht die Seite wieder dort, wo man war.
- „Aufheben“ und „Stummschalten“ gelten immer dem Alarm, der dasteht, auch wenn es gerade schon zurück zur Liste geht. Kommt die Antwort erst dort an, holt sie einen nicht mehr zurück.
- Dasselbe gilt für „Rückgängig“ nach dem Stummschalten einer Regel.
- Im Hintergrund ruhen Uhren und Ereigniskanal nach fünf Sekunden.
- Programme an `/api/v1/ereignisse` bekommen zu einem neuen Alarm `alarme` jetzt zweimal: bevor die Mitteilung hinausgeht und danach. Wer die Verbindung hält, aber nicht liest, wird getrennt.

**Ohne Netz bleibt Vink stehen.** Tippte man unterwegs auf einen anderen Bereich, wich bisher die ganze App einer leeren Seite „Keine Verbindung“, ohne Leiste und ohne Weg zurück.

- Jetzt steht da, was dort zuletzt stand, mit der Uhrzeit dazu. Entwarnen kann eine solche Seite nicht. War man dort noch nicht, bleibt Vink, wo es ist, und sagt warum.
- Eben aufgewacht ist das Netz oft ein, zwei Sekunden später da. So lange versucht es Vink, und der Tipp gilt.
- Auch was man beim Start antippt, bevor die App ganz da ist, geht nicht mehr verloren.

**Bedient sich am iPhone wie eine App von iOS.** Am Aussehen ändert sich nichts.

- Blätter, Zeilen und das Herunterziehen folgen dem Finger, federn und lassen sich mitten in der Bewegung wieder greifen. Ein kurzer Schnipp schließt ein Blatt, auch aus seinem Inhalt heraus.
- Im Menü nach langem Druck darf der Finger liegen bleiben, auf einen Eintrag gleiten und dort loslassen.
- Zurückwischen bei offenem Blatt schließt nur das Blatt. Bisher war die Seite darunter mit weg.
- Die Leiste unten bleibt beim Seitenwechsel stehen, und „‹ …“ schiebt immer zurück. Ein Tipp darauf gilt auch mitten in der Bewegung, zwei schnelle gehen nicht mehr zwei Seiten zurück.
- Das Profilbild steht wieder über den Einstellungen und schließt sie. Es war hinter dem Blatt verschwunden, und zum Schließen war nichts mehr da.
- Felder verschwinden nicht mehr hinter der Tastatur. Die Eingabetaste führt am iPhone und iPad ins nächste Feld und sichert erst im letzten.
- Lehnt Vink etwas ab, rückt die Meldung ins Bild. In langen Blättern stand sie oft außerhalb, und „Sichern“ wirkte tot.
- „Schwelle ausprobieren“ versteht „80 %“ und „1.234,5“, und das Ergebnis steht nicht mehr hinter der Tastatur.
- Unter Kontextmenü und Auswahl rollt die Seite nicht mehr mit.
- Nach einem Update holt sich eine offene App die neue Fassung beim nächsten Tipp selbst, bisher erst, wenn jemand sie wegwischte.
- Bei großer Schrift, quer und mit „Kontrast erhöhen“ ist wieder alles zu lesen und zu treffen.

**Betrieb**

- `docker/sicherung/backup_run.sh` meldete „OK“, wenn die Datenbank lief, Vink aber nicht. Dann fehlte `/geheim` samt VAPID-Schlüsseln in der Sicherung. Jetzt scheitert sie hörbar. Wer das Skript kopiert hat, holt sich die neue Fassung.

**Beim Update** ist nichts zu tun, es gibt keine Migration. Vink am iPhone einmal ganz schließen und neu öffnen, danach holt es sich neue Fassungen selbst.

## 0.3.8 (2026-12-24)

- **Die Leiste unten sitzt am iPhone fest in der Mitte.** In einer Schwester-App mit derselben Leiste lag einmal ihre linke Hälfte neben dem Schirm: Safari hatte die Verschiebung, mit der sie zentriert war, doppelt gerechnet. Jetzt kommt sie ohne aus. Zu sehen ist sonst kein Unterschied.

## 0.3.7 (2026-12-24)

- **Ein Tipp auf eine Mitteilung öffnet am iPhone und iPad jetzt den Alarm**, auch wenn Vink schon läuft. Bisher kam Vink dann nur nach vorn und zeigte, was zuletzt offen war: iOS sagte niemandem, dass jemand getippt hatte ([WebKit 268797](https://bugs.webkit.org/show_bug.cgi?id=268797)). Jetzt nennt die Mitteilung ihr Ziel, und iOS öffnet es selbst (ab iOS 18.4).
- Lag Vink stundenlang im Hintergrund, lässt iOS das Ziel manchmal trotzdem fallen. Dann bietet Vink die Mitteilung unten an: „Zuletzt gemeldet: …“, mit „Ansehen“.
- **Mit der Entwarnung geht die alte Mitteilung weg.** Gedacht war das immer so, aber iOS ließ „Batterien schwach“ neben „Behoben: Batterien schwach“ liegen. Auch eine Erinnerung ersetzt jetzt die vorige. Feuert von derselben Alarmart noch etwas anderes, bleibt dessen Mitteilung.
- Wacht das Netz erst nach der App auf, versucht es die Seite „Keine Verbindung“ in den ersten Sekunden öfter.
- Beim Update: Vink am iPhone einmal ganz schließen und neu öffnen, sonst gilt noch der alte Weg.

## 0.3.6 (2026-12-24)

- Wer Vink vom Home-Bildschirm öffnet und einem Link nach Pleje, Home Assistant, Grafana, vmalert oder Prometheus folgt, landet jetzt in Safari. Bisher ging ein Fenster innerhalb von Vink auf, in dem man nicht angemeldet war. Das gilt ab iOS 17 und für Adressen mit `https`, im Browser ändert sich nichts.

## 0.3.5 (2026-12-24)

Ein Durchgang gegen Fehler, mit nachgebauten Störungen und Proben im Browser.
Neue Funktionen gibt es keine.

**Alarme, die nicht ankamen**

- Riss die Verbindung zum Push-Dienst mitten in seiner Antwort ab, wartete Vink für immer, und bis zum Neustart kam kein weiterer Alarm. Jetzt gilt er nach acht Sekunden als verstummt.
- Waren Push-Dienst und Ersatzweg zugleich nicht zu erreichen, galt der Alarm trotzdem als gemeldet. Jetzt holt Vink ihn nach. Ein verbundener Alertmanager bekommt dafür 503 und versucht es von selbst noch einmal.
- Ein sehr langer Alarmtext überschritt die Grenze des Push-Dienstes und kam nirgends an. Vink kürzt ihn jetzt.
- Bei 429, 5xx oder einem Abriss versucht Vink es gleich noch einmal. Antwortet ein Ziel gar nicht, hält es die übrigen Alarme weniger lange auf.
- Ein vertippter VAPID-Kontakt oder ein Nullzeichen in einem Label ließ jeden Alarm scheitern.

**Falsche Entwarnungen**

- Nach einem Neustart von Alertmanager ist seine Liste erst leer. Vink meldete dann „behoben“ für alles, was noch brannte. Jetzt wartet es, bis Alertmanager zehn Minuten läuft.
- Kamen Webhook und Abgleich zugleich, konnte Behobenes wieder aufleben oder Neues verschwinden.
- Nannte Grafana bei der Entwarnung einen anderen Beginn, feuerte der Alarm für immer weiter.
- Dienten Schlüssel für Grafana und eigene Apps zugleich, entwarnte die App die Alarme von Grafana.
- Meldeten zwei Quellen einen Alarm mit demselben Namen, ersetzte die Entwarnung der einen auf dem Handy den Alarm der anderen.

**Stumm und laut**

- „Nur kritische, mit Entwarnung“ bekam nie eine Entwarnung.
- „Bis morgen, 8 Uhr“ galt am Abend vor der Sommerzeit einen Tag zu lang.
- Eine Wartung „außer Kritischem“ verschluckte `CRITICAL`, wenn sonst alle `critical` schreiben.
- Ein abgebrochener Wisch schaltete einen Alarm stumm, zweimal Tippen legte zwei Schaltungen an.

**In der App**

- „Alles ruhig“ blieb stehen, wenn Vink neu gestartet war, das VPN fehlte oder iOS die App eingefroren hatte. Jetzt verbindet sich die Seite selbst wieder, und solange das nicht geht, steht es da.
- Nach der Anmeldung mit Passwort kam bis zum nächsten Laden nichts live an.
- Mitteilungen stehen nur dann auf „an“, wenn Vink das Gerät wirklich kennt.
- Fehlt das Netz, bleibt die Seite stehen, statt der Fehlerseite zu weichen. Kommt das Abmelden nicht an, bleibt alles, wie es war.
- Eine erst geplante Wartung steht am Alarm nicht mehr als „stumm“.

Dazu Schutz-Kopfzeilen auf jeder Antwort, und Einladungen und Links werden geprüft, bevor das teure Verschlüsseln des Passworts beginnt.

**Beim Update:** Meldet eine Regel gescheiterte Zustellungen von Alertmanager
(`alertmanager_notifications_failed_total`), schlägt sie jetzt auch an, wenn
Vink niemanden erreicht hat.

## 0.3.4 (2026-12-23)

- Auf „Aktiv“ und „Stumm“ gleitet alles weich nach, wenn ein Alarm behoben, stummgeschaltet oder aufgehoben wird. Bisher sprangen die Gruppen darunter, und eine ganze Gruppe verschwand schlagartig.

## 0.3.3 (2026-12-22)

- Trennt man Pleje genau dann, wenn sich eine Seite neu anmeldet, kennen sich danach beide oder keiner. In seltenen Fällen hielt Pleje die Verbindung bisher weiter für bestehend.

## 0.3.2 (2026-12-22)

Nachgebessert rund um Konten und Schlüssel. Zu sehen ist davon nichts.

- Sitzungen stehen nur noch als Prüfsumme in der Datenbank. Wer sie oder eine Sicherung liest, ist damit nicht mehr angemeldet.
- Entfernten sich zwei Personen im selben Moment gegenseitig, blieb niemand übrig. Jetzt gewinnt eine.
- Beim Ändern des Passworts gilt dieselbe Bremse wie beim Anmelden, und ein offener Link zum neuen Passwort verfällt.
- Antwortet die Datenbank nicht, zählt das nicht mehr als falsches Passwort.
- Offene Ereignisströme enden mit ihrem Schlüssel oder ihrer Sitzung. Bisher hörte ein widerrufener Schlüssel weiter mit, bis die Verbindung abriss.

**Beim Update** bleiben alle angemeldet. Wer danach auf eine ältere Fassung
zurückgeht, muss sich neu anmelden.

## 0.3.1 (2026-12-22)

Die Verbindung zu Pleje hält jetzt auch, wenn sich beide im selben Moment
melden oder jemand währenddessen trennt.

- Meldeten sich Vink und Pleje zugleich, konnte einer am Ende einen Schlüssel haben, der nicht mehr galt.
- Vermittelt Home Assistant und klappt es nicht gleich, tauscht Vink den geliehenen Schlüssel beim nächsten Versuch. Bisher behielt es ihn für immer.
- Trennt Home Assistant oder ein Skript die Verbindung, erfährt es auch Pleje.
- Pleje darf seine Verbindung mit dem eigenen Schlüssel erneuern. Bisher bekam es 403 und zeigte Vink als „nur in eine Richtung“.
- Ein Link, der keine Webadresse ist, wird nicht mehr gespeichert.

## 0.3.0 (2026-12-22)

- **Pleje verbinden** (Einstellungen › Apps): Am Alarm steht, welche Batterie ein Gerät braucht, ob sie im Vorrat ist und wann sie zuletzt gewechselt wurde, oder welche Aufgabe überfällig ist. „Batterie gewechselt“, „Als erledigt eintragen“ und „Auf die Einkaufsliste“ gehen gleich dort, mit Rückgängig. Zelle und Vorrat stehen auch in der Mitteilung und in „Aktiv“. Umgekehrt kann Pleje Überfälliges als Alarm melden. Vorrat und Einkaufsliste kommen aus Styr ([verbindungen.md](verbindungen.md)).
- **Home Assistant** bekommt eine eigene Integration, dazu Schnittstelle zum Stummschalten, für Wartung und zum Zuhören ([api.md](api.md)).
- Alarme mit der Anmerkung `home_assistant` führen mit einem Tipp dorthin.
- Endet ein stummgeschalteter Alarm, kommt keine Entwarnung mehr, auch ohne Alertmanager.
- „Wartung jetzt“ lässt Alarme über Vink selbst laut, wie eine geplante Wartung schon immer.
- Neue Variable, freiwillig: `EIGENE_ADRESSE`.

## 0.2.0 (2026-12-22)

Die erste Fassung für andere. Vorher lief Vink nur in einem Haushalt.

- **Lokale Konten:** Anmeldung mit Benutzername und Passwort, erstes Konto beim ersten Öffnen, weitere Personen per Einladungslink, Link zum neuen Passwort. OpenID Connect geht weiter, allein oder daneben, mit Regeln, wer ein Konto bekommt.
- **Quellen in der App verbinden** (Einstellungen › Quellen): Alertmanager, Regeln aus vmalert oder Prometheus, Messwerte, Ersatzweg. Vink prüft beim Verbinden, ob dort das Richtige antwortet. Alles ist freiwillig.
- **Grafana** als Absender, über einen Contact Point „Webhook“.
- **Eigene Apps und Skripte** melden ihren Stand mit `PUT /api/v1/alarme`; lesen geht mit `GET /api/v1/alarme` und `GET /api/v1/info` ([api.md](api.md)).
- **Schlüssel** für Absender und Programme (Einstellungen › Schlüssel), mit dem fertigen Eintrag zum Kopieren.
- **Stummschalten ohne Alertmanager:** Ist keiner verbunden, führt Vink die Schaltungen selbst.
- **Eigene Bereiche** (Einstellungen › Bereiche) statt fest eingebauter. Ohne eigene ist jede Regelgruppe ein Bereich.
- **`/metrics`** für Prometheus, zusätzlich zum Schicken an `METRIK_URL`.
- Docker-Compose-Datei, die ohne Vorbereitung startet, und Beispiele mit Tailscale und mit kompletter Überwachung.

**Beim Update von 0.1:** Die Migration benennt `benutzer.authentik_sub` in
`oidc_sub` um und läuft von selbst. Umbenannte Variablen:

| Alt | Neu |
|---|---|
| `VMALERT_URL` | `REGELN_URL` |
| `VMALERT_OEFFENTLICH` | `REGELN_OEFFENTLICH` |
| `VM_URL` | `MESSWERTE_URL` |
| `HA_ERSATZ_URL` | `ERSATZ_URL`, dazu `ERSATZ_NAME` |

`ALERTMANAGER_URL`, `REGELN_URL` und `MESSWERTE_URL` haben **keine Vorgabe
mehr**. Wer sich auf `http://alertmanager:9093`, `http://vmalert:8880` oder
`http://victoria-metrics:8428` verlassen hat, trägt sie ein oder verbindet sie
in der App. Sonst fehlen Regeln, Kurven und der Abgleich, ohne dass etwas
einen Fehler meldet.

Neue Konten über OIDC brauchen jetzt eine Einladung; wie bisher geht es mit
`OIDC_ANMELDUNG=alle`. Die Bereiche einmal unter Einstellungen › Bereiche
anlegen.

## 0.1.0 (2026-12-18)

Die erste Fassung für den eigenen Haushalt: Alarme aus Alertmanager per Web
Push, Ansicht, Verlauf, Stummschalten, geplante Wartung, Regeln aus vmalert,
Verlaufskurve, „Schwelle ausprobieren“ und Nachtruhe.
