/**
 * Ein Klick gilt nur dem, worauf der Finger kam.
 *
 * Zwischen Aufsetzen und Loslassen kann etwas anderes darunter rücken: die nächste Zeile einer
 * Liste, ein Hinweis mit „Rückgängig“, der nächste Beleg. Safari am iPhone klickt dann von selbst
 * nicht, Chrome unter Android trifft, was beim Loslassen dort liegt, und hakt ab, was niemand meinte.
 *
 * Verglichen wird mit allem, was beim Aufsetzen in Reichweite lag, nicht nur mit dem Getroffenen:
 * Auch wer knapp daneben tippt, trifft den Knopf. Das Nachsehen kostet in Safari ein halbes Bild,
 * deshalb nur dort, wo es gebraucht wird. Einmal im Layout: `onMount(nur_gemeintes)`.
 */
const GRIFF = 'a, button, label, summary, input, select, textarea, [role="button"], [role="menuitem"]';
/** So weit daneben sucht der Browser noch nach etwas zum Antippen. Eng genug gerastert, dass auch ein Verweis im Text nicht dazwischenfällt. */
const NAH_PX = [-28, -14, 0, 14, 28];
/** Liegt der Finger schon auf etwas, meint er kaum das daneben: Die nächste Zeile rückte sonst unter ihn und gälte. */
const DICHT_PX = [-14, 0, 14];

/** Was sich dort antippen lässt. */
function griffe(x: number, y: number): Set<Element> {
	const da = new Set<Element>();
	const raster = document.elementFromPoint(x, y)?.closest(GRIFF) ? DICHT_PX : NAH_PX;
	for (const dx of raster)
		for (const dy of raster)
			for (let e = document.elementFromPoint(x + dx, y + dy)?.closest(GRIFF); e; e = e.parentElement?.closest(GRIFF)) da.add(e);
	return da;
}

export function nur_gemeintes(): () => void {
	// Nur Chrome und seine Verwandten sagen so, wer sie sind.
	if (!('userAgentData' in navigator)) return () => {};
	let in_reichweite: Set<Element> | null = null;
	const runter = (e: PointerEvent) => {
		if (e.isPrimary) in_reichweite = e.pointerType === 'touch' ? griffe(e.clientX, e.clientY) : null;
	};
	const klick = (e: MouseEvent) => {
		const da = in_reichweite;
		in_reichweite = null;
		const ziel = (e.target as Element | null)?.closest?.(GRIFF);
		// Tastatur, VoiceOver und Code klicken ohne Finger (`detail` 0).
		if (!da || !e.detail || !ziel || da.has(ziel)) return;
		e.preventDefault();
		e.stopImmediatePropagation();
	};
	// Gerollt oder gewischt: Dazu kommt kein Klick mehr.
	const abgebrochen = () => void (in_reichweite = null);
	window.addEventListener('pointerdown', runter, true);
	window.addEventListener('pointercancel', abgebrochen, true);
	window.addEventListener('click', klick, true);
	return () => {
		window.removeEventListener('pointerdown', runter, true);
		window.removeEventListener('pointercancel', abgebrochen, true);
		window.removeEventListener('click', klick, true);
	};
}
