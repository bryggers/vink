/**
 * Sagt nach einer Suche oder einem Filter, wie viel übrig bleibt. Beim Tippen erst, wenn eine Pause ist:
 * Sonst spräche es nach jedem Buchstaben dazwischen. Was von selbst dazukommt, unterbricht niemanden.
 */
import { untrack } from 'svelte';
import { ansagen } from './ansage';

const PAUSE_MS = 600;

/** `frage`: wonach gesucht wird, leer heißt nach nichts. Beim Aufbau einer Komponente aufrufen. */
export function treffer_ansagen(frage: () => string, satz: () => string): void {
	let davor = untrack(frage);
	$effect(() => {
		const jetzt = frage();
		if (jetzt === davor) return;
		const uhr = setTimeout(() => {
			davor = jetzt;
			if (jetzt) ansagen(satz);
		}, PAUSE_MS);
		return () => clearTimeout(uhr);
	});
}
