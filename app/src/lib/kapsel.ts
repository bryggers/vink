/**
 * Wann die Tab-Kapsel am iPhone klein ist: Beim Runterscrollen schrumpft sie auf
 * 84 %, beim Hochscrollen wächst sie zurück. Sie klappt nicht zusammen;
 * alle vier Bereiche bleiben sichtbar und antippbar (tab-bars.md: "Make
 * sure the tab bar is visible").
 *
 * Hier steht nur die Regel, gezeichnet wird in `routes/+layout.svelte`.
 */

/** So weit muss der Finger in eine Richtung, damit sie umschaltet. */
export const SCHWELLE = 12;
/** So nah am Seitenanfang ist sie immer groß. */
export const OBEN = 24;

export type Kapsel = {
	klein: boolean;
	/** Umkehrpunkt: groß die höchste Stelle seither, klein die tiefste. */
	wende: number;
};

/** Anfang einer Seite: groß, gemessen ab der Stelle, an der sie steht. */
export const kapsel_gross = (y: number): Kapsel => ({ klein: false, wende: y });

/**
 * Neuer Zustand nach einem Scrollen. `max` ist die tiefste Stelle der
 * Seite: iOS federt an beiden Enden darüber hinaus und zurück, und dieses
 * Zurückfedern ist kein Hochscrollen.
 */
export function kapsel_rollen(k: Kapsel, y_roh: number, max: number): Kapsel {
	const y = Math.min(Math.max(y_roh, 0), Math.max(max, 0));
	if (y < OBEN) return kapsel_gross(y);
	if (k.klein) {
		return k.wende - y > SCHWELLE ? kapsel_gross(y) : { klein: true, wende: Math.max(k.wende, y) };
	}
	return y - k.wende > SCHWELLE
		? { klein: true, wende: y }
		: { klein: false, wende: Math.min(k.wende, y) };
}
