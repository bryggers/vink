# Oberfläche

Vink folgt den Human Interface Guidelines (HIG) von Apple: große Titel,
gruppierte Listen mit Einzug, eine schwebende Tab-Kapsel am iPhone, ab
768 × 500 pt eine feste Seitenleiste. Farben, Größen und Abstände stehen als
Variablen in `app/src/app.css`, jede Farbe hell und dunkel. Namen wie
`tab-bars.md` in Kommentaren meinen die gleichnamige Seite der HIG.

## Ansichten

| Ansicht | Inhalt |
|---|---|
| Aktiv | Nach Alarmname gruppiert, das Schlimmste zuerst; darunter „Stummgeschaltet“ und „Kürzlich behoben“ (3 Stunden). Bänder für eine laufende oder nahe Wartung, für „Alertmanager antwortet nicht“, für eine Meldung mit ungültigem Schlüssel (einen Tag lang) und dafür, dass ein verbundener Alertmanager noch nie einen Alarm geschickt hat. Ist nichts aktiv: Gruß, „Ruhig seit“, „Ohne kritischen Alarm“. Vor dem ersten Alarm: erste Schritte |
| Alarm | Beschreibung, was Pleje dazu weiß (Batterie oder Aufgabe), Verlaufskurve, seit wann, Häufigkeit in 30 Tagen, Stummschalten, Labels, Verweise, frühere Male. Oben rechts Teilen |
| Verlauf | Segmente Alarme und Mitteilungen, nach Tagen, mit Suche, Filter nach Schwere und „Alarme je Tag“. Ältere kommen beim Rollen nach, gesucht wird immer in allen 30 Tagen. Bei Mitteilungen der Weg: „An 2 Geräte“, Ersatzweg, still, stummgeschaltet, nicht zugestellt |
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

Hauptknöpfe tragen weiße Schrift auf kräftigem Graphit, auch im Dunkeln.
Bei erhöhtem Kontrast im Dunkeln kehrt sich das um. Wartende Knöpfe sind
grau. In der Zeile ist eine Kapsel 34 Punkte hoch und mindestens 44 hoch
treffbar. Ring und Kalender unter „Stumm“ wachsen mit der Schrift von
29 auf höchstens 52 Punkte.

## Bedienung

- **Wischen:** in „Aktiv“ nach links „1 Std. stumm“, in „Stumm“ nach rechts
  „+1 Std.“ und nach links „Aufheben“. Danach ein Hinweis mit Rückgängig.
  Bis das Ergebnis dasteht, zeigt die Zeile in „Aktiv“ einen Kringel.
  Alles geht auch ohne Wischen: über die Seite des Alarms, die Tastatur und
  das Kontextmenü.
- **Langer Druck** (am Mac Rechtsklick): Kontextmenü mit allen Dauern.
  Beim Drücken und Ziehen verschwinden beide Linien am gewählten Eintrag.
  Ein Ring zeigt den Tastaturfokus im Umschalter.
- **Herunterziehen** aktualisiert. Nötig ist es selten, offene Seiten laden
  bei jedem Alarm selbst nach. Antwortet Vink nicht, bleibt alles stehen, und
  nach fünf Sekunden heißt es „Stand unbekannt“.
- **Tasten:** 1 bis 4 oder ⌘1 bis ⌘4 für die Bereiche, `/` und ⌘F für die
  Suche, ctrl ⌘ S für die Seitenleiste. Mit Tab, ⌘F oder Strg+F bekommt die
  ganze Suche einen Ring. Ist ein Blatt offen, sucht ⌘F nur darin.
- Bei reduzierter Bewegung bleiben die Zeichen der Leiste beim Drücken gleich groß.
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
| `lib/zurueck.ts`, `lib/verlauf.svelte.ts` | Zurückwischen schließt zuerst das Blatt, „‹ …“ findet die Liste wieder. Führt eine Mitteilung woandershin, gehen vorher alle Blätter zu |
| `lib/nachschub.svelte.ts`, `ListenEnde.svelte` | eine lange Liste kommt beim Rollen nach. Wer zurückkommt, findet sie so lang vor, wie sie war, und Frisches holt sie in einem Zug |
| `lib/haptik.ts`, `lib/eingabe.ts` | der spürbare Tipp, die Eingabetaste |
| `lib/seitenwechsel.ts` | ohne Netz steht da, was dort zuletzt stand, oder die App bleibt, wo sie ist |
| `lib/gemeint.ts` | ein Tipp gilt dem, worauf der Finger aufsetzte, nicht dem, was inzwischen dort steht |
| `lib/tippen.ts`, `lib/stelle.ts` | der zweite Tipp eines Doppeltipps: „Wirklich löschen?“ und Rotes im Aktionsblatt gelten erst, wenn man die Frage lesen konnte, und wo eben noch „Rückgängig“ stand, gilt eine halbe Sekunde lang nichts |
| `lib/doppelklick.ts` | ein Doppelklick gilt dem, was der erste Klick traf, und eine gehaltene Taste drückt einmal |
| `lib/fallen.ts`, `lib/frist.ts` | eine Datei, die ins Fenster fällt, ersetzt die App nicht. Ein Formular wartet höchstens 15 Sekunden auf Antwort |
| `lib/neue_fassung.ts` | nach einem Update lädt der nächste Wechsel ganz neu |
| `lib/lage_ansage.svelte.ts`, `lib/ansage.ts`, `lib/fokus.ts`, `lib/vorlesen.ts` | VoiceOver, siehe [unten](#voiceover) |

Was man dabei leicht wieder kaputtmacht:

- **Ein Datumsfeld am Mac** meldet in Chromium jede Ziffer, erst das Jahr 2, dann 20. Safari meldet es erst mit Enter oder
  wenn das Feld den Fokus verliert, also auch mit dem Klick auf „Abbrechen“.
- **Haptik** gibt iOS seit 26.5 nur, wenn der Finger selbst ein Label trifft, zu
  dem ein `<input switch>` gehört. Aus Code ausgelöst bleibt es stumm. Der
  Schalter muss im Label liegen, sonst tut der Knopf mit VoiceOver nichts. Und
  das Label muss den Tipp überleben: Baut ihn jemand im selben Augenblick neu,
  ist nichts zu spüren.
- **Blätter haben `overflow: clip`,** nicht `hidden`: Sonst rollt Safari den
  Dialog zum Knopf mit dem Fokus, während das Blatt noch draußen ist, und alles
  kommt zu hoch herein.
- **`invalidate` nie von Hand,** sondern über `lib/nachladen.ts`, nach einer
  Änderung in den Einstellungen `aktualisieren()`: Ohne Netz ersetzt SvelteKit
  sonst die ganze Seite, samt dem Schlüssel, der nur einmal dasteht. Und geht
  dabei ein Blatt zu, verwirft es das Geholte und meldet trotzdem, es sei fertig.
- **Legt etwas Neues an und die Antwort bleibt aus** (`unklar`), gilt der Knopf erst wieder,
  wenn die Liste neu dasteht. Sonst legt der zweite Tipp dasselbe noch einmal an.
- **Eine späte Antwort gehört zu dem Blatt, aus dem sie kam** (`lib/oeffnung.ts`). Vielleicht
  ist inzwischen das nächste offen.
- **Nach dem Warten** nichts mehr aus den Daten der Seite lesen: Sie gehören
  dann vielleicht schon zu einem anderen Alarm.
- **Startbilder** im Kopf der Seite ohne `device-height`
  ([WebKit 326500](https://bugs.webkit.org/show_bug.cgi?id=326500)).

## Entscheidungen

- **Der Titel eines Bereichs steht auf der Höhe des Profilbilds,** auf
  Unterseiten unter „‹ …“ (`Seite.svelte`). Links oben steht in den Bereichen
  deshalb kein Knopf. Passt der Titel nicht neben die Knöpfe, steht er darunter.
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
  darüber, für „Alle 82 Regeln ruhig“ und für jeden Bereich darunter: „4 ruhig“ wird so
  lange zu „4 Regeln“. Alarme, die schon bekannt sind, bleiben
  stehen, und an derselben Stelle ist immer gleich viel Platz: Nichts springt.
- **Ein stummer kritischer Alarm ist nicht „Alles ruhig“.** Dann steht oben
  „1 kritischer Alarm aktiv, stummgeschaltet.“ und gleich darunter die Liste, ohne
  Haken und ohne „Ruhig seit“. Stumme Warnungen ändern nichts daran, sonst stünde
  „Alles ruhig“ bei einem dauerhaft stummen Funkgerät nie mehr da. Die Zeile braucht
  denselben Beleg wie „Alles ruhig“, denn sie sagt auch, dass sonst nichts aktiv ist.
  Die Zahl am Tab und am App-Symbol zählt nur, was laut ist (`lib/aktiv.ts`).
- **In den ersten zehn Minuten nach einem Start von Alertmanager** steht unter „Aktiv“ ein
  Band mit dem Grund und „Stand unbekannt“ ohne Knopf. Noch einmal zu fragen brächte nichts.
  Dasselbe, solange die Quelle der Regeln nicht antwortet: Dann prüft vielleicht niemand mehr,
  ob etwas los ist.
- **Bleibt eine Antwort aus**, sagt Vink nach neun Sekunden, dass es unklar ist, und
  zeigt an der Zeile, was gilt. Von selbst schickt es nichts noch einmal. Wirkt der Tipp
  doch noch, steht es kurz darauf da.
- **„Rückgängig“ gibt es nur, wenn der eigene Tipp etwas geändert hat.** War der
  Alarm schon stumm, steht nur da, bis wann. Hat inzwischen jemand etwas daran
  geändert, bleibt das, und Vink sagt es.
- **Aufheben verspricht nur, was stimmt.** Hat Ben denselben Alarm auch stummgeschaltet,
  heißt es nach Annas „Aufheben“ nicht „meldet sich wieder“, sondern „Stummschaltung für …
  aufgehoben“. „Aufheben“ gilt sofort, am Alarm, an der Regel und unter
  „Stumm“. Das gilt auch für „Absagen“ bei einer geplanten Wartung.
  „Rückgängig“ stellt die Schaltung bis zum bisherigen Ende wieder her,
  auch auf einer anderen Seite oder wenn der Alarm inzwischen vorbei ist.
  Ein Doppeltipp zählt nur einmal, auch wenn die Antwort sofort kommt.
- **Einer von mehreren heißt wie sein Gerät.** Stehen unter einer Überschrift mehrere Alarme
  und jemand schaltet einen davon stumm, heißt es „Fensterkontakt Bad“ stumm bis 16:20. Mit
  der Überschrift läse es sich, als wären alle stumm. Den Namen nimmt Vink aus der Zeile des
  Alarms, sonst aus einem Label für Gerätenamen (`benannt` in `lib/alarm.ts`). Steht er
  nirgends, bleibt es bei der Überschrift.
- **Unter „Stumm“ steht dieselbe Zeile wie auf „Aktiv“,** gekürzt auf zwei, bei großer Schrift
  ganz. Ist der Alarm vorbei, steht „Zuletzt:“ davor, denn „Der Strom ist weg“ stimmt dann
  nicht mehr. Labels sagen oft nur dem Programm etwas, das sie schreibt. Sie stehen dort nur,
  wenn die Schaltung mehr als einen Alarm meint, ein anderer derselben Regel bis auf den Messwert
  dasselbe sagt, der Alarm keine Beschreibung hat oder Vink ihn nicht kennt.
- **„Regel stummschalten“ nimmt Kritisches aus,** wenn die Regel keine feste Schwere nennt.
  Es ganz stumm zu schalten ist ein eigener Knopf darunter, und beide sagen vorher, welche
  Regeln es sonst noch trifft.
- **Im Blatt „Wartung planen“ bleiben die Bereiche, wie sie beim Öffnen waren.** Ändert
  sie jemand in der Zwischenzeit, sagt Vink es beim Planen und zeigt erst dann die neuen.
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
- **Home Assistant** zeigt beim Vergleich der sechsstelligen Zahl dieselben
  Schalter wie unter „Schlüssel“. Anfangs darf es zusätzlich zum Grundzugriff
  nur eigene Alarme melden und beheben. Die Wahl für Kritisches erscheint
  erst mit „Alarme stummschalten“ oder „Wartung starten und beenden“.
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
reduzierte Transparenz gelten überall. Schrift hat mindestens 4,5:1 Kontrast,
auch auf grauen Flächen.

## VoiceOver

Wer nur hört, kann nicht nachsehen, ob es stimmt, und Vink bedient man auch
nachts um halb vier. Deshalb drei Regeln, die `tests/lage_ansage.test.ts` und
`tests/fokus.test.ts` festhalten:

- **Ein neuer kritischer Alarm ist sofort zu hören, einmal, auf jeder Seite:**
  „Kritisch: Internet weg.“, danach seine Beschreibung. Nur das unterbricht, was
  gerade vorgelesen wird. Neue Warnungen und Hinweise stehen da, mehr nicht.
- **Eine Entwarnung ist nur zu hören, wenn sie dasteht und belegt ist.** Gefragt
  wird erst in dem Augenblick, in dem die Stimme spricht. Auf dem Schirm darf
  „Alles ruhig“ stehen bleiben, bis eine Antwort da ist, damit nichts flackert.
  Angesagt wird es dann nicht mehr (`belegt` in `lib/live.svelte.ts`). „Prüfe
  Alarme …“ ist zu hören, wenn es länger als eine Sekunde dauert, „Stand
  unbekannt“ immer, und danach, was herauskam. Entwarnen darf nur
  `lib/lage_ansage.svelte.ts`.
- **Von selbst landet der Fokus nie auf einem Knopf** (`NIE_AUF_KNOEPFE` im
  Rahmen). Geht, worauf er lag, bekommt ihn die nächste Zeile oder die
  Überschrift. Sonst schaltete der nächste Doppeltipp etwas anderes stumm.

Sonst gilt:

- **Ansagen** nur über `ansagen()`. Ein `role="status"`, das erst mit seinem Text
  erscheint, bleibt in Safari stumm, und derselbe Text zweimal auch. Es spricht
  immer das oberste Blatt: Was dahinter liegt, gibt es für die Vorlesestimme
  nicht. Ausnahmen sind `role="alert"` für Fehler und `aria-live` an einem Knopf,
  der nur sein Wort wechselt („Wirklich trennen?“). Beim Ausführen steht es auf
  `off`, sonst läse er seinen alten Namen noch einmal vor.
- **Je Handgriff eine Ansage,** erst der Fokus, dann die Ansage. Was gleich geht
  oder sich ändert, trägt `aria-busy`, so lange wartet `ansagen()`.
- **Eine Zeile ist ein Halt:** `{...EIN_SATZ}`, wenn nichts darin zu drücken ist.
  Der Knopf daneben nennt die Sache: „Aufheben: Fensterkontakt Keller“.
- **Abkürzungen gehen durch `components/Kurz.svelte`.** „9 Min.“ läse die Stimme
  als „neun Min“, „3 Tg.“ als „drei T G“. Zu sehen bleibt die kurze Fassung.
  Steht so etwas mitten in einem Absatz, trägt der `{...EIN_SATZ}`: Sonst verliert
  Safari für die Stimme, was danach kommt.
- **Kurve und Säulen sind je ein Satz:** „Seit 4 Stunden über der Schwelle von
  85 %, zuletzt 91 %.“ (`kurve_satz` in `lib/kurve.ts`). Zahl und Fußtext daneben
  sind dann still.
- **Knöpfe, die während des Sendens ruhen,** bekommen `aria-disabled`, nicht
  `disabled`: Sonst verlieren sie den Fokus, und VoiceOver beginnt wieder oben.
  Der zweite Tipp muss dann im Code abgefangen sein.
- **Die Leiste steht im Dokument nach dem Inhalt.** So liest VoiceOver von oben
  nach unten. Ab 768 px steht sie fest links, der Inhalt hat dort seine eigene
  Spalte. Ein Wischknopf, der
  dasselbe tut wie ein sichtbarer Knopf, ist nur für den Finger (`doppelt` in
  `Wischzeile.svelte`).
- **Namen für Felder** stehen am Feld (`aria-label`). In Blättern macht das
  `feldnamen` in `Formblatt.svelte` von selbst. Einen Namen, den ein Feld selbst
  mitbringt, lässt es stehen.
- **Der Doppeltipp auf das, was ein Blatt öffnet,** zählt 350 ms ab dem ersten
  Aufsetzen (`lib/dialog.ts`). Ein Tastendruck dazwischen hebt ihn auf: Nach
  Escape gilt der erste Tipp auf die Rückfrage.
- **Eine Wischzeile mit Fokus** schließt beim Rollen erst nach zwei Bildern:
  WebKit rollt den Knopf bisweilen erst danach ins Bild. Unter dem Finger
  schließt schon die erste Bewegung der Seite.

## Symbole und Startbilder

- `app/werkzeuge/symbole.ts` holt die Symbole aus Framework7 Icons und
  schreibt `src/lib/symbole.ts`. Ein neues Symbol wird dort eingetragen,
  nicht als eigenes `<svg>` in einer Seite.
- `app/werkzeuge/symbol-erzeugen.sh` macht aus `static/symbol.svg` die PNGs,
  `startbilder-erzeugen.py` die Startbilder für iPhone und iPad.
