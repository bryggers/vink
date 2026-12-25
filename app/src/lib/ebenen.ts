/**
 * Wie tief eine Seite liegt, danach richtet sich, wohin es schiebt (uebergang.ts): die
 * Bereiche oben, Alarm, Einstellungen und ein Regel-Bereich darunter, eine Regel und die
 * Seiten der Einstellungen noch tiefer.
 */
export const ort = (u: URL) => u.pathname;

export function ebene(pfad: string): number {
	if (/^\/(regeln\/regel|einstellungen)\/./.test(pfad)) return 3;
	if (/^\/(regeln\/bereich\/|alarm\/|einstellungen)/.test(pfad)) return 2;
	return 1;
}

/** Wechsel in der Tiefe, bei denen sich trotzdem nichts bewegt. */
export const ohne_bewegung = (_von: string, _nach: string) => false;
