/**
 * Sagt an, was dazukommt, während jemand die Seite liest: eine Störung, ein Band, dass jemand
 * anderes gerade dran ist. Was beim Öffnen schon dasteht, liest VoiceOver ohnehin der Reihe nach.
 *
 * Statt `role="status"` am Band: Eines, das erst mit seinem Text erscheint, bleibt in Safari stumm
 * (lib/ansage.ts). Weiß nichts von der App darum herum.
 */
import { untrack } from 'svelte';
import { ansagen } from './ansage';

type Dazu = {
	/** Wovon die Rede ist, etwa eine Nummer. Steht etwas anderes da, ist sein Text nicht neu, man liest ihn gerade erst. */
	zu?: () => unknown;
	/** Sagt es schon etwas anderes, etwa der Hinweis unten? Gefragt wird nur in dem Augenblick, in dem der Text dazukommt. */
	schon?: () => unknown;
};

/** Beim Aufbau einer Komponente aufrufen. `text` ist leer, solange nichts dasteht. */
export function neues_ansagen(text: () => string | null | undefined | false, { zu, schon }: Dazu = {}): void {
	let davor: { text: unknown; zu: unknown } | null = null;
	$effect(() => {
		const jetzt = { text: text(), zu: zu?.() };
		if (jetzt.text && davor && !davor.text && davor.zu === jetzt.zu && !untrack(() => schon?.())) ansagen(jetzt.text);
		davor = jetzt;
	});
}
