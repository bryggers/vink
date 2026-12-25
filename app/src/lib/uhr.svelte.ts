/**
 * Uhren der offenen Seite. Liegt Vink im Hintergrund, ruhen sie (`live.wach`):
 * Dort sieht niemand hin, und jeder Schlag kostet Strom.
 * Beides aus dem Skript einer Komponente heraus aufrufen.
 */
import { untrack } from 'svelte';
import { live } from './live.svelte';
import { moment, seit, wach_seit } from './vergangen';

/** Alle `ms`, solange Vink wach ist. */
export function alle(ms: number, tun: () => void) {
	$effect(() => {
		if (!live.wach) return;
		const t = setInterval(tun, ms);
		return () => clearInterval(t);
	});
}

/**
 * „Jetzt“ für „seit 5 Min.“: beginnt mit der Zeit des Servers, läuft weiter,
 * auch wenn nichts Neues kommt, und stimmt nach dem Aufwachen sofort. Vom Gerät
 * kommt nur, wie viel Zeit vergangen ist: Geht dessen Uhr falsch, stünde da
 * sonst „Ruhig seit 1 Tag“.
 */
export function laufende_zeit(server: () => string) {
	let ms = $state(untrack(() => Date.parse(server())));
	let gestellt = { ms: untrack(() => ms), ...moment() };
	const stellen = (neu: number) => {
		gestellt = { ms: neu, ...moment() };
		ms = neu;
	};
	$effect(() => stellen(Date.parse(server())));
	const bisher = untrack(() => live.geweckt);
	$effect(() => {
		if (live.geweckt === bisher) return;
		const pause = seit(gestellt);
		stellen(gestellt.ms + (Number.isFinite(pause) ? pause : wach_seit(gestellt)));
	});
	alle(30_000, () => (ms = gestellt.ms + wach_seit(gestellt)));
	return {
		get ms() {
			return ms;
		}
	};
}
