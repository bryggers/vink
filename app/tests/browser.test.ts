/**
 * Was im Browser läuft und ohne Seite prüfbar ist: die Anmeldung eines Geräts
 * für Mitteilungen (lib/push.ts), der Service Worker und das Lebenszeichen,
 * an dem eine offene Seite merkt, dass ihre Leitung tot ist.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Anmeldung = { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> };

describe('Mitteilungen auf diesem Gerät', () => {
	let hier: Anmeldung | null;
	let geschickt: { weg: string; koerper: { anmeldung?: { endpoint: string }; endpunkt?: string } }[];
	let angenommen: boolean;
	let abo: () => Promise<Anmeldung>;
	let dienst: { ready: Promise<unknown>; getRegistration: () => Promise<unknown>; register: ReturnType<typeof vi.fn> };
	const anmeldung = (endpoint: string): Anmeldung => ({ endpoint, toJSON: () => ({ endpoint }), unsubscribe: async () => ((hier = null), true) });

	beforeEach(() => {
		hier = null;
		geschickt = [];
		angenommen = true;
		abo = async () => (hier = anmeldung('https://push.example.org/neu'));
		const registrierung = { pushManager: { getSubscription: async () => hier, subscribe: () => abo() } };
		dienst = { ready: Promise.resolve(registrierung), getRegistration: async () => registrierung, register: vi.fn(async () => registrierung) };
		vi.stubGlobal('navigator', { userAgent: 'iPhone', maxTouchPoints: 5, serviceWorker: dienst });
		const notification = { permission: 'granted', requestPermission: async () => 'granted' };
		vi.stubGlobal('window', { PushManager: {}, Notification: notification });
		vi.stubGlobal('Notification', notification);
		vi.stubGlobal('fetch', async (weg: string, o: { body: string }) => (geschickt.push({ weg, koerper: JSON.parse(o.body) }), { ok: angenommen, status: angenommen ? 200 : 502 }));
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('sind aus, wenn der Server das Gerät nicht mehr kennt, auch wenn der Browser noch eine Anmeldung hat', async () => {
		const { zustand_lesen } = await import('#lib/push');
		hier = anmeldung('https://push.example.org/alt');
		expect(await zustand_lesen(true, [])).toBe('aus');
		expect(await zustand_lesen(true, ['https://push.example.org/anderes-geraet'])).toBe('aus');
		expect(await zustand_lesen(true, ['https://push.example.org/alt'])).toBe('an');
	});

	it('zeigen sofort, was vermutlich gilt: Sonst rückten die Einstellungen, sobald der Browser geantwortet hat', async () => {
		const { vom_konto_abmelden, zustand_lesen, zustand_vermutet } = await import('#lib/push');
		const speicher = new Map<string, string>();
		vi.stubGlobal('localStorage', { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, w: string) => void speicher.set(k, w), removeItem: (k: string) => void speicher.delete(k) });
		const HIER = 'https://push.example.org/hier';
		hier = anmeldung(HIER);
		// Beim allerersten Mal weiß es noch niemand.
		expect(zustand_vermutet(true, [HIER]).zustand).toBe('aus');
		await zustand_lesen(true, [HIER]);
		expect(zustand_vermutet(true, [HIER])).toEqual({ zustand: 'an', endpunkt: HIER });
		// Hat der Push-Dienst das Gerät abgemeldet, gilt das Gemerkte nicht mehr.
		expect(zustand_vermutet(true, []).zustand).toBe('aus');
		vi.stubGlobal('Notification', { permission: 'denied' });
		expect(zustand_vermutet(true, [HIER])).toEqual({ zustand: 'verweigert', endpunkt: null });
		vi.stubGlobal('Notification', { permission: 'granted' });
		vi.stubGlobal('fetch', async () => ({ ok: true, status: 200 }));
		await vom_konto_abmelden();
		expect(speicher.size).toBe(0);
		vi.stubGlobal('localStorage', { getItem: () => { throw new Error('gesperrt'); } });
		expect(zustand_vermutet(true, [HIER]).zustand).toBe('aus');
	});

	it('holen beim Einschalten eine frische Anmeldung statt der toten', async () => {
		const { anmelden } = await import('#lib/push');
		hier = anmeldung('https://push.example.org/tot');
		expect(await anmelden('AAAA', [])).toBe('an');
		expect(geschickt.map((g) => g.koerper.anmeldung?.endpoint)).toEqual(['https://push.example.org/neu']);
	});

	it('behalten eine Anmeldung, die der Server kennt', async () => {
		const { anmelden } = await import('#lib/push');
		hier = anmeldung('https://push.example.org/gut');
		await anmelden('AAAA', ['https://push.example.org/gut']);
		expect(geschickt.map((g) => g.koerper.anmeldung?.endpoint)).toEqual(['https://push.example.org/gut']);
	});

	it('gelten als gescheitert, wenn Vink die Anmeldung nicht annimmt', async () => {
		const { anmelden, zustand_lesen } = await import('#lib/push');
		angenommen = false;
		await expect(anmelden('AAAA', [])).rejects.toThrow(/nicht angenommen/);
		expect(await zustand_lesen(true, [])).toBe('aus');
	});

	it('warten nicht für immer auf einen Service Worker, der nie kam', async () => {
		vi.useFakeTimers();
		const { anmelden } = await import('#lib/push');
		dienst.ready = new Promise(() => {});
		dienst.getRegistration = async () => undefined;
		let ende: string | null = null;
		void anmelden('AAAA', []).then(() => (ende = 'an'), (f: Error) => (ende = f.message));
		await vi.advanceTimersByTimeAsync(11_000);
		expect(ende).toMatch(/Keine Verbindung/);
		// Beim nächsten Versuch soll es klappen können.
		expect(dienst.register).toHaveBeenCalledWith('/service-worker.js', { type: 'module' });
	});

	describe('beim Abmelden vom Konto', () => {
		let kam: string[];
		let status: number;
		beforeEach(() => {
			[kam, status] = [[], 200];
			vi.stubGlobal('fetch', async (weg: string, o: { body: URLSearchParams }) => {
				if (!status) throw new TypeError('Load failed');
				kam.push(`${weg} ${o.body.get('endpunkt')}`);
				return { ok: status < 400, status };
			});
			hier = anmeldung('https://push.example.org/alt');
		});

		it('gehen mit: Der Server erfährt das Gerät, danach endet die Anmeldung auch im Browser', async () => {
			const { vom_konto_abmelden } = await import('#lib/push');
			expect(await vom_konto_abmelden()).toBe(true);
			expect(kam).toEqual(['/abmelden https://push.example.org/alt']);
			expect(hier).toBeNull();
		});

		it('bleiben an, wenn das Abmelden nicht ankam', async () => {
			const { vom_konto_abmelden } = await import('#lib/push');
			for (status of [0, 502]) {
				expect(await vom_konto_abmelden()).toBe(false);
				expect(hier?.endpoint).toBe('https://push.example.org/alt');
			}
		});

		it('halten es nicht auf, wenn der Browser nichts dazu sagt', async () => {
			vi.useFakeTimers();
			const { vom_konto_abmelden } = await import('#lib/push');
			dienst.getRegistration = () => new Promise(() => {});
			const p = vom_konto_abmelden();
			await vi.advanceTimersByTimeAsync(2100);
			expect(await p).toBe(true);
			expect(kam).toEqual(['/abmelden ']);
		});
	});
});

describe('Service Worker', () => {
	type Handler = (e: { request: { mode: string; method: string; url: string }; respondWith: (r: Promise<Response>) => void; notification?: unknown; waitUntil?: (p: Promise<unknown>) => void }) => void;
	const hoert: Record<string, Handler> = {};
	let clients: { url: string; focus: () => Promise<void>; postMessage: ReturnType<typeof vi.fn> }[];
	const openWindow = vi.fn(async () => undefined);

	beforeEach(async () => {
		clients = [];
		openWindow.mockClear();
		vi.stubGlobal('self', { addEventListener: (n: string, h: Handler) => (hoert[n] = h), location: { origin: 'https://vink.example.org' }, clients: { matchAll: async () => clients, openWindow }, registration: {}, navigator: {} });
		vi.resetModules();
		await import('../src/service-worker');
	});
	afterEach(() => vi.unstubAllGlobals());

	const oeffnen = async (antwort: () => Promise<Response>) => {
		vi.stubGlobal('fetch', antwort);
		let r: Promise<Response> | undefined;
		hoert.fetch({ request: { mode: 'navigate', method: 'GET', url: 'https://vink.example.org/aktiv' }, respondWith: (x) => (r = x) });
		return (await r)!;
	};

	it('zeigt statt der leeren Seite des Proxys die eigene, die es von selbst wieder versucht', async () => {
		for (const status of [502, 503, 504]) {
			const r = await oeffnen(async () => new Response('Bad Gateway', { status }));
			const text = await r.text();
			expect(text).toContain('Keine Verbindung');
			expect(text).not.toContain('Alles ruhig');
			expect(text).toContain('/gesundheit');
		}
	});

	it('lässt die eigenen Fehlerseiten von Vink durch', async () => {
		const r = await oeffnen(async () => new Response('Die Regeln lassen sich gerade nicht lesen.', { status: 503, headers: { 'x-sveltekit-page': 'true' } }));
		expect(await r.text()).toContain('Die Regeln');
	});

	it('zeigt ohne Netz die eigene Seite und sonst, was der Server schickt', async () => {
		expect(await (await oeffnen(async () => Promise.reject(new TypeError('offline')))).text()).toContain('Keine Verbindung');
		expect(await (await oeffnen(async () => new Response('Aktiv', { status: 200 }))).text()).toBe('Aktiv');
	});

	it('bringt ein Tipp auf die Mitteilung auch dann zum Alarm, wenn sich das Fenster nicht nach vorn holen lässt', async () => {
		const f = { url: 'https://vink.example.org/verlauf', focus: async () => Promise.reject(new Error('nicht erlaubt')), postMessage: vi.fn() };
		clients = [f];
		let p: Promise<unknown> = Promise.resolve();
		hoert.notificationclick({ notification: { close: () => {}, data: { pfad: '/alarm/7' } }, waitUntil: (x: Promise<unknown>) => (p = x) } as never);
		await p;
		expect(f.postMessage).toHaveBeenCalledWith({ art: 'oeffnen', pfad: '/alarm/7' });
	});

	it('hört auf der Seite „Keine Verbindung“ auf den Tipp auf eine Mitteilung', async () => {
		const text = await (await oeffnen(async () => Promise.reject(new TypeError('offline')))).text();
		const skript = /<script>(.*)<\/script>/s.exec(text)![1];
		const hoerer: ((e: { data: unknown }) => void)[] = [];
		const location = { href: '', reload: () => {} };
		new Function('navigator', 'location', 'addEventListener', 'setInterval', 'fetch', skript)({ serviceWorker: { addEventListener: (_: string, h: (e: { data: unknown }) => void) => hoerer.push(h) }, onLine: true }, location, () => {}, () => {}, () => {});
		for (const h of hoerer) h({ data: { art: 'oeffnen', pfad: '/alarm/7' } });
		expect(location.href).toBe('/alarm/7');
	});
});

describe('Lebenszeichen', () => {
	afterEach(() => vi.useRealTimers());

	async function strom(wem: string | null) {
		vi.useFakeTimers();
		const { ereignisstrom } = await import('#lib/server/live');
		const ende = new AbortController();
		const r = ereignisstrom(ende.signal, { wem, gilt: async () => true }, (e) => (e.art === 'aenderung' ? { name: 'x', daten: {} } : null));
		const leser = r.body!.getReader();
		let text = '';
		const lesen = (async () => {
			for (;;) {
				const { done, value } = await leser.read();
				if (done) return;
				text += new TextDecoder().decode(value);
			}
		})();
		await vi.advanceTimersByTimeAsync(26_000);
		ende.abort();
		await lesen;
		return text;
	}

	it('hat für Seiten einen Namen, sonst erfährt der Browser nichts davon', async () => {
		const { strom_von_sitzung } = await import('#lib/server/live');
		expect(await strom(strom_von_sitzung('abc'))).toContain('event: puls\ndata: 1\n\n');
	});

	it('bleibt für Programme der Kommentar, den docs/api.md zusagt, und nichts weiter', async () => {
		expect(await strom('schluessel:1')).toBe('retry: 5000\n\n: herzschlag\n\n');
	});
});
