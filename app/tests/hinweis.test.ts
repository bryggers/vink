/** Der Hinweis unten (lib/hinweis.svelte.ts): Seine Zeit läuft nur, solange jemand hinsieht. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let sicht: EventTarget & { visibilityState: string };
let m: typeof import('#lib/hinweis.svelte');
beforeEach(async () => {
	vi.useFakeTimers();
	vi.resetModules();
	vi.stubGlobal('$state', <T>(w: T) => w);
	vi.stubGlobal('document', (sicht = Object.assign(new EventTarget(), { visibilityState: 'visible' })));
	m = await import('#lib/hinweis.svelte');
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
const da = () => m.hinweis.aktuell?.text ?? null;
const nach = (ms: number) => (vi.advanceTimersByTime(ms), da());
const app = (zustand: 'hidden' | 'visible') => {
	sicht.visibilityState = zustand;
	sicht.dispatchEvent(new Event('visibilitychange'));
};

describe('Der Hinweis', () => {
	it('geht nach drei Sekunden, mit „Rückgängig“ nach sechs', () => {
		m.hinweis_zeigen({ text: 'Gesichert' });
		expect([nach(2900), nach(200)]).toEqual(['Gesichert', null]);
		m.hinweis_zeigen({ text: 'Erledigt', rueckgaengig: () => {} });
		expect([nach(5900), nach(200)]).toEqual(['Erledigt', null]);
	});

	it('wartet, solange die App weg ist, und ist danach noch zu lesen', () => {
		m.hinweis_zeigen({ text: 'Keine Verbindung.' });
		vi.advanceTimersByTime(2800);
		app('hidden');
		expect(nach(60_000)).toBe('Keine Verbindung.');
		app('visible');
		expect([nach(2900), nach(200)]).toEqual(['Keine Verbindung.', null]);
	});

	it('kommt er erst, während sie weg ist, steht er beim Wiederkommen da', () => {
		app('hidden');
		m.hinweis_zeigen({ text: 'Das ging nicht.' });
		expect(nach(30_000)).toBe('Das ging nicht.');
		app('visible');
		expect([nach(2900), nach(200)]).toEqual(['Das ging nicht.', null]);
	});

	it('nach Stunden ist er überholt', () => {
		m.hinweis_zeigen({ text: 'Erledigt', rueckgaengig: () => {} });
		app('hidden');
		vi.advanceTimersByTime(3_600_000);
		app('visible');
		expect(da()).toBeNull();
	});

	it('was zurückkommt, nimmt nur diesen weg', () => {
		const weg = m.hinweis_abnehmbar({ text: 'eins' });
		m.hinweis_zeigen({ text: 'zwei' });
		weg();
		expect(da()).toBe('zwei');
	});
});
