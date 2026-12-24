/**
 * Mitteilungen antippen: was der Service Worker der Mitteilung mitgibt, was
 * der Server sich merkt, und was die Seite anbietet, wenn iOS den Tipp
 * verschluckt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Gemeldet } from '#lib/angetippt';
import type { Hinweis } from '#lib/hinweis.svelte';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung } from '#lib/server/db/schema';
import { fangen, leeren } from './hilfe';

const VAPID = vi.hoisted(() => ({
	VAPID_PUBLIC_KEY: 'BDfakEIBTMAg_XImBcW_fZBNhs9WdhYla216RWuoh2hJHjq5Rg5IqPIqWFtEhlHAzhEBfFWGaT3xUiZmBXhkQAA',
	VAPID_PRIVATE_KEY: '2HjFjrX_g6XtR1KbNYUwhc_WFgvmKzrG3Zcst6UnOz4',
	VAPID_SUBJECT: 'mailto:anna@example.org'
}));
vi.mock('$app/env/private', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
vi.mock('$app/env/public', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
const sendNotification = vi.hoisted(() => vi.fn(async (_g: { endpoint: string }, _inhalt: string) => ({ statusCode: 201 })));
vi.mock('web-push', async (echt) => ({ ...(await echt<object>()), sendNotification }));
const hinweis_zeigen = vi.hoisted(() => vi.fn((_h: Hinweis) => undefined));
vi.mock('../src/lib/hinweis.svelte', () => ({ hinweis_zeigen }));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	hinweis_zeigen.mockClear();
	sendNotification.mockClear();
});

describe('Der Service Worker', () => {
	const zeigen = vi.fn(async (_titel: string, _a: object): Promise<void> => undefined);
	let hoert: (e: unknown) => void;
	/** Was in der Mitteilungszentrale liegt, wie auf iOS: Gleiche Marke ersetzt dort nichts. */
	let zentrale: { tag: string; pfad: string }[];
	let nachsehen: () => Promise<unknown[]>;
	beforeEach(async () => {
		zentrale = [];
		nachsehen = async () => zentrale.map((z) => ({ tag: z.tag, data: { pfad: z.pfad }, close: () => (zentrale = zentrale.filter((x) => x !== z)) }));
		zeigen.mockReset().mockImplementation(async (_, a) => void zentrale.push({ tag: (a as { tag: string }).tag, pfad: (a as { data: { pfad: string } }).data.pfad }));
		vi.stubGlobal('self', { addEventListener: (n: string, h: (e: unknown) => void) => n === 'push' && (hoert = h), location: { origin: 'https://vink.example.org' }, registration: { showNotification: zeigen, getNotifications: async ({ tag }: { tag: string }) => ((await nachsehen()) as { tag: string }[]).filter((n) => n.tag === tag) }, navigator: {} });
		vi.resetModules();
		await import('../src/service-worker');
	});
	const push = async (daten: unknown) => {
		let p: Promise<unknown> = Promise.resolve();
		hoert({ data: { json: () => daten }, waitUntil: (x: Promise<unknown>) => (p = x) });
		await p;
	};

	it('nennt der Mitteilung ihr Ziel, damit iOS die Seite selbst öffnet', async () => {
		await push({ titel: 'Platte fast voll', text: '/daten', pfad: '/alarm/7', marke: 'gruppe:Platte', nr: 'n1' });
		expect(zeigen).toHaveBeenCalledTimes(1);
		expect(zeigen.mock.calls[0]).toMatchObject(['Platte fast voll', { body: '/daten', tag: 'gruppe:Platte', navigate: 'https://vink.example.org/alarm/7', data: { pfad: '/alarm/7', nr: 'n1' } }]);
	});

	it('zeigt sie auch dann, wenn der Browser das Ziel ablehnt', async () => {
		zeigen.mockRejectedValueOnce(new TypeError('navigate'));
		await push({ titel: 'Platte fast voll', text: '/daten', pfad: '/alarm/7', marke: 'gruppe:Platte' });
		expect(zeigen).toHaveBeenCalledTimes(2);
		expect(zeigen.mock.calls[1][1]).not.toHaveProperty('navigate');
		expect(zeigen.mock.calls[1][1]).toMatchObject({ body: '/daten', tag: 'gruppe:Platte' });
	});

	it('nimmt mit der Entwarnung die alte weg, iOS ließe beide liegen', async () => {
		await push({ titel: 'Platte fast voll', pfad: '/alarm/7', marke: 'gruppe:Platte' });
		await push({ titel: 'Batterien schwach', pfad: '/aktiv', marke: 'gruppe:Batterie' });
		await push({ titel: 'Behoben: Batterien schwach', pfad: '/alarm/9', marke: 'gruppe:Batterie' });
		expect(zentrale).toEqual([{ tag: 'gruppe:Platte', pfad: '/alarm/7' }, { tag: 'gruppe:Batterie', pfad: '/alarm/9' }]);
	});

	it('lässt liegen, was daneben noch feuert, und nimmt nur die zum selben Alarm', async () => {
		await push({ titel: 'Batterie schwach', pfad: '/alarm/7', marke: 'gruppe:Batterie' });
		await push({ titel: 'Batterie schwach', pfad: '/alarm/8', marke: 'gruppe:Batterie', daneben: true });
		await push({ titel: 'Behoben: Batterie schwach', pfad: '/alarm/7', marke: 'gruppe:Batterie', daneben: true });
		expect(zentrale.map((z) => z.pfad)).toEqual(['/alarm/8', '/alarm/7']);
		await push({ titel: '2 Batterien schwach', pfad: '/aktiv', marke: 'gruppe:Batterie', daneben: true });
		await push({ titel: '2 Batterien schwach', pfad: '/aktiv', marke: 'gruppe:Batterie', daneben: true });
		expect(zentrale).toHaveLength(4);
	});

	it('zeigt den Alarm auch, wenn das Aufräumen scheitert oder hängt', async () => {
		nachsehen = async () => Promise.reject(new Error('kaputt'));
		await push({ titel: 'Platte fast voll', pfad: '/alarm/7', marke: 'x' });
		nachsehen = () => new Promise(() => {});
		await push({ titel: 'Platte fast voll', pfad: '/alarm/7', marke: 'x' });
		expect(zeigen).toHaveBeenCalledTimes(2);
	});
});

describe('Der Server', () => {
	const HIER = 'https://push.example.org/anna';
	let anna: typeof benutzer.$inferSelect;
	beforeEach(async () => {
		await leeren();
		[anna] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning();
		await db.insert(pushAnmeldung).values({ benutzerId: anna.id, endpunkt: HIER, p256dh: 'p', auth: 'a' });
	});
	const fragen = async (koerper: unknown, wer: unknown = anna) => {
		const { POST } = await import('../src/routes/push/zuletzt/+server');
		const r = await fangen(() => POST({ request: new Request('http://x', { method: 'POST', body: JSON.stringify(koerper) }), locals: { benutzer: wer } } as never) as Promise<Response>);
		return r.wert ? ((await r.wert.json()) as Gemeldet[]) : r.wurf?.status;
	};

	it('weiß, was zuletzt an das Gerät ging, mit derselben Nummer wie in der Mitteilung', async () => {
		const { an_benutzer } = await import('#lib/server/push');
		const vorher = ((await fragen({ endpunkt: HIER, seit_ms: 60_000 })) as Gemeldet[]).length;
		await an_benutzer(anna.id, { titel: 'Platte fast voll', pfad: '/alarm/7', marke: 'gruppe:Platte' });
		await an_benutzer(anna.id, { titel: 'Batterien schwach', pfad: '/alarm/8', marke: 'gruppe:Batterie' });
		const alle = (await fragen({ endpunkt: HIER, seit_ms: 60_000 })) as Gemeldet[];
		expect(alle.slice(0, alle.length - vorher).map((m) => [m.titel, m.pfad])).toEqual([['Batterien schwach', '/alarm/8'], ['Platte fast voll', '/alarm/7']]);
		expect(JSON.parse(sendNotification.mock.calls[1][1]).nr).toBe(alle[0].nr);
		expect(alle[0].nr).not.toBe(alle[1].nr);
	});

	it('nennt nichts, was vor dem Weggehen kam, nicht angenommen wurde oder älter als zwölf Stunden ist', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T08:00:00Z') });
		const { an_benutzer, zuletzt_gemeldet } = await import('#lib/server/push');
		await an_benutzer(anna.id, { titel: 'Früh', pfad: '/alarm/1' });
		vi.setSystemTime(new Date('2027-01-10T08:10:00Z'));
		sendNotification.mockRejectedValueOnce(new Error('weg'));
		await an_benutzer(anna.id, { titel: 'Nie angekommen', pfad: '/alarm/2' });
		await an_benutzer(anna.id, { titel: 'Spät', pfad: '/alarm/3' });
		expect(zuletzt_gemeldet(HIER, 5 * 60_000).map((m) => m.titel)).toEqual(['Spät']);
		vi.setSystemTime(new Date('2027-01-10T20:05:00Z'));
		expect(zuletzt_gemeldet(HIER, 99 * 3600_000).map((m) => m.titel)).toEqual(['Spät']);
	});

	it('nennt nicht mehr, was eine neuere auf dem Gerät weggenommen hat', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-01T08:00:00Z') });
		const { an_benutzer, zuletzt_gemeldet } = await import('#lib/server/push');
		await an_benutzer(anna.id, { titel: 'Platte', pfad: '/alarm/1', marke: 'gruppe:Platte' });
		await an_benutzer(anna.id, { titel: 'Batterie A', pfad: '/alarm/2', marke: 'gruppe:Batterie' });
		await an_benutzer(anna.id, { titel: 'Batterie B', pfad: '/alarm/3', marke: 'gruppe:Batterie', daneben: true });
		expect(zuletzt_gemeldet(HIER, 60_000).map((m) => m.titel)).toEqual(['Batterie B', 'Batterie A', 'Platte']);
		await an_benutzer(anna.id, { titel: 'Behoben: Batterie', pfad: '/verlauf', marke: 'gruppe:Batterie' });
		expect(zuletzt_gemeldet(HIER, 60_000).map((m) => m.titel)).toEqual(['Behoben: Batterie', 'Platte']);
	});

	it('sagt der Mitteilung, ob von derselben Alarmart noch etwas anderes feuert', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { webhook_annehmen } = await import('#lib/server/eingang');
		// Alertmanager, der je Gerät eine eigene Gruppe schickt: gleiche Alarmart, zwei Mitteilungen.
		const gruppe = async (geraet: string, status: 'firing' | 'resolved') => {
			sendNotification.mockClear();
			const labels = { alertname: 'Batterie', geraet };
			const e = { version: '4', groupKey: geraet, status, groupLabels: labels, commonLabels: labels, commonAnnotations: {}, alerts: [{ status, labels, annotations: {}, startsAt: '2026-12-20T10:00:00Z', endsAt: '', fingerprint: geraet }] };
			await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x');
			return sendNotification.mock.calls.map((c) => JSON.parse(c[1]) as { titel: string; daneben?: boolean }).map((m) => [m.titel, m.daneben ?? false]);
		};
		expect(await gruppe('Flur', 'firing')).toEqual([['Batterie', false]]);
		expect(await gruppe('Bad', 'firing')).toEqual([['Batterie', true]]);
		// Im Bad ist sie noch schwach, das soll niemand übersehen.
		expect(await gruppe('Flur', 'resolved')).toEqual([['Behoben: Batterie', true]]);
		expect(await gruppe('Bad', 'resolved')).toEqual([['Behoben: Batterie', false]]);
	});

	it('sagt es nur dem, dem das Gerät gehört', async () => {
		const [ben] = await db.insert(benutzer).values({ benutzername: 'ben', anzeigename: 'Ben' }).returning();
		expect(await fragen({ endpunkt: HIER, seit_ms: 1 }, ben)).toBe(404);
		expect(await fragen({ endpunkt: HIER, seit_ms: 1 }, null)).toBe(401);
		for (const k of [null, {}, { endpunkt: HIER }, { endpunkt: HIER, seit_ms: -1 }, { endpunkt: HIER, seit_ms: 'x' }, { endpunkt: 7, seit_ms: 1 }]) expect(await fragen(k)).toBe(400);
	});
});

describe('Die Seite', () => {
	const IPHONE = { standalone: true, maxTouchPoints: 5 };
	/** Was der Server nennt, und die Nummern, die noch in der Mitteilungszentrale liegen. */
	let kam: Gemeldet[], liegt: string[], sicht: () => void;
	const gefragt = vi.fn();
	const oeffnen = vi.fn();
	const dokument = { visibilityState: 'visible', addEventListener: (_: string, h: () => void) => (sicht = h), removeEventListener: () => {} };
	const M = (nr: string, titel: string): Gemeldet => ({ nr, titel, pfad: `/alarm/${nr}` });
	async function seite(geraet: object = IPHONE, pfad = '/regeln') {
		vi.useFakeTimers({ now: new Date('2026-12-24T10:00:00Z') });
		[kam, liegt, sicht] = [[], [], () => {}];
		gefragt.mockClear();
		oeffnen.mockClear();
		dokument.visibilityState = 'visible';
		const dienst = { pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.org/anna' }) }, getNotifications: async () => liegt.map((nr) => ({ data: { nr } })) };
		vi.stubGlobal('navigator', { ...geraet, serviceWorker: { getRegistration: async () => dienst } });
		vi.stubGlobal('document', dokument);
		vi.stubGlobal('location', { pathname: pfad, search: '' });
		vi.stubGlobal('fetch', async (_: string, o: { body: string }) => (gefragt(JSON.parse(o.body)), Response.json(kam)));
		const { nach_tipp_sehen } = await import('#lib/angetippt');
		return nach_tipp_sehen(oeffnen);
	}
	const weg_und_zurueck = async (minuten = 10) => {
		dokument.visibilityState = 'hidden';
		sicht();
		vi.setSystemTime(Date.now() + minuten * 60_000);
		dokument.visibilityState = 'visible';
		sicht();
		await vi.advanceTimersByTimeAsync(1500);
	};
	const angebot = () => hinweis_zeigen.mock.calls.map((c) => c[0].text);

	it('bietet an, was nicht mehr in der Mitteilungszentrale liegt, und der Knopf führt hin', async () => {
		await seite();
		[kam, liegt] = [[M('8', 'Batterien schwach'), M('7', 'Platte fast voll')], ['8']];
		await weg_und_zurueck();
		expect(gefragt).toHaveBeenCalledWith({ endpunkt: 'https://push.example.org/anna', seit_ms: 10 * 60_000 + 900 });
		expect(angebot()).toEqual(['Zuletzt gemeldet: Platte fast voll']);
		await hinweis_zeigen.mock.calls[0][0].ansehen!();
		expect(oeffnen).toHaveBeenCalledWith('/alarm/7');
	});

	it('schweigt, wenn noch alles daliegt, nichts kam oder man schon dort ist', async () => {
		await seite();
		await weg_und_zurueck();
		[kam, liegt] = [[M('7', 'Platte fast voll')], ['7']];
		await weg_und_zurueck();
		await seite(IPHONE, '/alarm/7');
		kam = [M('7', 'Platte fast voll')];
		await weg_und_zurueck();
		expect(angebot()).toEqual([]);
	});

	it('kommt iOS ihr zuvor oder geht man gleich wieder, fragt sie nicht', async () => {
		const ende = await seite();
		kam = [M('7', 'Platte fast voll')];
		dokument.visibilityState = 'hidden';
		sicht();
		dokument.visibilityState = 'visible';
		sicht();
		await vi.advanceTimersByTimeAsync(300);
		ende();
		await vi.advanceTimersByTimeAsync(3000);
		expect(gefragt).not.toHaveBeenCalled();
	});

	it('hält still ohne Netz und überall, wo der Tipp ankommt', async () => {
		await seite();
		vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('offline')));
		await weg_und_zurueck();
		for (const geraet of [{ standalone: false, maxTouchPoints: 5 }, { maxTouchPoints: 5 }, { standalone: true, maxTouchPoints: 0 }]) {
			await seite(geraet);
			kam = [M('7', 'Platte fast voll')];
			await weg_und_zurueck();
			expect(gefragt).not.toHaveBeenCalled();
		}
		expect(angebot()).toEqual([]);
	});
});
