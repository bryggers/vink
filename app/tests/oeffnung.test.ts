/** Zu welcher Öffnung eines Blatts eine späte Antwort gehört (lib/oeffnung.ts). */
import { expect, it } from 'vitest';
import { oeffnungen } from '#lib/oeffnung';

it('gilt, solange dasselbe Blatt offen ist, und danach nie wieder, auch nicht für dasselbe noch einmal', () => {
	const blatt = oeffnungen();
	blatt.jetzt(true);
	const erste = blatt.diese();
	blatt.jetzt(true); // ein Effekt läuft auch ohne Änderung noch einmal
	expect(erste()).toBe(true);
	blatt.jetzt(false);
	expect(erste()).toBe(false);
	blatt.jetzt(true);
	expect([erste(), blatt.diese()()]).toEqual([false, true]);
});

it('unterscheidet auch, was ohne Schließen dazwischen gewechselt hat', () => {
	const blatt = oeffnungen();
	blatt.jetzt('regeln');
	const erste = blatt.diese();
	blatt.jetzt('messwerte');
	expect(erste()).toBe(false);
});
