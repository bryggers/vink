/**
 * Scheitert ein Formular am Netz statt am Server, bleibt die Seite
 * stehen, und unten steht, was nicht geklappt hat. Ohne das ersetzte
 * SvelteKit die Seite durch die Fehlerseite, und das Getippte wäre weg.
 */
import { hinweis_zeigen } from './hinweis.svelte';

/** Ist Vink da? Ein Proxy davor antwortet auch, wenn es gerade neu startet, dann aber mit 502. */
export const antwortet = (ms = 2000) => fetch('/gesundheit', { cache: 'no-store', signal: AbortSignal.timeout(ms) }).then((r) => r.ok, () => false);

/** Mit `was` („das Konto“) sagt der Hinweis, was offen blieb. */
export function keine_verbindung(was?: string, zustand = 'ist unverändert') {
	hinweis_zeigen({ text: was ? `Keine Verbindung – ${was} ${zustand}.` : 'Keine Verbindung – später noch einmal versuchen.' });
}

/**
 * Lag es an der Verbindung? `TypeError` wirft `fetch` selbst, `netz` setzt
 * `hooks.client.ts` für `use:enhance`.
 */
export const am_netz = (fehler: unknown) =>
	(typeof navigator !== 'undefined' && navigator.onLine === false) ||
	fehler instanceof TypeError ||
	(typeof fehler === 'object' && fehler !== null && (fehler as App.Error).netz === true);
