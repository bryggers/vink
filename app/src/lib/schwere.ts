/**
 * Wie schlimm ein Alarm ist. Vink kennt drei Stufen – kritisch, Warnung,
 * Hinweis – und dazu „behoben“, jede mit Wort, Symbol und Farbe. Farbe nie
 * allein (color.md › Inclusive color): jede Stufe hat ihr eigenes Symbol,
 * das Wort steht im Vorlesetext.
 *
 * Gelesen wird das Label `severity`. Üblich sind critical, warning und
 * info; was andere Regelwerke sonst schreiben (page, error, high, none …),
 * ordnet `normale_schwere()` zu. Unbekanntes gilt als Warnung: lieber
 * einmal zu viel hinsehen.
 */
import type { Symbolname } from './symbole';

export type Schwere = 'critical' | 'warning' | 'info' | 'behoben';

export const SCHWERE: Record<Schwere, { wort: string; mehrzahl: string; symbol: Symbolname; farbe: string }> = {
	critical: { wort: 'Kritisch', mehrzahl: 'Kritisch', symbol: 'kritisch', farbe: 'var(--schwere-kritisch)' },
	warning: { wort: 'Warnung', mehrzahl: 'Warnungen', symbol: 'warnung', farbe: 'var(--schwere-warnung)' },
	info: { wort: 'Hinweis', mehrzahl: 'Hinweise', symbol: 'info', farbe: 'var(--schwere-info)' },
	behoben: { wort: 'Behoben', mehrzahl: 'Behoben', symbol: 'behoben', farbe: 'var(--schwere-behoben)' }
};

const KRITISCH = new Set(['critical', 'crit', 'page', 'emergency', 'emerg', 'fatal', 'disaster', 'high', 'urgent', 'p1', 'sev1']);
const HINWEIS = new Set(['info', 'information', 'informational', 'notice', 'none', 'low', 'debug', 'p4', 'p5', 'sev4', 'sev5']);

/** Das Label `severity` als eine der drei Stufen. */
export function normale_schwere(s: string | null | undefined): 'critical' | 'warning' | 'info' {
	const w = (s ?? '').trim().toLowerCase();
	return KRITISCH.has(w) ? 'critical' : HINWEIS.has(w) ? 'info' : 'warning';
}

/** Für die Anzeige: dazu kommt „behoben“. */
export function schwere(s: string | null | undefined): Schwere {
	return s === 'behoben' ? 'behoben' : normale_schwere(s);
}

/**
 * Alles, was `normale_schwere()` kritisch nennt, als regulärer Ausdruck, für den
 * Abgleicher „außer Kritischem“ einer Stummschaltung. Jede Schreibweise steht
 * darin, nicht nur die von heute: Meldet sich in einer Wartung zum ersten Mal ein
 * „CRITICAL“, soll es laut sein. Ohne `(?i)`: Das kennt Alertmanager (RE2), aber
 * nicht jeder Browser, und Vink prüft damit auch selbst.
 */
export const KRITISCH_REGEX = `\\s*(${[...KRITISCH].map((w) => w.replace(/[a-z]/g, (b) => `[${b.toUpperCase()}${b}]`)).join('|')})\\s*`;
