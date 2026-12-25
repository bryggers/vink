/**
 * Wie lange etwas her ist, auch wenn die App eingefroren war oder jemand die Uhr
 * stellt. Beide Uhren des Geräts haben eine Schwäche: Die Tageszeit springt,
 * wenn sie gestellt wird. `performance.now()` lässt sich nicht stellen, bleibt
 * am iPhone aber stehen, solange es schläft.
 */
export type Moment = { uhr: number; lauf: number };

export const moment = (): Moment => ({ uhr: Date.now(), lauf: performance.now() });

/** Millisekunden seit `m`, im Zweifel zu viele. Ging die Uhr seitdem zurück, weiß es niemand: Dann war es lange. */
export function seit(m: Moment): number {
	const uhr = Date.now() - m.uhr;
	return uhr < 0 ? Infinity : Math.max(uhr, wach_seit(m));
}

/** Dasselbe ohne die Zeit, die das Gerät schlief. Springt nie. */
export const wach_seit = (m: Moment) => performance.now() - m.lauf;
