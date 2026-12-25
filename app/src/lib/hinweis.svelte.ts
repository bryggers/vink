/**
 * Kurzer Hinweis unten, auf Wunsch mit „Rückgängig“ oder „Ansehen“. Einer auf
 * einmal, ein neuer ersetzt den alten.
 *
 * Seine Zeit läuft nur, solange die App zu sehen ist: Wer tippt und sie gleich
 * weglegt, liest beim Wiederkommen noch, was daraus wurde.
 */
type Tun = () => void | Promise<void>;
/** „Rückgängig“ nimmt zurück, „Ansehen“ führt irgendwohin. */
export type Hinweis = { text: string; rueckgaengig?: Tun; ansehen?: Tun };

export const hinweis = $state<{ aktuell: Hinweis | null }>({ aktuell: null });

/** So viel bleibt ihm nach dem Wiederkommen mindestens, sonst wäre er schon weg, bevor man hinsieht. */
const LESEN_MS = 3000;
/** War die App länger weg, ist er überholt. */
const UEBERHOLT_MS = 10 * 60_000;

let uhr: ReturnType<typeof setTimeout> | undefined;
let nr = 0;
let rest = 0;
let seit = 0;
let horcht = false;

const verdeckt = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function weiter() {
	clearTimeout(uhr);
	seit = Date.now();
	if (!verdeckt()) uhr = setTimeout(hinweis_weg, rest);
}

function horchen() {
	if (horcht || typeof document === 'undefined') return;
	horcht = true;
	document.addEventListener?.('visibilitychange', () => {
		if (!hinweis.aktuell) return;
		if (verdeckt()) {
			clearTimeout(uhr);
			rest -= Date.now() - seit;
			seit = Date.now();
		} else if (Date.now() - seit > UEBERHOLT_MS) hinweis_weg();
		else {
			rest = Math.max(rest, LESEN_MS);
			weiter();
		}
	});
}

/** Zeigt den Hinweis; mit Knopf länger, damit man ihn erwischt. */
export function hinweis_zeigen(h: Hinweis, ms = h.ansehen ? 10_000 : h.rueckgaengig ? 6000 : 3000): void {
	horchen();
	nr++;
	hinweis.aktuell = h;
	rest = ms;
	weiter();
}

/** Dasselbe für einen, der vorzeitig wieder gehen kann. Was zurückkommt, nimmt genau diesen weg, nicht einen, der inzwischen dasteht. */
export function hinweis_abnehmbar(...was: Parameters<typeof hinweis_zeigen>): () => void {
	hinweis_zeigen(...was);
	const dieser = nr;
	return () => void (dieser === nr && hinweis_weg());
}

export function hinweis_weg() {
	clearTimeout(uhr);
	hinweis.aktuell = null;
}
