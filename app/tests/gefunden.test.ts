/** Was nach einer Suche zu hören ist (lib/gefunden.svelte.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const gesagt = vi.hoisted(() => [] as string[]);
vi.mock('#lib/ansage', () => ({ ansagen: (t: () => string) => gesagt.push(t()) }));
const { treffer_ansagen } = await import('#lib/gefunden.svelte');

/** Svelte räumt vor jedem neuen Lauf auf, hier geschieht beides von Hand. */
let effekt: () => void | (() => void);
let weg: void | (() => void);
let frage: string;
let treffer: number;
const steht = (f: string, n = treffer) => ((frage = f), (treffer = n), weg?.(), (weg = effekt()));
beforeEach(() => {
	vi.useFakeTimers();
	gesagt.length = 0;
	[frage, treffer, weg] = ['', 40, undefined];
	vi.stubGlobal('$effect', (f: typeof effekt) => (effekt = f)());
	treffer_ansagen(() => frage, () => `${treffer} Treffer.`);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('spricht erst, wenn man mit dem Tippen fertig ist, und nennt, was dann dasteht', () => {
	for (const [i, wort] of ['f', 'fu', 'fun', 'funk'].entries()) {
		steht(wort, 20 - i);
		vi.advanceTimersByTime(300);
	}
	expect(gesagt).toEqual([]);
	vi.advanceTimersByTime(400);
	expect(gesagt).toEqual(['17 Treffer.']);
});

it('kommt danach von selbst etwas dazu, unterbricht es niemanden', () => {
	steht('funk', 6);
	vi.advanceTimersByTime(700);
	steht('funk', 7);
	vi.advanceTimersByTime(700);
	expect(gesagt).toEqual(['6 Treffer.']);
});

it('ist auch zu hören, wenn es wieder gleich viele sind, und nicht, wenn die Suche leer ist', () => {
	steht('funk', 6);
	vi.advanceTimersByTime(700);
	steht('platte', 6);
	vi.advanceTimersByTime(700);
	steht('');
	vi.advanceTimersByTime(700);
	expect(gesagt).toEqual(['6 Treffer.', '6 Treffer.']);
});

it('verlässt man die Seite vorher, sagt niemand etwas', () => {
	steht('funk', 6);
	weg?.();
	vi.advanceTimersByTime(5000);
	expect(gesagt).toEqual([]);
});
