/**
 * Ein Doppelklick gilt dem, was der erste Klick getroffen hat (2026-12-27).
 *
 * Verschwindet mit dem ersten eine Zeile, ein Abschnitt oder ein Blatt, liegt
 * unter dem zweiten etwas anderes: Er hakte die nächste Sache ab, buchte auf die
 * nächste Ware oder öffnete ein fremdes Blatt. Deshalb zählt er nur, wenn er
 * noch einmal dasselbe trifft. Der Grund neben einem Blatt zählt dabei mit: Geht
 * mit dem ersten das obere Blatt zu, schlösse der zweite sonst das darunter.
 *
 * Mit der Maus zählt das System selbst, ob es ein Doppelklick war (`detail`).
 * Zwei einfache Klicks sind gemeint, und so sieht es auch aus, wenn VoiceOver
 * am Mac nacheinander zwei Dinge drückt. Beim Finger zählt niemand mit, da
 * entscheiden Zeit und Ort.
 *
 * Für die Tastatur gilt dasselbe: Eine gehaltene Taste drückt einmal.
 * Beides hängt einmal am Fenster (routes/+layout.svelte).
 */

/** Länger liegen die beiden Hälften nicht auseinander. */
const HOECHSTENS_MS = 500;
/** Wer dreimal klickt, ist noch dabei. Danach arbeitet jemand zügig an derselben Stelle weiter, und jeder Klick ist gemeint. */
const LAENGSTENS_MS = 700;
/** Kürzer ist es derselbe Klick: Eine Beschriftung klickt gleich noch ihr Feld. */
const MINDESTENS_MS = 20;
/** Der zweite landet nie genau auf dem ersten. */
const DANEBEN_PX = 12;
/** Ein ungeduldiger Finger auch etwas weiter weg. Die nächste Zeile beginnt erst danach. */
const FLECK_PX = 30;
const BEDIENBAR = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="checkbox"], [role="menuitem"], [role="option"], [role="radio"], [role="switch"]';

/** Zweimal „Zurück“ heißt zwei Ebenen. */
const ZURUECK = '.zurueck, [data-zurueck]';

/** Beschriftung und Feld sind eins, ein Menü und das Blatt, in dem es steht, nicht. */
const eins = (a: Element, b: Element) => a === b || (!a.matches('dialog') && !b.matches('dialog') && (a.contains(b) || b.contains(a)));

/** `gilt_seit`: wann der letzte kam, der gezählt hat. `um`: wann der letzte überhaupt kam. */
let zuletzt: { was: Element; x: number; y: number; gilt_seit: number; um: number } | null = null;
let fleck = true;
let finger = false;

/** Womit jemand drückt. VoiceOver drückt ohne Zeiger. */
export const aufgesetzt = (e: PointerEvent): void => void (finger = e.pointerType !== 'mouse');

/** Liegt der Klick, der gerade läuft, dort, wo der davor lag? Mit der Tastatur immer. */
export const selber_fleck = (): boolean => fleck;

export function doppelklick(e: MouseEvent): void {
	// Enter und Leertaste klicken auch, aber ohne Zeiger.
	if (e.detail === 0) return void (fleck = true);
	const seit = zuletzt ? e.timeStamp - zuletzt.um : Infinity;
	if (seit < MINDESTENS_MS) return;
	const weit = zuletzt ? Math.hypot(e.clientX - zuletzt.x, e.clientY - zuletzt.y) : Infinity;
	fleck = weit < FLECK_PX;
	const ziel = e.target as Element | null;
	const was = ziel?.closest?.(BEDIENBAR) ?? (ziel?.matches?.('dialog') ? ziel : null);
	const noch_einmal = !!zuletzt && !!was && (eins(was, zuletzt.was) || (was.matches(ZURUECK) && zuletzt.was.matches(ZURUECK)));
	const doppelt = (finger || e.detail > 1) && weit < DANEBEN_PX && seit < HOECHSTENS_MS && e.timeStamp - (zuletzt?.gilt_seit ?? 0) < LAENGSTENS_MS;
	if (zuletzt && was && doppelt && !noch_einmal) {
		e.preventDefault();
		e.stopImmediatePropagation();
		zuletzt.um = e.timeStamp;
		return;
	}
	zuletzt = was && { was, x: e.clientX, y: e.clientY, gilt_seit: e.timeStamp, um: e.timeStamp };
}

/** Was die Leertaste drückt. Auf allem anderen rollt sie die Seite. */
const MIT_LEERTASTE = 'button, summary, input[type="checkbox"], input[type="radio"], [role="button"], [role="checkbox"], [role="menuitem"], [role="option"], [role="radio"], [role="slider"], [role="switch"]';

/**
 * Wer Enter etwas zu lange hält, drückte sonst noch einmal, und zwar das, was nach dem ersten Mal dort steht:
 * Aus „Schließen“ ist „Stopp“ geworden. Pfeile und alles, was Text schreibt, dürfen sich wiederholen.
 */
export function gehalten(e: KeyboardEvent): void {
	if (!e.repeat) return;
	const ziel = e.target as Element | null;
	const absatz = !e.metaKey && !e.ctrlKey && !!ziel?.closest?.('textarea, [contenteditable]:not([contenteditable="false"])');
	if (e.key === 'Enter' ? absatz : e.key !== ' ' || !ziel?.matches?.(MIT_LEERTASTE)) return;
	e.preventDefault();
	e.stopImmediatePropagation();
}
