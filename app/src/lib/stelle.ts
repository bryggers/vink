/**
 * Hält die Stelle eines Knopfs noch einen Augenblick fest, wenn er geht.
 *
 * Wer doppelt auf „Rückgängig“ tippt oder es knapp verpasst, trifft sonst, was darunter zum Vorschein
 * kommt, und öffnet, hakt ab oder schaltet, was niemand meinte. Gleich im ersten Augenblick: Was noch
 * hinausgleitet, macht Svelte `inert`, und für den Finger ist es dann schon weg.
 *
 * Weiß nichts von der App darum herum.
 */

/** Länger liegen die beiden Hälften eines Doppeltipps nicht auseinander, und so lange braucht ein Finger, der schon unterwegs war. */
const HAELT_MS = 500;
/** Der zweite Tipp landet nie genau auf dem ersten. */
const RAND_PX = 12;

/** Vor der Änderung aufrufen, danach steht der Knopf nicht mehr da. `ueber`: worin er liegt, damit der Platz so weit oben liegt wie er. */
export function stelle_halten(knopf: Element | null | undefined, ueber: Element = document.body): void {
	const r = knopf?.getBoundingClientRect();
	if (!r?.width) return;
	const platz = document.createElement('div');
	platz.setAttribute('aria-hidden', 'true');
	Object.assign(platz.style, {
		position: 'fixed',
		left: `${r.left - RAND_PX}px`,
		top: `${r.top - RAND_PX}px`,
		width: `${r.width + 2 * RAND_PX}px`,
		height: `${r.height + 2 * RAND_PX}px`,
		pointerEvents: 'auto',
		// Sonst läge eine Zeile darüber, die selbst einen `z-index` trägt.
		zIndex: '1000',
		webkitTapHighlightColor: 'transparent'
	});
	// Safari am iPhone sucht rund um den Finger nach etwas, das auf Klicks hört. Hörte der Platz nicht selbst darauf, fände es die Zeile daneben.
	platz.addEventListener('click', () => {});
	let uhr: ReturnType<typeof setTimeout> | undefined;
	const halten = () => {
		clearTimeout(uhr);
		uhr = setTimeout(() => platz.remove(), HAELT_MS);
	};
	// Wer noch einmal tippt, ist noch dabei.
	platz.addEventListener('pointerdown', halten);
	halten();
	ueber.append(platz);
}
