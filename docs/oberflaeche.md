# Oberfläche

Vink folgt den Human Interface Guidelines (HIG) von Apple: große Titel,
gruppierte Listen mit Einzug, eine schwebende Tab-Kapsel am iPhone, ab
768 × 500 pt eine feste Seitenleiste. Farben, Größen und Abstände stehen als
Variablen in `app/src/app.css`, jede Farbe hell und dunkel. Namen wie
`tab-bars.md` in Kommentaren meinen die gleichnamige Seite der HIG.

## Ansichten

| Ansicht | Inhalt |
|---|---|
| Aktiv | Nach Alarmname gruppiert, das Schlimmste zuerst; darunter „Stummgeschaltet“ und „Kürzlich behoben“ (3 Stunden). Bänder für eine laufende oder nahe Wartung und für „Alertmanager antwortet nicht“. Ist nichts aktiv: Gruß, „Ruhig seit“, „Ohne kritischen Alarm“. Vor dem ersten Alarm: erste Schritte |
| Alarm | Beschreibung, was Pleje dazu weiß (Batterie oder Aufgabe), Verlaufskurve, seit wann, Häufigkeit in 30 Tagen, Stummschalten, Labels, Verweise, frühere Male. Oben rechts Teilen |
| Verlauf | Segmente Alarme und Mitteilungen, nach Tagen, mit Suche, Filter nach Schwere und „Alarme je Tag“. Bei Mitteilungen der Weg: „An 2 Geräte“, Ersatzweg, still, stummgeschaltet, nicht zugestellt |
| Stumm | „Wartung jetzt“, „Wartung planen“, darunter Geplantes und Laufendes mit Restzeit |
| Regeln | „Bahnt sich an“, Bereiche mit Zähler, „Am lautesten · 30 Tage“, Suche. Darunter Bereich und Regel. Nur, wenn Regeln verbunden sind |
| Einstellungen | Mitteilungen auf diesem Gerät, eigene Geräte, Quellen, Apps, Schlüssel, Bereiche, Personen, Profil |

Die Einstellungen hängen am Profilbild, nicht an einem Tab: am iPhone als
Blatt, das vom Bild aus herunterfährt, auf breiten Schirmen als Seite.

## Farbe

Der Akzent ist Graphit. Rot, Orange, Blau und Grün sind die Schweren, Indigo
ist alles Stumme (wie der Fokus-Modus von iOS). So tragen nur die Alarme
Farbe. Farbe steht nie allein: Jede Schwere hat ihr eigenes Symbol und steht
als Wort im Vorlesetext.

## Bedienung

- **Wischen:** in „Aktiv“ nach links „1 Std. stumm“, in „Stumm“ nach rechts
  „+1 Std.“ und nach links „Aufheben“. Danach ein Hinweis mit Rückgängig.
  Bis das Ergebnis dasteht, zeigt die Zeile in „Aktiv“ einen Kringel.
  Alles geht auch ohne Wischen: über die Seite des Alarms, die Tastatur und
  das Kontextmenü.
- **Langer Druck** (am Mac Rechtsklick): Kontextmenü mit allen Dauern.
- **Herunterziehen** aktualisiert. Nötig ist es selten, offene Seiten laden
  bei jedem Alarm selbst nach. Antwortet Vink nicht, bleibt alles stehen, und
  nach fünf Sekunden heißt es „Stand unbekannt“.
- **Tasten:** 1 bis 4 oder ⌘1 bis ⌘4 für die Bereiche, `/` und ⌘F für die
  Suche, ctrl ⌘ S für die Seitenleiste.
- **Tabs** springen beim Tippen sofort um. Ein zweiter Tipp führt nach oben
  oder zurück an den Anfang. Der Bereich darunter schiebt sich ein und wieder
  hinaus wie in einer iOS-Navigation.

## Wie es sich anfühlt

Blätter, Zeilen und Seitenwechsel sollen sich verhalten wie in iOS. Dafür gibt es
eigene Bausteine, die Begründung steht im Kopf jeder Datei:

| Baustein | Wofür |
|---|---|
| `lib/zug.ts`, `lib/feder.ts`, `lib/lauf.ts` | ein Finger zieht etwas: ab wann es ein Zug ist, Tempo, Gummiband, Feder auf dem Compositor |
| `lib/dialog.ts`, `lib/blattzug.ts` | wie Blätter kommen, gehen und sich unterwegs greifen lassen |
| `lib/uebergang.ts`, `lib/ebenen.ts` | Schieben zwischen den Ebenen, die Leiste unten bleibt stehen |
| `lib/zurueck.ts`, `lib/verlauf.svelte.ts` | Zurückwischen schließt zuerst das Blatt, „‹ …“ findet die Liste wieder |
| `lib/haptik.ts`, `lib/eingabe.ts` | der spürbare Tipp, die Eingabetaste |
| `lib/seitenwechsel.ts` | ohne Netz steht da, was dort zuletzt stand, oder die App bleibt, wo sie ist |
| `lib/gemeint.ts` | ein Tipp gilt dem, worauf der Finger aufsetzte, nicht dem, was inzwischen dort steht |
| `lib/neue_fassung.ts` | nach einem Update lädt der nächste Wechsel ganz neu |

Was man dabei leicht wieder kaputtmacht:

- **Haptik** gibt iOS seit 26.5 nur, wenn der Finger selbst ein Label trifft, zu
  dem ein `<input switch>` gehört. Aus Code ausgelöst bleibt es stumm. Der
  Schalter muss im Label liegen, sonst tut der Knopf mit VoiceOver nichts. Und
  das Label muss den Tipp überleben: Baut ihn jemand im selben Augenblick neu,
  ist nichts zu spüren.
- **Blätter haben `overflow: clip`,** nicht `hidden`: Sonst rollt Safari den
  Dialog zum Knopf mit dem Fokus, während das Blatt noch draußen ist, und alles
  kommt zu hoch herein.
- **`invalidate` nie von Hand,** sondern über `lib/nachladen.ts`: Ohne Netz
  ersetzt SvelteKit sonst die Seite durch die Fehlerseite.
- **Nach dem Warten** nichts mehr aus den Daten der Seite lesen: Sie gehören
  dann vielleicht schon zu einem anderen Alarm.
- **Startbilder** im Kopf der Seite ohne `device-height`
  ([WebKit 326500](https://bugs.webkit.org/show_bug.cgi?id=326500)).

## Entscheidungen

- **Verschluckt iOS den Tipp auf eine Mitteilung, springt Vink nicht von selbst.**
  Angetippt und weggewischt sieht für die App gleich aus. Sie fragt deshalb
  unten nach (`lib/angetippt.ts`), statt jemanden auf eine Seite zu schicken,
  die niemand wollte.
- **Links in andere Apps gehen vom Home-Bildschirm aus an Safari**
  (`onclick={nach_safari}`, `lib/nach_safari.ts`). iOS öffnete sie sonst in einem
  Fenster innerhalb von Vink, ohne die Anmeldung aus Safari. Direkt in eine andere
  App vom Home-Bildschirm führt in iOS kein Link.
- **Kein Zähler am Tab „Stumm“.** Plaketten sind für das, was Aufmerksamkeit
  verlangt.
- **Kritisches bleibt in einer Wartung laut**, solange es niemand ausdrücklich
  mit abschaltet. „Wartung jetzt“ bietet das gar nicht erst an.
- **Eine Wartung dauert höchstens sieben Tage** und beginnt höchstens 30 Tage
  im Voraus. Was länger stumm sein soll, ist eine Regel, die geändert gehört.
- **Das Band „Keine Live-Verbindung“ kommt erst nach fünf Sekunden**, sonst
  blitzte es bei jeder Rückkehr aus dem Hintergrund auf.
- **„Alles ruhig“ braucht einen Beleg.** Nach dem Aufwachen steht dort „Prüfe
  Alarme …“, bis der Server geantwortet hat, und nach fünf Sekunden ohne Antwort
  „Stand unbekannt“ mit „Erneut versuchen“. Dasselbe gilt für die Zahl der Alarme
  darüber und für „Alle 82 Regeln ruhig“. Alarme, die schon bekannt sind, bleiben
  stehen, und an derselben Stelle ist immer gleich viel Platz: Nichts springt.
- **Ein stummer kritischer Alarm ist nicht „Alles ruhig“.** Dann steht oben
  „1 kritischer Alarm aktiv, stummgeschaltet.“ und gleich darunter die Liste, ohne
  Haken und ohne „Ruhig seit“. Stumme Warnungen ändern nichts daran, sonst stünde
  „Alles ruhig“ bei einem dauerhaft stummen Funkgerät nie mehr da. Die Zeile braucht
  denselben Beleg wie „Alles ruhig“, denn sie sagt auch, dass sonst nichts aktiv ist.
  Die Zahl am Tab und am App-Symbol zählt nur, was laut ist (`lib/aktiv.ts`).
- **Bleibt eine Antwort aus**, sagt Vink nach neun Sekunden, dass es unklar ist, und
  zeigt an der Zeile, was gilt. Von selbst schickt es nichts noch einmal.
- **„Rückgängig“ gibt es nur, wenn der eigene Tipp etwas geändert hat.** War der
  Alarm schon stumm, steht nur da, bis wann. Hat inzwischen jemand etwas daran
  geändert, bleibt das, und Vink sagt es.
- **Ein Blatt gehört zu dem, wofür es aufging.** Führt eine Mitteilung die Seite
  zu einem anderen Alarm, schließt es sich, und ein Tipp darin tut nichts mehr
  (`lib/nur_fuer.svelte.ts`).
- **Was nachkommt, hat seinen Platz schon.** Kurve und Pleje-Karte am Alarm
  blenden sich in einen freien Rahmen ein. Kommt doch keine, klappt er zu.
- **Ab fünf Alarmen klappt eine Gruppe auf drei ein.**
- **Beschreibungen mit Vorlagen** (`{{ $labels… }}`) zeigt die Seite einer
  Regel nicht; die gefüllten Texte stehen an den einzelnen Alarmen.
- **Was Pleje weiß, steht gleich unter der Beschreibung**, vor der Kurve: Es
  ist die Antwort auf „und jetzt?“. Eingetragen wird ohne Rückfrage, dafür mit
  Rückgängig. Danach verschwindet der Knopf für diesen Tag.
- **Eine Quelle wird erst gesichert, wenn drüben das Richtige antwortet.**
  Sonst steht im Blatt, woran es liegt. Tokens kommen nie zurück in den
  Browser.
- **Fertige Einträge statt einer Anleitung:** Beim Anlegen eines Schlüssels
  steht der Eintrag für Alertmanager, Grafana oder ein Skript gleich mit
  Adresse und Schlüssel da.

## Wörter

- **Ein Alarm ist „aktiv“**, wie der Bereich, in dem er steht. „Feuern“ sagt
  Prometheus. In der Datenbank, im Code und in der [Schnittstelle](api.md) heißt
  der Zustand trotzdem `feuert`, dort lesen ihn andere Programme.
- **„Löschen“**, wenn es danach weg ist (Bereich, Foto), **„entfernen“**, wenn es
  nur aus einer Liste geht (Person, sie lässt sich zurückholen).
- **Immer derselbe Wortlaut:** „Erneut versuchen“, „Einen Moment …“, „… gibt es
  nicht mehr.“, ohne Netz „Keine Verbindung zu Vink.“ und, wenn nur die Antwort
  ausbleibt, „Vink antwortet nicht. Ob es ankam, ist noch unklar.“
- **Personen stehen mit ihrem Namen da**, nicht mit dem Benutzernamen. Der steht
  nur in der Stummschaltung selbst.
- **Zahl und Einheit bleiben in einer Zeile**, und keine beginnt mit dem Punkt
  zwischen zwei Angaben. Dafür sorgt ein geschütztes Leerzeichen, bei eigenen
  Texten dort, wo sie entstehen, bei Beschreibungen aus einem Alarm beim Anzeigen
  (`lib/umbruch.ts`). In Mitteilungen, in der Schnittstelle, in der Suche und in
  geteilten Texten steht ein gewöhnliches, dort vergleicht sie vielleicht jemand.

## Barrierefreiheit

Dynamic Type auf iPhone und iPad, erhöhter Kontrast, reduzierte Bewegung und
reduzierte Transparenz gelten überall. Kurven und Streifen sind für VoiceOver
ein Bild mit einer Zusammenfassung in Worten. Schrift hat mindestens 4,5:1
Kontrast, auch auf grauen Flächen.

## Symbole und Startbilder

- `app/werkzeuge/symbole.ts` holt die Symbole aus Framework7 Icons und
  schreibt `src/lib/symbole.ts`. Ein neues Symbol wird dort eingetragen,
  nicht als eigenes `<svg>` in einer Seite.
- `app/werkzeuge/symbol-erzeugen.sh` macht aus `static/symbol.svg` die PNGs,
  `startbilder-erzeugen.py` die Startbilder für iPhone und iPad.
