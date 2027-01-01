/**
 * Der Push-Dienst liefert nicht immer der Reihe nach. Hier läuft der echte
 * Service Worker gegen eine nachgebaute Mitteilungszentrale wie die von iOS:
 * Sie ersetzt nichts von selbst, auch nicht bei gleicher Marke.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Mitteilung = { titel: string; tag: string; silent?: boolean; data: { pfad: string; nr?: string; folge?: number }; close: () => void };
let zentrale: Mitteilung[];
let gezeigt: Mitteilung[];
let zahl: number | null;
let gesagt: unknown[];
let ablage: Map<string, string>;
let speicher: 'geht' | 'fehlt' | 'haengt';
let hoert: Record<string, (e: object) => void>;

const wie_die_cache_api = {
	open: async () => {
		if (speicher === 'fehlt') throw new Error('QuotaExceededError');
		if (speicher === 'haengt') await new Promise(() => {});
		return { match: async (wo: string) => (ablage.has(wo) ? new Response(ablage.get(wo)) : undefined), put: async (wo: string, r: Response) => void ablage.set(wo, await r.text()) };
	}
};

/** Startet den Service Worker neu, wie iOS es zwischen zwei Mitteilungen tut. */
async function starten() {
	hoert = {};
	vi.resetModules();
	await import('../src/service-worker');
}
async function push(m: Record<string, unknown>) {
	let fertig: Promise<unknown> | undefined;
	hoert.push({ data: { json: () => m }, waitUntil: (p: Promise<unknown>) => (fertig = p) });
	await fertig;
}
const brand = (nr: number, folge?: number, mehr = {}) => push({ titel: `Brand ${nr}`, marke: 'brand', pfad: `/alarm/${nr}`, nr: `n${nr}`, folge, aktiv: 1, ...mehr });
const behoben = (nr: number, folge?: number, mehr = {}) => push({ titel: `Behoben: Brand ${nr}`, marke: 'brand', pfad: `/alarm/${nr}`, folge, aktiv: 0, ...mehr });
const da = () => zentrale.map((m) => m.titel);

beforeEach(async () => {
	[zentrale, gezeigt, zahl, gesagt, ablage, speicher] = [[], [], null, [], new Map(), 'geht'];
	vi.stubGlobal('caches', wie_die_cache_api);
	vi.stubGlobal('self', {
		addEventListener: (was: string, h: (e: object) => void) => (hoert[was] = h),
		location: { origin: 'https://vink.example.org' },
		clients: { matchAll: async () => [{ postMessage: (x: unknown) => gesagt.push(x) }] },
		registration: {
			getNotifications: async ({ tag }: { tag: string }) => zentrale.filter((m) => m.tag === tag),
			showNotification: async (titel: string, o: Omit<Mitteilung, 'titel' | 'close'>) => {
				const m: Mitteilung = { titel, ...o, close: () => (zentrale = zentrale.filter((x) => x !== m)) };
				zentrale.push(m);
				gezeigt.push(m);
			}
		},
		navigator: { setAppBadge: async (n: number) => void (zahl = n), clearAppBadge: async () => void (zahl = 0) }
	});
	await starten();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Mitteilungen auf dem Handy', () => {
	it('der Reihe nach: Die Entwarnung ersetzt den Alarm', async () => {
		await brand(12, 1);
		await behoben(12, 2);
		expect([da(), zahl]).toEqual([['Behoben: Brand 12'], 0]);
	});

	it.each([['im selben Lauf', false], ['nach einem Neustart des Service Workers', true]])('kommt „Behoben“ erst nach dem nächsten Brand an, bleibt der stehen, %s', async (_, neu) => {
		await brand(12, 1);
		await brand(13, 3);
		if (neu) await starten();
		await behoben(12, 2);
		expect([da(), zahl]).toEqual([['Brand 13'], 1]);
		// Zu sehen sein muss bei jedem Push etwas, sonst nimmt iOS die Erlaubnis zurück. Klingeln muss es nicht noch einmal.
		expect(gezeigt).toHaveLength(3);
		expect(gezeigt.at(-1)).toMatchObject({ silent: true, data: { pfad: '/alarm/13', nr: 'n13', folge: 3 } });
		expect(gezeigt[1].silent).toBeUndefined();
	});

	it('ein Alarm, der erst nach seiner Entwarnung ankommt, steht nicht wieder da', async () => {
		await behoben(12, 2);
		await brand(12, 1);
		expect([da(), zahl]).toEqual([['Behoben: Brand 12'], 0]);
	});

	it('zwei Alarme einer Art nebeneinander: Der ältere kommt spät, aber er gilt noch', async () => {
		await brand(13, 2, { daneben: true, aktiv: 2 });
		await brand(12, 1);
		expect([da(), zahl]).toEqual([['Brand 13', 'Brand 12'], 2]);
		// Die Entwarnung für den einen lässt den anderen stehen, auch wenn dessen Meldung noch einmal kommt.
		await behoben(12, 3, { daneben: true, aktiv: 1 });
		await brand(12, 1);
		expect([da(), zahl]).toEqual([['Brand 13', 'Behoben: Brand 12'], 1]);
	});

	it('die Zahl kommt von der jüngsten, auch wenn eine ältere von einer anderen Art später ankommt', async () => {
		await brand(13, 5, { aktiv: 2 });
		await push({ titel: 'Platte', marke: 'platte', pfad: '/alarm/9', folge: 4, aktiv: 1 });
		expect([da(), zahl]).toEqual([['Brand 13', 'Platte'], 2]);
		// Weiß der Server die Zahl gerade nicht, nennt er keine.
		await push({ titel: 'Platte', marke: 'platte', pfad: '/alarm/9', folge: 6 });
		expect(zahl).toBe(2);
	});

	it.each([['im selben Lauf', false], ['nach einem Neustart des Service Workers', true]])('nach einer ohne Zahl ändert auch keine ältere mehr etwas daran, %s', async (_, neu) => {
		await brand(12, 1);
		await brand(13, 3, { aktiv: undefined });
		if (neu) await starten();
		// „Behoben“ zum ersten Brand, unterwegs aufgehalten: Der zweite brennt.
		await behoben(12, 2);
		expect(zahl).toBe(1);
		await behoben(13, 4);
		expect(zahl).toBe(0);
	});

	it.each([['im selben Lauf', false], ['nach einem Neustart des Service Workers', true]])('kommt dieselbe noch einmal, klingelt sie nicht wieder, auch wenn inzwischen eine andere dasteht, %s', async (_, neu) => {
		await brand(12, 1);
		await brand(13, 2);
		if (neu) await starten();
		await brand(12, 3);
		await brand(13, 4);
		expect(gezeigt.map((m) => [m.titel, m.silent === true])).toEqual([['Brand 12', false], ['Brand 13', false], ['Brand 12', true], ['Brand 13', true]]);
		expect(da()).toEqual(['Brand 13']);
	});

	it('erkennt nach dem Update auch Nummern ohne gespeicherte Uhrzeit', async () => {
		ablage.set('/mitteilungen/klangen', JSON.stringify(['n1']));
		await brand(1, 2);
		expect(gezeigt.at(-1)?.silent).toBe(true);
	});

	it('erkennt einen späten Versuch auch nach vielen anderen Mitteilungen und einem Neustart', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const beginn = Date.now();
		await brand(1, 1);
		for (let i = 2; i <= 65; i++) await brand(i, i);
		vi.setSystemTime(beginn + 12 * 3600_000);
		await brand(66, 66);
		await starten();
		await brand(1, 67, { aktiv: 3 });
		expect(gezeigt.filter((m) => !m.silent)).toHaveLength(66);
		expect(gezeigt.at(-1)).toMatchObject({ titel: 'Brand 1', silent: true });
		expect(zahl).toBe(3);
	});

	it('klingelt für den Rest einer Gruppe nur, wenn keiner der passenden Versuche ankam', async () => {
		await brand(1, 1, { auch: ['fehlt'] });
		await starten();
		await brand(2, 2, { auch: ['fehlt', 'n1'] });
		expect(gezeigt.map((m) => m.silent === true)).toEqual([false, true]);
		expect(da()).toEqual(['Brand 2']);
	});

	it('zählt der Server neu, weit unter dem Bekannten, ist das keine alte: Sonst verwürfe das Gerät jeden weiteren Alarm', async () => {
		const damals = Date.parse('2027-06-01T00:00:00Z');
		const jetzt = Date.parse('2026-12-20T00:00:00Z');
		await brand(12, damals, { aktiv: 1 });
		await brand(13, jetzt, { aktiv: 2 });
		expect([da(), zahl]).toEqual([['Brand 13'], 2]);
		await starten();
		await behoben(13, jetzt + 1);
		expect([da(), zahl]).toEqual([['Behoben: Brand 13'], 0]);
		// Und ab da gilt die neue Zählung.
		await brand(13, jetzt);
		expect([da(), zahl]).toEqual([['Behoben: Brand 13'], 0]);
	});

	it.each([['im selben Lauf', false], ['nach einem Neustart des Service Workers', true]])('kommt dieselbe noch einmal, weil Vink keine Antwort bekam, klingelt es nicht wieder, %s', async (_, neu) => {
		await brand(12, 1);
		if (neu) await starten();
		await brand(12, 2, { aktiv: 3 });
		expect([da(), zahl]).toEqual([['Brand 12'], 3]);
		expect(gezeigt.map((m) => m.silent === true)).toEqual([false, true]);
		// Ein anderer klingelt.
		await brand(13, 3);
		expect(gezeigt.at(-1)!.silent).toBeUndefined();
	});

	it('ohne Folge, von einer älteren Fassung, gilt jede als neu', async () => {
		await brand(12);
		await behoben(12);
		expect([da(), zahl]).toEqual([['Behoben: Brand 12'], 0]);
		await brand(13, 7);
		await behoben(13);
		expect([da(), zahl]).toEqual([['Behoben: Brand 13'], 0]);
	});

	it('lässt sich nichts merken, geht es im selben Lauf trotzdem', async () => {
		speicher = 'fehlt';
		await brand(13, 3);
		await behoben(12, 2);
		expect(da()).toEqual(['Brand 13']);
	});

	it('hängt der Speicher, kommt der Alarm trotzdem gleich', async () => {
		speicher = 'haengt';
		vi.useFakeTimers();
		void brand(13, 3);
		await vi.advanceTimersByTimeAsync(600);
		expect(da()).toEqual(['Brand 13']);
	});

	it('hängt eine Mitteilung, warten die nächsten nicht für immer', async () => {
		vi.useFakeTimers();
		const { registration } = self as unknown as { registration: { showNotification: unknown } };
		const echt = registration.showNotification;
		registration.showNotification = () => new Promise(() => {});
		void brand(12, 1);
		await vi.advanceTimersByTimeAsync(100);
		registration.showNotification = echt;
		void brand(13, 2);
		await vi.advanceTimersByTimeAsync(4000);
		expect(da()).toEqual(['Brand 13']);
	});

	it('sagt offenen Seiten, bei welcher Nummer Vink stand', async () => {
		await brand(13, 3, { stand: 'abc 41' });
		expect(gesagt).toEqual([{ art: 'gemeldet', stand: 'abc 41' }]);
	});
});
