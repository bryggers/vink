/**
 * Jeder Bereich merkt sich, wo man war: Wer kurz in einen anderen schaut und zurückkommt,
 * steht wieder auf derselben Seite an derselben Stelle, wie mit jeder Tab-Leiste von iOS.
 * Noch ein Tipp auf denselben Bereich führt an seinen Anfang (routes/+layout.svelte).
 *
 * Nach einer Weile ist es vergessen. Morgens soll niemand auf der Seite von gestern stehen.
 */
const GILT_MS = 10 * 60_000;

type Stand = { href: string; y: number; wann: number };
const zuletzt = new Map<string, Stand>();
/** Dasselbe je Seite, ohne das hinter dem Fragezeichen. */
const gerollt = new Map<string, Stand>();
const pfad_von = (href: string) => href.split('?')[0];
const gilt = (s: Stand | undefined, jetzt: number) => (s && jetzt - s.wann < GILT_MS ? s : null);

/** Vor jedem Wechsel. `href` ohne Basispfad, `bereich` nur, wo die Seite zu einem gehört. */
export function verlasse(bereich: string | undefined, href: string, y = window.scrollY, jetzt = Date.now()) {
	const s = { href, y, wann: jetzt };
	gerollt.set(pfad_von(href), s);
	if (bereich) zuletzt.set(bereich, s);
}

export const wo_war = (bereich: string, jetzt = Date.now()) => gilt(zuletzt.get(bereich), jetzt);

let gesucht: string | null = null;
/** „‹ …“ kann im Verlauf nicht zurück und ist ein gewöhnlicher Verweis: Die Liste soll trotzdem stehen, wo sie war. */
export const zurueck_zur_liste = (href: string) => void (gesucht = pfad_von(href));
/** Geht es gerade an eine gemerkte Stelle? Dann muss eine Liste, die beim Rollen nachkam, gleich so lang sein wie vorher (lib/nachschub.svelte.ts). */
export const kehrt_zurueck = () => gesucht !== null;

/** Nach jedem Wechsel. Wohin gerollt werden soll, `null`: nirgends hin. */
export function wieder_da(href: string, jetzt = Date.now()): number | null {
	const war = gesucht === pfad_von(href);
	gesucht = null;
	return (war && gilt(gerollt.get(pfad_von(href)), jetzt)?.y) || null;
}
