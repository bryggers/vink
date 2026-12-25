/**
 * Kein Alarm bleibt ungemeldet: nicht der, der vorbei ist, bevor er an die Reihe
 * kommt, nicht der neben einem kaputten Datensatz und nicht der hinter einem Gerät,
 * das hängt. Der Push-Dienst ist nachgebaut, alles andere echt. Was dabei noch
 * niemandem einfiel, sucht wuerfel.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq, sql } from 'drizzle-orm';
import { abgleich_stand, abgleichen, aktive } from '#lib/server/alarme';
import { schluessel_anlegen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { db } from '#lib/server/db';
import { alarm, benutzer, meldung, pushAnmeldung, stummschaltung } from '#lib/server/db/schema';
import { alles_hinaus, fehlschlaege_vergessen, stand_lesen, stand_uebernehmen, takt, webhook_annehmen } from '#lib/server/eingang';
import { an_benutzer, nachtruhe_pruefen } from '#lib/server/push';
import { stoppen } from '#lib/server/takt';
import type { AmEingang } from '#lib/server/text';
import { POST as eingang_weg } from '../src/routes/eingang/+server';
import { gegenstelle, leeren, verbinden, type Anfrage } from './hilfe';

const { sendNotification, VAPID } = vi.hoisted(() => ({
	sendNotification: vi.fn(),
	VAPID: {
		VAPID_PUBLIC_KEY: 'BDfakEIBTMAg_XImBcW_fZBNhs9WdhYla216RWuoh2hJHjq5Rg5IqPIqWFtEhlHAzhEBfFWGaT3xUiZmBXhkQAA',
		VAPID_PRIVATE_KEY: '2HjFjrX_g6XtR1KbNYUwhc_WFgvmKzrG3Zcst6UnOz4',
		VAPID_SUBJECT: 'mailto:anna@example.org'
	}
}));
vi.mock('web-push', async (echt) => ({ ...(await echt<object>()), sendNotification }));
vi.mock('$app/env/private', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
vi.mock('$app/env/public', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
const { WebPushError } = (await import('web-push')) as unknown as { WebPushError: new (m: string, status: number) => Error };

type Post = { an: string; um: number; eilt: boolean; ttl: number; titel: string; text: string; pfad: string; schwere: string; aktiv?: number; folge: number; nr: string };
let post: Post[] = [];
/** Wie es dem Push-Dienst mit einem Gerät geht. Eine Zahl ist sein Status, eine Funktion sagt, wann er weitermacht. */
let zustand: Record<string, 'haengt' | 'langsam' | 'reisst' | 'antwortet nicht' | number | (() => Promise<void>)> = {};
let ersatz: Awaited<ReturnType<typeof gegenstelle>>;
let ersatz_geht = true;
/** Nur Endpunkte, die noch kein Test benutzt hat: Vink merkt sich eine Weile, wer geschwiegen hat. */
let lauf = 0;
/** Darauf beziehen sich alle Zeiten eines Tests: Derselbe Alarm beginnt immer im selben Moment. */
let basis = 0;
let person: string;
let zu: (() => unknown)[] = [];

beforeEach(async () => {
	await leeren();
	fehlschlaege_vergessen();
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
	[post, zustand, ersatz_geht] = [[], {}, true];
	lauf++;
	basis = Date.now();
	sendNotification.mockReset().mockImplementation(async (g: { endpoint: string }, inhalt: string, { urgency, TTL }: { urgency: string; TTL: number }) => {
		const an = g.endpoint.split('/').at(-1)!;
		const z = zustand[an];
		if (typeof z === 'function') await z();
		if (z === 'haengt') return new Promise(() => {});
		if (z === 'langsam') await new Promise((f) => setTimeout(f, 3000));
		if (z === 'reisst') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
		if (typeof z === 'number') throw new WebPushError('Received unexpected response code', z);
		post.push({ an, um: Date.now(), eilt: urgency === 'high', ttl: TTL, ...JSON.parse(inhalt) });
		// Es kam an, nur Vink erfährt es nicht.
		if (z === 'antwortet nicht') return new Promise(() => {});
	});
	ersatz = await gegenstelle(() => (ersatz_geht ? { json: {} } : { status: 502 }));
	zu = [ersatz.zu];
	person = (await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning())[0].id;
});
afterEach(async () => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	for (const f of zu) await f();
});

const geraet = async (name: string, mehr: Partial<typeof pushAnmeldung.$inferInsert> = {}) =>
	db.insert(pushAnmeldung).values({ benutzerId: person, endpunkt: `https://push.example.org/${lauf}/${name}`, p256dh: 'p', auth: 'a', geraetename: name, ...mehr });
const mit_ersatz = () => verbinden('ersatz', `${ersatz.url}/hook`);
const ueber_ersatz = () => ersatz.anfragen.map((a) => JSON.parse(a.koerper) as AmEingang).map((e) => `${e.status} ${e.groupLabels.alertname}`);
const titel = (an = 'iphone') => post.filter((p) => p.an === an).map((p) => p.titel);
const verlauf = async () => (await db.select().from(meldung).orderBy(asc(meldung.id))).map((m) => `${m.titel}: ${m.zugestellt ? `${m.zugestellt} Gerät(e)` : m.ersatz ? 'Ersatzweg' : m.stumm ? 'stumm' : 'niemand'}`);
const zeile = async (host: string) => (await db.select().from(alarm).where(sql`${alarm.labels}->>'host' = ${host}`).orderBy(asc(alarm.id))).at(-1);

const app = (...namen: string[]) =>
	stand_uebernehmen('schluessel:app', stand_lesen({ alarme: namen.map((n) => ({ labels: { alertname: n.split('/')[0], host: n.split('/')[1] ?? 'nas', severity: 'critical' }, annotations: { summary: n.split('/')[0], description: `${n} brennt` } })) }));

type Teil = { name?: string; host?: string; ende?: boolean; seit?: number; bis?: number };
/** `seit` und `bis` in Sekunden ab Testbeginn. Alles, was nichts anderes sagt, begann eine Stunde davor. */
const eingang = (teile: Teil[], version = '1'): AmEingang => ({
	version,
	groupKey: 'g',
	status: teile.some((t) => !t.ende) ? 'firing' : 'resolved',
	groupLabels: { alertname: teile[0].name ?? 'Rauch' },
	commonLabels: {},
	commonAnnotations: { summary: teile[0].name ?? 'Rauch' },
	alerts: teile.map(({ name = 'Rauch', host = 'nas', ende = false, seit = -3600, bis = 0 }) => ({
		status: ende ? 'resolved' : 'firing',
		labels: { alertname: name, host, severity: 'critical' },
		annotations: { summary: name, description: `${name}/${host} brennt` },
		startsAt: new Date(basis + seit * 1000).toISOString(),
		endsAt: ende ? new Date(basis + bis * 1000).toISOString() : '0001-01-01T00:00:00Z',
		fingerprint: `${name}-${host}`
	}))
});
/** Schickt ihn über die Leitung und sagt, welchen Status der Absender bekommt. */
const webhook = async (e: AmEingang, signal?: AbortSignal) =>
	(
		await (eingang_weg as unknown as (x: object) => Promise<Response>)({
			request: new Request('https://vink.example.org/eingang', { method: 'POST', body: JSON.stringify(e), signal }),
			locals: { schluessel: { id: 'umgebung' } }
		})
	).status;
/** Ein verbundener Alertmanager. `liste` ist, was bei ihm gerade feuert, jeder mit Beginn und ob er stumm ist. */
async function alertmanager() {
	const am = { liste: [] as { teil: Teil; stumm?: boolean }[] };
	const g = await gegenstelle((a: Anfrage) => {
		if (a.pfad.startsWith('/api/v2/alerts')) return { json: am.liste.map(({ teil, stumm }) => ({ ...eingang([teil], '4').alerts[0], status: { state: stumm ? 'suppressed' : 'active', silencedBy: [], inhibitedBy: [] } })) };
		return { json: a.pfad.endsWith('/status') ? { uptime: '2026-12-01T00:00:00Z' } : [] };
	});
	zu.push(g.zu);
	await verbinden('alertmanager', g.url);
	return am;
}
/** Bei diesem Gerät liegt gerade etwas, und alles Weitere wartet, bis `los()`. */
function besetzt(an: string) {
	let los = () => {};
	const warten = new Promise<void>((f) => (los = f));
	zustand[an] = () => warten;
	return () => (delete zustand[an], los());
}
/** Bis es so in der Datenbank steht. */
const bis = async (gilt: () => Promise<boolean>) => {
	for (let i = 0; i < 400; i++) {
		if (await gilt()) return;
		await new Promise((f) => setTimeout(f, 5));
	}
	throw new Error('kam nie an');
};
/** Lässt die Zeit laufen, bis `lauf` und alles danach fertig ist. Gibt zurück, nach wie vielen Sekunden `lauf` fertig war. */
async function vorspulen(tun: () => Promise<unknown>): Promise<number> {
	const start = Date.now();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: start });
	let sekunden = -1;
	let fertig = false;
	void tun().then(() => (sekunden = (Date.now() - start) / 1000)).then(alles_hinaus).then(() => (fertig = true));
	while (!fertig) {
		if (Date.now() - start > 120_000) throw new Error('hängt');
		for (let i = 0; i < 20 && !fertig; i++) await new Promise((f) => setImmediate(f));
		if (!fertig) await vi.advanceTimersByTimeAsync(100);
	}
	vi.useRealTimers();
	return sekunden;
}

/** Lässt danach noch so viele Sekunden vergehen. Alles Weitere läuft in derselben Zeit. */
async function vergehen(sekunden: number) {
	const bis = Date.now() + sekunden * 1000;
	if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.now() });
	while (Date.now() < bis) {
		for (let i = 0; i < 20; i++) await new Promise((f) => setImmediate(f));
		await vi.advanceTimersByTimeAsync(Math.min(250, bis - Date.now()));
	}
	for (let i = 0; i < 200; i++) await new Promise((f) => setImmediate(f));
}

describe('Ein kurzer Alarm', () => {
	const WEGE: [string, (ende: boolean, host: string) => Promise<unknown>][] = [
		['eine App', (ende, host) => app(...(ende ? [] : [`Rauch/${host}`]))],
		['Grafana', (ende, host) => webhook(eingang([{ host, ende, seit: -5 }]))],
		['Alertmanager', (ende, host) => webhook(eingang([{ host, ende, seit: -5 }], '4'))]
	];

	it.each(WEGE)('beginnt und endet, während das Gerät hängt, und kommt trotzdem an, auch ohne Entwarnungen: %s', async (_, schicken) => {
		await geraet('iphone', { entwarnungen: false });
		await geraet('ipad');
		const los = [besetzt('iphone'), besetzt('ipad')];
		const laeuft = [app('Wasser')];
		await bis(async () => sendNotification.mock.calls.length === 2);
		laeuft.push(schicken(false, 'keller') as Promise<never>);
		await bis(async () => (await zeile('keller'))?.zustand === 'feuert');
		// Vink schickt, was gerade gilt: Hier feuert „Wasser“ noch mit, wenn es dieselbe App ist.
		laeuft.push(schicken(true, 'keller') as Promise<never>);
		await bis(async () => (await zeile('keller'))?.zustand === 'behoben');
		for (const f of los) f();
		await Promise.all(laeuft);
		await takt({ nachholen: true });
		expect(post.find((p) => p.titel === 'Rauch' && p.an === 'iphone')).toMatchObject({ schwere: 'critical', eilt: true, text: 'Rauch/keller brennt', pfad: expect.stringMatching(/^\/alarm\/\d+$/) });
		expect(titel('iphone').filter((t) => t.includes('Rauch'))).toEqual(['Rauch']);
		expect(titel('ipad').filter((t) => t.includes('Rauch'))).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it.each(WEGE)('ist vorbei, bis seine Art an der Reihe ist, und geht dann noch als Alarm hinaus, mit der Zahl von jetzt: %s', async (_, schicken) => {
		await geraet('iphone', { entwarnungen: false });
		const los = besetzt('iphone');
		// Dieselbe Art: Solange diese unterwegs ist, liest Vink die nächste noch nicht.
		const laeuft: Promise<unknown>[] = [webhook(eingang([{ host: 'flur' }], _ === 'Alertmanager' ? '4' : '1'))];
		if (_ === 'eine App') laeuft[0] = app('Rauch/flur');
		await bis(async () => sendNotification.mock.calls.length === 1);
		laeuft.push(schicken(false, 'keller'));
		await bis(async () => (await zeile('keller'))?.zustand === 'feuert');
		laeuft.push(schicken(true, 'keller'));
		await bis(async () => (await zeile('keller'))?.zustand === 'behoben');
		los();
		await Promise.all(laeuft);
		const kurz = post.filter((p) => p.text.includes('Rauch/keller brennt'));
		expect(kurz).toHaveLength(1);
		expect(kurz[0]).toMatchObject({ titel: 'Rauch', schwere: 'critical', eilt: true });
		expect(kurz[0].aktiv).toBe((await aktive()).length);
	});

	it('erreicht ihn kein Gerät, geht er als Alarm über den Ersatzweg', async () => {
		await mit_ersatz();
		ersatz_geht = false;
		await geraet('iphone');
		zustand.iphone = 403;
		await app('Rauch');
		await app();
		ersatz_geht = true;
		ersatz.anfragen.length = 0;
		await takt({ nachholen: true });
		expect(ueber_ersatz()).toEqual(['firing Rauch', 'resolved Rauch']);
		expect(JSON.parse(ersatz.anfragen[0].koerper).alerts).toMatchObject([{ status: 'firing', labels: { host: 'nas' }, endsAt: '0001-01-01T00:00:00Z' }]);
	});

	it('sind mehrere schon vorbei, führt der Tipp in den Verlauf: Unter „Aktiv“ stünde davon nichts mehr', async () => {
		await geraet('iphone');
		zustand.iphone = 403;
		await app('Rauch/a', 'Rauch/b');
		await app();
		zustand = {};
		await takt({ nachholen: true });
		expect(post).toMatchObject([{ titel: 'Rauch', pfad: '/verlauf', aktiv: 0 }, { titel: 'Behoben: Rauch' }]);
	});

	it('beginnt derselbe wieder, bevor jemand vom ersten Mal wusste, ist es eine Mitteilung, und sie führt zum jetzigen', async () => {
		await geraet('iphone');
		zustand.iphone = 403;
		await app('Rauch');
		await app();
		await app('Rauch');
		zustand = {};
		await takt({ nachholen: true });
		expect(post).toMatchObject([{ titel: 'Rauch', pfad: `/alarm/${(await aktive())[0].id}`, aktiv: 1 }]);
		await takt({ nachholen: true });
		await app();
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('auch wenn das neue Mal über einen Webhook kommt, der gleich durchgeht', async () => {
		await geraet('iphone');
		zustand.iphone = 403;
		expect(await webhook(eingang([{ seit: -60 }]))).toBe(200);
		expect(await webhook(eingang([{ seit: -60, ende: true, bis: -30 }]))).toBe(200);
		zustand = {};
		expect(await webhook(eingang([{ seit: -10 }]))).toBe(200);
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch']);
	});

	it('eine Erinnerung an einen, den schon alle kennen und der vorbei ist, bis sie an der Reihe ist, fällt weg', async () => {
		await geraet('iphone');
		await webhook(eingang([{ host: 'keller' }]));
		const los = besetzt('iphone');
		const laeuft = [webhook(eingang([{ host: 'flur' }]))];
		await bis(async () => sendNotification.mock.calls.length === 2);
		laeuft.push(webhook(eingang([{ host: 'keller' }])), webhook(eingang([{ host: 'keller', ende: true }])));
		await bis(async () => (await zeile('keller'))?.zustand === 'behoben');
		los();
		expect(await Promise.all(laeuft)).toEqual([200, 200, 200]);
		expect(post.map((p) => `${p.titel}: ${p.text}`)).toEqual(['Rauch: Rauch/keller brennt', 'Rauch: Rauch/flur brennt', 'Behoben: Rauch: Rauch/keller brennt']);
	});

	it('kommt eine Entwarnung für ein Mal, das Vink nie sah, während derselbe längst wieder gemeldet ist, klingelt es dafür nicht noch einmal', async () => {
		await geraet('iphone');
		await webhook(eingang([{ seit: -60 }]));
		await webhook(eingang([{ seit: -300, ende: true, bis: -200 }]));
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch']);
	});

	it('schickt eine App mit demselben Schlüssel auch Webhooks, wartet ihr Stand nicht auf den nächsten Takt', async () => {
		await geraet('iphone');
		const los = besetzt('iphone');
		const laeuft: Promise<unknown>[] = [app('Rauch/flur')];
		await bis(async () => sendNotification.mock.calls.length === 1);
		const e = eingang([{ host: 'keller' }]);
		laeuft.push(app('Rauch/flur', 'Rauch/dach'), webhook_annehmen(e, JSON.stringify(e), 'schluessel:app'));
		await bis(async () => (await aktive()).length === 3);
		los();
		await Promise.all(laeuft);
		expect([...new Set(post.flatMap((p) => p.text.split('\n')))].sort()).toEqual(['Rauch/dach brennt', 'Rauch/flur brennt', 'Rauch/keller brennt']);
	});

	it('geht dieselbe Zeile wieder auf, während ihre Mitteilung unterwegs ist, ist das zweite Mal noch zu melden', async () => {
		await geraet('iphone');
		const seit = new Date(Date.now() - 60_000).toISOString();
		const melden = (an: boolean) => stand_uebernehmen('schluessel:app', stand_lesen({ alarme: an ? [{ labels: { alertname: 'Rauch', host: 'nas' }, annotations: { summary: 'Rauch' }, startsAt: seit }] : [] }));
		const los = besetzt('iphone');
		const erstes = melden(true);
		await bis(async () => sendNotification.mock.calls.length === 1);
		const rest = [melden(false), melden(true)];
		await bis(async () => (await zeile('nas'))?.mal === 2);
		los();
		await Promise.all([erstes, ...rest]);
		expect(titel()).toEqual(['Rauch', 'Rauch']);
		await melden(false);
		expect(titel()).toEqual(['Rauch', 'Rauch', 'Behoben: Rauch']);
	});
});

describe('Über einen verbundenen Alertmanager', () => {
	it('abgewiesen und dann vorbei: Er schickt ihn nicht noch einmal, also meldet es Vink', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		am.liste = [{ teil: { seit: -60 } }];
		expect(await webhook(eingang([{ seit: -60 }], '4'))).toBe(503);
		await abgleichen();
		zustand = {};
		// Solange er feuert, versucht es Alertmanager selbst wieder.
		await takt({ nachholen: true });
		expect(post).toEqual([]);
		am.liste = [];
		await abgleichen();
		await takt({ nachholen: true });
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it.each([['Vink kennt ihn aus der Liste', true], ['Vink hört zum ersten Mal von ihm', false]])('ein kurzer neben einem langen steht als Alarm in der Mitteilung, nicht nur als „1 davon behoben“: %s', async (_, gelistet) => {
		const am = await alertmanager();
		await geraet('iphone');
		await webhook(eingang([{ host: 'flur' }], '4'));
		am.liste = [{ teil: { host: 'flur' } }, ...(gelistet ? [{ teil: { host: 'keller', seit: -30 } }] : [])];
		await abgleichen();
		am.liste = [{ teil: { host: 'flur' } }];
		await abgleichen();
		await webhook(eingang([{ host: 'flur' }, { host: 'keller', seit: -30, ende: true, bis: -5 }], '4'));
		expect(post.at(-1)).toMatchObject({ titel: 'Rauch', text: 'Rauch/flur brennt\nRauch/keller brennt', aktiv: 1 });
		await webhook(eingang([{ host: 'flur', ende: true }], '4'));
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Rauch', 'Behoben: Rauch']);
	});

	it('sind beide vorbei, kommt erst der Alarm, von dem niemand wusste, dann „Behoben“ für beide', async () => {
		await alertmanager();
		await geraet('iphone');
		await webhook(eingang([{ host: 'flur' }], '4'));
		await webhook(eingang([{ host: 'flur', ende: true }, { host: 'keller', seit: -30, ende: true }], '4'));
		expect(post.slice(1).map((p) => [p.titel, p.text])).toEqual([
			['Rauch', 'Rauch/keller brennt\n1 davon behoben'],
			['Behoben: Rauch', 'Rauch/flur brennt\nRauch/keller brennt']
		]);
	});

	it('fehlt er auf der Liste, während seine Mitteilung unterwegs ist, sagt das Ende Alertmanager und nicht auch noch Vink', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		const los = besetzt('iphone');
		const laeuft = webhook(eingang([{ seit: -60 }], '4'));
		await bis(async () => sendNotification.mock.calls.length === 1);
		am.liste = [];
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1000 });
		await abgleichen();
		expect(await aktive()).toEqual([]);
		los();
		expect(await laeuft).toBe(200);
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch']);
		await webhook(eingang([{ seit: -60, ende: true }], '4'));
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('feuert derselbe schon wieder, heißt es nicht „Behoben“, auch wenn Alertmanager das noch nicht gemeldet hat', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		expect(await webhook(eingang([{ seit: -60 }], '4'))).toBe(503);
		zustand = {};
		am.liste = [{ teil: { seit: -10 } }];
		await abgleichen();
		await takt({ nachholen: true });
		// Vom ersten Mal weiß noch niemand.
		expect(titel()).toEqual(['Rauch']);
		am.liste = [];
		await abgleichen();
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('was er nur auf seiner Liste hat und nie schickt, meldet Vink nicht', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		am.liste = [{ teil: {} }];
		await abgleichen();
		am.liste = [];
		await abgleichen();
		await takt({ nachholen: true });
		expect(post).toEqual([]);
	});

	it('flattert ein Alarm, hält er zwei Male für eins: Dann genügt die Mitteilung, die noch dasteht', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		await webhook(eingang([{ seit: -300 }], '4'));
		await db.update(alarm).set({ gemeldetAm: new Date(Date.now() - 290_000) });
		// Weg und wieder da, bevor er sich das nächste Mal meldet.
		am.liste = [{ teil: { seit: -100 } }];
		await abgleichen();
		await webhook(eingang([{ seit: -100, ende: true }], '4'));
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('war er die ganze Zeit stumm, bleibt auch sein Ende still, selbst wenn Alertmanager es schickt', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		am.liste = [{ teil: { seit: -100 }, stumm: true }];
		await abgleichen();
		am.liste = [];
		await abgleichen();
		expect(await webhook(eingang([{ seit: -100, ende: true }], '4'))).toBe(200);
		await takt({ nachholen: true });
		expect(post).toEqual([]);
	});
});

const stumm = (name = 'Rauch') => db.insert(stummschaltung).values({ abgleicher: [{ name: 'alertname', value: name, isRegex: false }], beginn: new Date(Date.now() - 1000), ende: new Date(Date.now() + 3600_000), von: 'anna', kommentar: 'Test' });

describe('Stumm bleibt stumm', () => {
	it.each([['eine App', () => app('Rauch'), () => app()], ['Grafana', () => webhook(eingang([{}])), () => webhook(eingang([{ ende: true }]))]])('wer stumm beginnt und endet, meldet sich nie: %s', async (_, an, aus) => {
		await geraet('iphone');
		await stumm();
		await an();
		await aus();
		await db.delete(stummschaltung);
		await takt({ nachholen: true });
		expect(post).toEqual([]);
	});

	it('war er laut und schon vorbei, streicht ihn nicht, wer danach stummschaltet, auch wenn die Entwarnung noch einmal kommt', async () => {
		await geraet('iphone');
		zustand.iphone = 403;
		await webhook(eingang([{}]));
		const ende = eingang([{ ende: true }]);
		await webhook(ende);
		await stumm();
		await webhook(ende);
		zustand = {};
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('nach dem Update klingelt nichts nach, was längst vorbei ist: Aus der Zeit davor steht nichts aus', async () => {
		await geraet('iphone');
		const vor_tagen = new Date(Date.now() - 3 * 86400_000);
		await db.insert(alarm).values({ fingerabdruck: 'schluessel:app:alt', name: 'Alt', schwere: 'critical', zustand: 'behoben', beginn: vor_tagen, ende: vor_tagen, labels: { alertname: 'Alt' }, annotationen: {}, absender: 'schluessel:app' });
		await takt({ nachholen: true });
		expect(post).toEqual([]);
	});

	it('widerruft jemand den Schlüssel, endet still, was damit noch feuerte', async () => {
		await geraet('iphone');
		zustand.iphone = 403;
		const { id } = await schluessel_anlegen({ name: 'App', bereich: 'melden' });
		await stand_uebernehmen(`schluessel:${id}`, stand_lesen({ alarme: [{ labels: { alertname: 'Rauch' } }] }));
		await schluessel_widerrufen(id);
		zustand = {};
		await takt({ nachholen: true });
		expect(await aktive()).toEqual([]);
		expect(post).toEqual([]);
	});
});

describe('Ein Kaputter hält die anderen nicht auf', () => {
	const eintrag = (name: string, mehr: Partial<typeof alarm.$inferInsert> = {}) =>
		db.insert(alarm).values({ fingerabdruck: `schluessel:app:${name}`, name, schwere: 'critical', zustand: 'feuert', beginn: new Date(), labels: { alertname: name }, annotationen: { summary: name }, absender: 'schluessel:app', ...mehr });
	/** Diesen einen nimmt die Datenbank nicht. */
	const lehnt_ab = (name: string) => {
		const echt = db.insert.bind(db);
		vi.spyOn(db, 'insert').mockImplementation(((t: unknown) => {
			const einfuegen = echt(t as never);
			if (t !== alarm) return einfuegen;
			return { values: (w: { name: string }) => { if (w.name === name) throw new Error('value too long'); return einfuegen.values(w as never); } };
		}) as unknown as typeof db.insert);
	};

	it.each<[string, () => Promise<unknown>]>([
		['ohne Labels', () => eintrag('Kaputt', { labels: sql`'null'::jsonb` as never })],
		['mit Labels, die keine sind', () => eintrag('Kaputt', { labels: sql`'[1, {"a": null}]'::jsonb` as never, annotationen: sql`'"Text"'::jsonb` as never })],
		['mit Zahlen statt Texten', () => eintrag('Kaputt', { labels: { alertname: 7, severity: 3 } as never, annotationen: { summary: 5, description: { a: 1 } } as never })],
		['mit einem Beginn, den es nicht gibt', () => eintrag('Kaputt', { beginn: sql`'infinity'` as never })],
		['vorbei, aber ohne Ende', () => eintrag('Kaputt', { zustand: 'behoben', entwarnungOffen: true })]
	])('ein Datensatz %s: Er selbst kommt auch', async (_, anlegen) => {
		await geraet('iphone');
		// Für jede Schaltung sieht Vink die Labels an.
		await stumm('Anderes');
		await eintrag('Vorher');
		await anlegen();
		await eintrag('Nachher');
		await takt({ nachholen: true });
		expect(titel().filter((t) => !t.startsWith('Behoben')).sort()).toEqual(['Kaputt', 'Nachher', 'Vorher'].map((n) => (n === 'Kaputt' ? expect.any(String) : n)));
		expect(post).toHaveLength(_.startsWith('vorbei') ? 4 : 3);
		// Und auch der nächste Stand derselben App geht durch.
		await app('Neu');
		expect(titel()).toContain('Neu');
	});

	it('eine Entwarnung an einem, der feuert, wie sie ein Ausflug auf eine ältere Fassung hinterlässt, räumt Vink weg', async () => {
		await geraet('iphone');
		await eintrag('Ofen', { entwarnungOffen: true, gemeldetAm: new Date(), meldungen: 1 });
		await eintrag('Alt', { zustand: 'behoben', ende: new Date(), entwarnungOffen: true, gemeldetAm: new Date(), meldungen: 1 });
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Behoben: Alt']);
		expect((await aktive()).map((a) => [a.name, a.entwarnungOffen])).toEqual([['Ofen', false]]);
	});

	it('nimmt die Datenbank einen aus der Mitte eines Webhooks nicht, stehen die anderen da, gemeldet sind alle, und der Absender versucht es noch einmal', async () => {
		await geraet('iphone');
		lehnt_ab('Kaputt');
		const e = eingang([{ host: 'a' }, { name: 'Kaputt', host: 'b' }, { host: 'c' }]);
		expect(await webhook(e)).toBe(500);
		expect((await aktive()).map((a) => a.labels.host).sort()).toEqual(['a', 'c']);
		expect(post).toMatchObject([{ text: 'Rauch/a brennt\nKaputt/b brennt\nRauch/c brennt', aktiv: 2 }]);
		// Er versucht es wieder: Es kommt nicht doppelt.
		expect(await webhook(e)).toBe(500);
		await takt({ nachholen: true });
		expect(post).toHaveLength(1);
		vi.mocked(db.insert).mockRestore();
		expect(await webhook(e)).toBe(200);
		expect(await aktive()).toHaveLength(3);
	});

	it('scheitert es an einem Ende, kommt das „Behoben“ dazu erst, wenn es da steht, und davor der Alarm', async () => {
		await geraet('iphone');
		await webhook(eingang([{ host: 'a' }]));
		lehnt_ab('Kaputt');
		const e = eingang([{ host: 'a', ende: true }, { name: 'Kaputt', host: 'b', seit: -60, ende: true }]);
		expect(await webhook(e)).toBe(500);
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
		vi.mocked(db.insert).mockRestore();
		expect(await webhook(e)).toBe(200);
		expect(post.slice(2).map((p) => [p.schwere, p.text])).toEqual([['critical', 'Kaputt/b brennt'], ['behoben', 'Kaputt/b brennt']]);
	});

	it('reißt die Verbindung zur Datenbank zwischen dem alten und dem neuen Mal, feuert das alte danach nicht für immer', async () => {
		await geraet('iphone');
		await webhook(eingang([{ seit: -60 }]));
		lehnt_ab('Rauch');
		expect(await webhook(eingang([{ seit: -10 }]))).toBe(500);
		vi.mocked(db.insert).mockRestore();
		expect(await webhook(eingang([{ seit: -10 }]))).toBe(200);
		expect(await aktive()).toHaveLength(1);
	});

	it('ist er allein, geht er trotzdem hinaus: Auch bei voller Platte erfährt es jemand', async () => {
		await geraet('iphone');
		lehnt_ab('Rauch');
		expect(await webhook(eingang([{}]))).toBe(500);
		expect(await webhook(eingang([{}]))).toBe(500);
		expect(titel()).toEqual(['Rauch']);
		expect(await webhook(eingang([{ name: 'Rauch', host: 'keller' }]))).toBe(500);
		expect(post.map((p) => p.text)).toEqual(['Rauch/nas brennt', 'Rauch/keller brennt']);
	});

	it('steckt er im Stand einer App, gilt der Rest, und die App erfährt es', async () => {
		await geraet('iphone');
		await app('Alt');
		lehnt_ab('Kaputt');
		await expect(app('Vorher', 'Kaputt', 'Nachher')).rejects.toThrow('value too long');
		expect((await aktive()).map((a) => a.name).sort()).toEqual(['Nachher', 'Vorher']);
		expect(titel()).toEqual(expect.arrayContaining(['Alt', 'Vorher', 'Nachher', 'Behoben: Alt']));
	});

	it('steht er auf der Liste von Alertmanager, gilt sie für die anderen, er selbst ist nicht vorbei, und „Alles ruhig“ sagt Vink nicht', async () => {
		const am = await alertmanager();
		am.liste = [{ teil: { name: 'Kaputt' } }, { teil: { name: 'Vorbei' } }];
		await abgleichen();
		const echt = db.update.bind(db);
		vi.spyOn(db, 'update').mockImplementation(((t: unknown) => {
			const u = echt(t as never);
			return { set: (w: { labels?: { alertname: string } }) => { if (w.labels?.alertname === 'Kaputt') throw new Error('value too long'); return u.set(w as never); } };
		}) as unknown as typeof db.update);
		am.liste = [{ teil: { name: 'Kaputt' } }, { teil: { name: 'Neu' } }];
		await abgleichen();
		vi.mocked(db.update).mockRestore();
		expect((await aktive()).map((a) => a.name).sort()).toEqual(['Kaputt', 'Neu']);
		expect(abgleich_stand()).toMatchObject({ ok: false, fehler: 'value too long' });
	});

	it('scheitert eine Art, gehen die anderen hinaus', async () => {
		await geraet('iphone');
		for (const n of ['A', 'Kaputt', 'B']) await eintrag(n);
		const echt = db.insert.bind(db);
		vi.spyOn(db, 'insert').mockImplementation(((t: unknown) => {
			const einfuegen = echt(t as never);
			return t === meldung ? { values: (w: { name: string }) => { if (w.name === 'Kaputt') throw new Error('No space left on device'); return einfuegen.values(w as never); } } : einfuegen;
		}) as unknown as typeof db.insert);
		await expect(takt({ nachholen: true })).rejects.toThrow('No space');
		expect(titel().sort()).toEqual(['A', 'B', 'Kaputt']);
		await takt({ nachholen: true }).catch(() => undefined);
		expect(post).toHaveLength(3);
	});

	it('lässt sich „stumm“ gerade nicht nachziehen, geht trotzdem hinaus, was hinaus muss', async () => {
		await geraet('iphone');
		await stand_uebernehmen('schluessel:app', []);
		await eintrag('Rauch', { unterdrueckt: true });
		await eintrag('Wasser');
		const echt = db.update.bind(db);
		vi.spyOn(db, 'update').mockImplementation(((t: unknown) => {
			const u = echt(t as never);
			return t === alarm ? { set: (w: object) => { if ('unterdrueckt' in w) throw new Error('Connection terminated'); return u.set(w as never); } } : u;
		}) as unknown as typeof db.update);
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Wasser']);
	});
});

describe('Ein Gerät, das hängt', () => {
	const zehn = Array.from({ length: 10 }, (_, i) => `W${i}`);

	it.each([['aus einem Stand', () => app(...zehn)], ['aus zehn Webhooks', () => Promise.all(zehn.map((name) => webhook(eingang([{ name }]))))]])('hält ein gesundes nicht auf: zehn Alarme %s', async (_, schicken) => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		const start = Date.now();
		await vorspulen(schicken);
		expect(titel('iphone').sort()).toEqual(zehn);
		for (const p of post) expect(p.um - start, p.titel).toBeLessThan(1000);
	});

	it('auch bei derselben Art nur einen Augenblick, und nicht noch einmal', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		const start = Date.now();
		await vorspulen(() => Promise.all(zehn.map((host) => webhook(eingang([{ host }])))));
		expect(titel('iphone')).toHaveLength(10);
		expect(post.at(-1)!.um - start).toBeLessThan(2500);
	});

	it('will das gesunde nur Kritisches, wartet es auch dann nicht, wenn das andere mit einer Warnung hängt', async () => {
		await geraet('iphone', { umfang: 'kritisch' });
		await geraet('ipad');
		zustand.ipad = 'haengt';
		const start = Date.now();
		await vorspulen(() => Promise.all([stand_uebernehmen('schluessel:x', stand_lesen({ alarme: [{ labels: { alertname: 'Tor', severity: 'warning' } }] })), app('Rauch')]));
		expect(titel('iphone')).toEqual(['Rauch']);
		expect(post[0].um - start).toBeLessThan(1000);
	});

	it('hängt das einzige, warten zehn Alarme zusammen nicht länger auf den Ersatzweg als zwei', async () => {
		await mit_ersatz();
		await geraet('iphone');
		zustand.iphone = 'haengt';
		const start = Date.now();
		expect(await vorspulen(() => app(...zehn))).toBeLessThan(12);
		expect(Date.now() - start).toBeGreaterThan(0);
		expect(ueber_ersatz().sort()).toEqual(zehn.map((n) => `firing ${n}`));
		// Danach weiß Vink Bescheid: Die nächsten zehn brauchen nur noch einen kurzen Versuch.
		ersatz.anfragen.length = 0;
		expect(await vorspulen(() => app(...zehn, ...zehn.map((n) => `X${n}`)))).toBeLessThan(4);
		expect(ersatz.anfragen).toHaveLength(10);
	});

	it('reißt nur eine Antwort ab, kommen die nächsten trotzdem gleich an, ohne Umweg', async () => {
		await mit_ersatz();
		await geraet('iphone');
		sendNotification.mockImplementationOnce(() => new Promise(() => {}));
		expect(await vorspulen(() => app(...zehn))).toBeLessThan(10);
		expect(titel()).toHaveLength(9);
		expect(ersatz.anfragen).toHaveLength(1);
	});

	it('nimmt es einem anderen beim selben Dienst nichts von dessen Zeit', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand = { iphone: 'langsam', ipad: 'haengt' };
		await vorspulen(() => app('A'));
		// Drei Sekunden sind dem iPhone genug, auch gleich danach.
		await vorspulen(() => app('A', 'B'));
		expect(titel('iphone')).toEqual(['A', 'B']);
	});

	it('hält auch die Zusammenfassung am Morgen für die anderen nicht auf', async () => {
		await geraet('ipad', { ruheVon: 22, ruheBis: 7, ruheVerpasst: 2 });
		await geraet('iphone', { ruheVon: 22, ruheBis: 7, ruheVerpasst: 1 });
		zustand.ipad = 'haengt';
		const start = Date.now();
		await vorspulen(() => nachtruhe_pruefen(new Date('2026-12-20T09:00:00Z')));
		expect(post).toMatchObject([{ an: 'iphone', titel: 'Während der Nachtruhe' }]);
		expect(post[0].um - start).toBeLessThan(1000);
	});

	it('antwortet es erst spät, bekommt es die Mitteilung noch, und im Verlauf stehen beide', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'langsam';
		expect(await vorspulen(() => app('Rauch'))).toBeLessThan(2);
		expect(post.map((p) => p.an)).toEqual(['iphone', 'ipad']);
		expect(await verlauf()).toEqual(['Rauch: 2 Gerät(e)']);
	});

	it('bekommt jedes seine Mitteilungen in der richtigen Reihenfolge, Kritisches zuerst', async () => {
		await geraet('iphone');
		const los = besetzt('iphone');
		const laeuft = [app('Block')];
		await bis(async () => sendNotification.mock.calls.length === 1);
		laeuft.push(stand_uebernehmen('schluessel:x', stand_lesen({ alarme: ['T1', 'T2'].map((n) => ({ labels: { alertname: n, severity: 'warning' }, annotations: { summary: n } })) })));
		await bis(async () => (await aktive()).length === 3);
		laeuft.push(app('Block', 'Rauch') as never);
		await bis(async () => (await aktive()).length === 4);
		await new Promise((f) => setTimeout(f, 50));
		los();
		await Promise.all(laeuft);
		expect(titel()).toEqual(['Block', 'Rauch', 'T1', 'T2']);
		// Die Zahl gehört zur Folge: Wer später gezählt hat, zählt.
		const [juengste] = [...post].sort((a, b) => b.folge - a.folge);
		expect(juengste.aktiv).toBe(4);
	});

	it('Zahl und Folge gehören zusammen: Wer früher gezählt hat, bekommt die kleinere, auch wenn die Datenbank trödelt', async () => {
		await geraet('iphone');
		const echt = db.select.bind(db);
		let erste = true;
		vi.spyOn(db, 'select').mockImplementation(((was?: Record<string, unknown>) => {
			const abfrage = echt(was as never) as unknown as { from: (t: unknown) => { where: (w: unknown) => Promise<unknown> } };
			if (!was || !('laut' in was) || !erste) return abfrage;
			erste = false;
			return { from: (t: unknown) => ({ where: async (w: unknown) => { const r = await abfrage.from(t).where(w); await new Promise((f) => setTimeout(f, 60)); return r; } }) };
		}) as unknown as typeof db.select);
		const a = stand_uebernehmen('schluessel:a', stand_lesen({ alarme: [{ labels: { alertname: 'A' } }] }));
		await bis(async () => !erste);
		await Promise.all([a, stand_uebernehmen('schluessel:b', stand_lesen({ alarme: [{ labels: { alertname: 'B' } }] }))]);
		expect([...post].sort((x, y) => x.folge - y.folge).map((p) => p.aktiv)).toEqual([1, 2]);
	});

	it('hängt auch der Ersatzweg, wartet niemand zehnmal, und danach kommt alles nach', async () => {
		await ersatz.zu();
		zu = [];
		const echt = globalThis.fetch;
		let haengt = true;
		const erreicht: string[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
			if (!String(url).includes('ersatz.example.org')) return echt(url, init);
			if (haengt) return new Promise((_, nein) => init!.signal!.addEventListener('abort', () => nein(init!.signal!.reason)));
			erreicht.push(JSON.parse(String(init!.body)).groupLabels.alertname);
			return new Response('{}');
		});
		vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
			const c = new AbortController();
			setTimeout(() => c.abort(new DOMException('zu lange', 'TimeoutError')), ms);
			return c.signal;
		});
		await verbinden('ersatz', 'http://ersatz.example.org/hook');
		expect(await vorspulen(() => app(...zehn))).toBeLessThan(12);
		expect(erreicht).toEqual([]);
		haengt = false;
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
		await takt({ nachholen: true });
		expect(erreicht.sort()).toEqual(zehn);
	});
});

describe('Was einem Gerät fehlt, weil es gerade nicht antwortet, kommt nach', () => {
	const sechs = Array.from({ length: 6 }, (_, i) => `Brand${i + 1}`);

	it.each([
		['hängt', 'haengt' as const],
		['bekommt 429', 429],
		['bekommt 503', 503],
		['verliert die Leitung', 'reisst' as const]
	])('auch wenn ein anderes es längst hat, der Reihe nach: Es %s', async (_, wie) => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = wie;
		const laeuft: Promise<unknown>[] = [];
		for (const name of sechs) {
			laeuft.push(webhook(eingang([{ name }])));
			await vergehen(0.3);
		}
		await vergehen(10.5);
		expect(titel('iphone')).toEqual(sechs);
		expect(titel('ipad')).toEqual([]);
		expect((await verlauf()).sort()).toEqual(sechs.map((n) => `${n}: 1 Gerät(e)`));
		delete zustand.ipad;
		await vergehen(45);
		await Promise.all(laeuft);
		expect(titel('ipad')).toEqual(sechs);
		expect((await verlauf()).sort()).toEqual(sechs.map((n) => `${n}: 2 Gerät(e)`));
		// Und nur einmal.
		await takt({ nachholen: true });
		await vergehen(600);
		expect(post).toHaveLength(12);
	});

	it('das Kritische zuerst, und danach ist alles wieder wie immer', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		void stand_uebernehmen('schluessel:x', stand_lesen({ alarme: ['T1', 'T2'].map((n) => ({ labels: { alertname: n, severity: 'warning' }, annotations: { summary: n } })) }));
		await vergehen(1);
		void app('Rauch');
		await vergehen(20);
		delete zustand.ipad;
		// Neues ist zugleich der nächste Versuch.
		await app('Rauch', 'Wasser');
		await vergehen(1);
		expect(titel('ipad')).toEqual(['Rauch', 'Wasser', 'T1', 'T2']);
	});

	it('ein kurzer Brand als Alarm und danach „Behoben“, eine kurze Warnung nur noch als „Behoben“', async () => {
		await geraet('iphone');
		await geraet('ipad');
		await geraet('uhr', { entwarnungen: false });
		zustand = { ipad: 'haengt', uhr: 'haengt' };
		const warnung = (an: boolean) => stand_uebernehmen('schluessel:x', stand_lesen({ alarme: an ? [{ labels: { alertname: 'Tor', severity: 'warning' }, annotations: { summary: 'Tor' } }] : [] }));
		void Promise.all([app('Rauch'), warnung(true)]);
		await vergehen(15);
		void Promise.all([app(), warnung(false)]);
		await vergehen(15);
		zustand = {};
		await vergehen(120);
		expect(titel('ipad')).toEqual(['Rauch', 'Behoben: Rauch', 'Behoben: Tor']);
		// Wer keine Entwarnungen will, erfährt den Alarm, mit der Zahl von jetzt.
		expect(titel('uhr')).toEqual(['Rauch', 'Tor']);
		expect(post.filter((p) => p.an === 'uhr').map((p) => p.aktiv)).toEqual([0, 0]);
	});

	it('zwei kritische derselben Art hintereinander: Der zweite nimmt ihm den ersten nicht, und am Ende steht der zweite da', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		void app('Rauch/keller');
		await vergehen(12);
		void app();
		await vergehen(3);
		void app('Rauch/dach');
		await vergehen(3);
		delete zustand.ipad;
		await vergehen(60);
		const ipad = post.filter((p) => p.an === 'ipad');
		expect(ipad.map((p) => p.text)).toEqual(['Rauch/keller brennt', 'Rauch/dach brennt']);
		expect(ipad[1].folge).toBeGreaterThan(ipad[0].folge);
	});

	it('fehlen ihm „Keller und Dach brennen“ und danach „Dach brennt“, klingelt es fürs Dach nur einmal', async () => {
		await geraet('iphone');
		await geraet('ipad');
		await app('Rauch/keller');
		zustand = { iphone: 503, ipad: 503 };
		void app('Rauch/keller', 'Rauch/dach');
		await vergehen(10);
		void app('Rauch/dach');
		await vergehen(10);
		zustand = {};
		await vergehen(100);
		for (const g of ['iphone', 'ipad']) expect(post.filter((p) => p.an === g).map((p) => p.text)).toEqual(['Rauch/keller brennt', 'Rauch/keller brennt\nRauch/dach brennt']);
		// Und es gilt als gemeldet.
		for (let i = 0; i < 3; i++) await takt({ nachholen: true });
		expect(post).toHaveLength(4);
		await app();
		expect(titel('ipad').at(-1)).toBe('Behoben: Rauch');
	});

	it('„Dach brennt, Keller vorbei“ ist nicht dasselbe wie „Keller und Dach brennen“: Auch vom Keller erfährt es', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 503;
		void webhook(eingang([{ host: 'keller' }, { host: 'dach' }]));
		await vergehen(10);
		void webhook(eingang([{ host: 'keller', ende: true }, { host: 'dach' }]));
		await vergehen(10);
		zustand = {};
		await vergehen(100);
		for (const g of ['iphone', 'ipad']) expect(post.filter((p) => p.an === g).map((p) => p.text)).toEqual(['Rauch/keller brennt\nRauch/dach brennt', 'Rauch/dach brennt\n1 davon behoben']);
	});

	it('was in einer späteren Mitteilung ganz enthalten ist, klingelt nicht eigens, auch wenn daneben noch etwas anderes brennt', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 503;
		// Grafana kann eine Alarmart auf mehrere Gruppen verteilen, jede kommt für sich.
		for (const hosts of [['keller'], ['garage'], ['keller', 'dach']]) {
			void webhook(eingang(hosts.map((host) => ({ host }))));
			await vergehen(5);
		}
		zustand = {};
		await vergehen(100);
		expect(post.filter((p) => p.an === 'ipad').map((p) => p.text)).toEqual(['Rauch/garage brennt', 'Rauch/keller brennt\nRauch/dach brennt']);
	});

	it('brennt es im Keller ein zweites Mal, ist das eine eigene Mitteilung', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		void app('Rauch/keller', 'Rauch/dach');
		await vergehen(15);
		void app();
		await vergehen(1);
		void app('Rauch/keller');
		await vergehen(1);
		void app();
		await vergehen(1);
		zustand = {};
		await vergehen(100);
		expect(post.filter((p) => p.an === 'ipad').map((p) => `${p.titel}: ${p.text.replaceAll('\n', ', ')}`)).toEqual([
			'Rauch: Rauch/keller brennt, Rauch/dach brennt',
			'Rauch: Rauch/keller brennt',
			'Behoben: Rauch: Rauch/keller brennt'
		]);
	});

	/** Wie er im Text steht, damit sich zwei Male desselben unterscheiden lassen. */
	const mal = (text: string, teile: Teil[], fassung = '1') => {
		const e = eingang(teile, fassung);
		e.alerts[0].annotations.description = text;
		return e;
	};
	const texte = (an = 'iphone') => post.filter((p) => p.an === an).map((p) => `${p.titel}: ${p.text.replaceAll('\n', ', ')}`);

	it('kommt das zweite Mal an, kommt das erste nicht hinterher, auch wenn inzwischen jemand stummschaltet, und danach klingelt es nicht noch einmal', async () => {
		await geraet('iphone');
		zustand.iphone = 503;
		void webhook(mal('erstes Mal', [{ seit: -60 }]));
		await vergehen(3);
		void webhook(mal('zweites Mal', [{ seit: -10 }]));
		await vergehen(3);
		await stumm();
		await takt();
		zustand = {};
		await vergehen(1500);
		expect(texte()).toEqual(['Rauch: zweites Mal']);
		await db.delete(stummschaltung);
		await takt({ nachholen: true });
		expect(texte()).toEqual(['Rauch: zweites Mal']);
		expect((await db.select().from(alarm).orderBy(alarm.beginn)).map((a) => [a.zustand, a.gemeldetAm !== null, a.entwarnungOffen, a.meldungen])).toEqual([['behoben', true, false, 1], ['feuert', true, false, 1]]);
	});

	it('auch nicht bei einem verbundenen Alertmanager, und was daneben noch niemand weiß, kommt für sich', async () => {
		await alertmanager();
		await geraet('iphone');
		// Abgelehnt: Davon bleibt beim Gerät nichts liegen.
		zustand.iphone = 403;
		await webhook(mal('erstes Mal', [{ seit: -60 }, { host: 'dach', seit: -60 }], '4'));
		await db.update(alarm).set({ zustand: 'behoben', ende: new Date(), entwarnungOffen: true });
		zustand.iphone = 503;
		void webhook(mal('zweites Mal', [{ seit: -10 }], '4'));
		await vergehen(3);
		zustand = {};
		await vergehen(100);
		void takt({ nachholen: true });
		await vergehen(100);
		expect(texte()).toEqual(['Rauch: zweites Mal', 'Rauch: Rauch/dach brennt', 'Behoben: Rauch: Rauch/dach brennt']);
	});

	it('ist das zweite Mal stumm, wartet das erste, bis auch das gemeldet oder vorbei ist', async () => {
		await geraet('iphone');
		zustand.iphone = 403;
		await webhook(mal('erstes Mal', [{ seit: -60 }]));
		await stumm();
		await webhook(mal('zweites Mal', [{ seit: -10 }]));
		zustand = {};
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		await takt({ nachholen: true });
		expect(texte()).toEqual([]);
		await webhook(mal('zweites Mal', [{ seit: -10, ende: true }]));
		await takt({ nachholen: true });
		expect(texte()).toEqual(['Rauch: erstes Mal', 'Behoben: Rauch: erstes Mal']);
	});

	it.each([['schickt es noch einmal', true], ['hat es schon vergessen', false]])('kommt „Behoben“ erst später an, weiß Vink, dass es dasteht: Brennt derselbe danach nur kurz, kommt auch das als Alarm. Alertmanager %s', async (_, wieder) => {
		await alertmanager();
		await geraet('iphone');
		expect(await webhook(mal('erstes Mal', [{ seit: -60 }], '4'))).toBe(200);
		zustand.iphone = 503;
		const ende = mal('erstes Mal', [{ seit: -60, ende: true, bis: -1 }], '4');
		const erster = webhook(ende);
		await vergehen(3);
		expect(await erster).toBe(503);
		zustand = {};
		await vergehen(30);
		expect(texte()).toEqual(['Rauch: erstes Mal', 'Behoben: Rauch: erstes Mal']);
		if (wieder) expect(await webhook(ende)).toBe(200);
		// Gemeldet und entwarnt, das sind zwei.
		expect((await zeile('nas'))!.meldungen).toBe(2);
		expect(await webhook(mal('zweites Mal', [{ seit: 1, ende: true, bis: 5 }], '4'))).toBe(200);
		expect(texte()).toEqual(['Rauch: erstes Mal', 'Behoben: Rauch: erstes Mal', 'Rauch: zweites Mal', 'Behoben: Rauch: zweites Mal']);
	});

	it('will „Behoben“ nur ein Gerät und bekommt es das erst später, kommt es dort einmal', async () => {
		await geraet('iphone');
		await geraet('uhr', { entwarnungen: false });
		zustand = { iphone: 403, uhr: 403 };
		await app('Rauch');
		await app();
		zustand = { iphone: 503 };
		await vergehen(60);
		void takt({ nachholen: true });
		await vergehen(20);
		expect(titel('uhr')).toEqual(['Rauch']);
		zustand = {};
		await vergehen(100);
		await takt({ nachholen: true });
		expect(titel('iphone')).toEqual(['Rauch', 'Behoben: Rauch']);
		expect(await verlauf()).toEqual(['Rauch: 2 Gerät(e)', 'Behoben: Rauch: 1 Gerät(e)']);
	});

	it('was etwas anderes sagt, hat im Verlauf eine eigene Zeile und auf dem Gerät eine eigene `nr`, auch wenn beides niemanden erreicht', async () => {
		await geraet('iphone');
		const beide = eingang([{ host: 'keller' }, { host: 'dach' }]);
		await webhook(beide);
		zustand.iphone = 503;
		void webhook(beide);
		await vergehen(3);
		void webhook(eingang([{ host: 'keller', ende: true }, { host: 'dach' }]));
		await vergehen(3);
		// Dasselbe Wort, ein anderes Mal.
		void app('Wasser');
		await vergehen(3);
		void app();
		await vergehen(1);
		void app('Wasser');
		await vergehen(3);
		expect(await verlauf()).toEqual(['Rauch: 1 Gerät(e)', 'Rauch: niemand', 'Rauch: niemand', 'Wasser: niemand', 'Wasser: niemand']);
		zustand = {};
		await vergehen(100);
		expect(texte()).toEqual(['Rauch: Rauch/keller brennt, Rauch/dach brennt', 'Rauch: Rauch/keller brennt, Rauch/dach brennt', 'Rauch: Rauch/dach brennt, 1 davon behoben', 'Wasser: Wasser brennt']);
		expect(new Set(post.map((p) => p.nr)).size).toBe(4);
	});

	it('hat Alertmanager aufgelegt und schickt danach nur noch einen von zweien, klingelt es für den nicht noch einmal', async () => {
		await alertmanager();
		await geraet('iphone');
		const e = eingang([{ seit: -5 }, { host: 'dach', seit: -5 }], '4');
		await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x', AbortSignal.abort());
		expect(await webhook(eingang([{ host: 'dach', seit: -5 }], '4'))).toBe(200);
		expect(texte()).toEqual(['Rauch: Rauch/nas brennt, Rauch/dach brennt']);
	});

	it('und wartet das frühere schon hinter dem späteren, fällt es weg, sobald das da ist', async () => {
		await geraet('iphone');
		zustand.iphone = 503;
		void webhook(mal('erstes Mal', [{ seit: -60 }]));
		await vergehen(3);
		void webhook(mal('zweites Mal', [{ seit: -10 }, { host: 'dach', seit: -10 }]));
		await vergehen(3);
		await stumm();
		// Laut ist jetzt nur noch, was schon vorbei ist.
		await vergehen(70);
		void takt({ nachholen: true });
		await vergehen(3);
		expect((await verlauf()).length).toBe(2);
		zustand = {};
		await vergehen(300);
		expect(texte()).toEqual(['Rauch: zweites Mal, Rauch/dach brennt']);
	});

	it('nicht mehr, wenn ihn der Ersatzweg schon zugestellt hat', async () => {
		await mit_ersatz();
		await geraet('iphone');
		zustand.iphone = 'haengt';
		void app('Rauch');
		await vergehen(30);
		expect(ueber_ersatz()).toEqual(['firing Rauch']);
		delete zustand.iphone;
		await app('Rauch', 'Wasser');
		await vergehen(300);
		expect(titel()).toEqual(['Wasser']);
	});

	it('fehlt ihm noch „Behoben“ vom vorigen Mal, kommt das vor dem neuen Alarm an und nicht danach, auch wenn nebenan etwas brennt', async () => {
		await geraet('iphone');
		await geraet('ipad');
		// Alertmanager kann eine Alarmart auf mehrere Gruppen verteilen, jede kommt für sich.
		await webhook(eingang([{ host: 'dach' }]));
		await webhook(eingang([{ host: 'keller', seit: -60 }]));
		zustand.ipad = 503;
		void webhook(eingang([{ host: 'keller', seit: -60, ende: true, bis: -1 }]));
		await vergehen(3);
		void webhook(eingang([{ host: 'keller', seit: 1 }]));
		await vergehen(3);
		zustand = {};
		await vergehen(60);
		for (const g of ['iphone', 'ipad']) expect(texte(g)).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt', 'Behoben: Rauch: Rauch/keller brennt', 'Rauch: Rauch/keller brennt']);
		const [, , vorbei, neu] = post.filter((p) => p.an === 'ipad');
		expect(neu.folge).toBeGreaterThan(vorbei.folge);
	});

	it('geht „Behoben“ über den Ersatzweg, weil gerade kein Gerät antwortet, bekommt es trotzdem jedes, dem der Alarm noch fehlt', async () => {
		await mit_ersatz();
		await geraet('iphone');
		await geraet('ipad');
		zustand.iphone = 503;
		void app('Rauch');
		await vergehen(3);
		expect(titel('ipad')).toEqual(['Rauch']);
		zustand.ipad = 503;
		void app();
		await vergehen(3);
		expect(ueber_ersatz()).toEqual(['resolved Rauch']);
		zustand = {};
		await vergehen(300);
		expect(titel('iphone')).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('und ist der Ersatzweg auch kaputt, behält ihn das Gerät: Dann ist er gemeldet, und niemand schickt ihn noch einmal', async () => {
		await mit_ersatz();
		ersatz_geht = false;
		await geraet('iphone');
		await geraet('leise', { ruheVon: 0, ruheBis: 23, umfang: 'alle' });
		zustand = { iphone: 'haengt', leise: 'haengt' };
		void app('Rauch');
		await vergehen(20);
		expect(await verlauf()).toEqual(['Rauch: niemand']);
		void app();
		await vergehen(1);
		zustand = {};
		await vergehen(20);
		// Auch das „Behoben“ wartet nicht auf den nächsten Takt.
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
		expect((await verlauf())[0]).toBe('Rauch: 2 Gerät(e)');
		for (let i = 0; i < 3; i++) await takt({ nachholen: true });
		await vergehen(300);
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
		expect((await db.select().from(alarm)).map((a) => [a.gemeldetAm !== null, a.entwarnungOffen, a.meldungen])).toEqual([[true, false, 1]]);
	});

	it('auch bei einem verbundenen Alertmanager: Sein nächster Versuch findet ihn erledigt', async () => {
		await alertmanager();
		await geraet('iphone');
		zustand.iphone = 503;
		const e = eingang([{ seit: -5 }], '4');
		const erster = webhook(e);
		await vergehen(3);
		expect(await erster).toBe(503);
		delete zustand.iphone;
		await vergehen(30);
		expect(titel()).toEqual(['Rauch']);
		// Er weiß noch nicht, dass es ankam. Vermerkt ist es erst danach.
		expect((await zeile('nas'))!.gemeldetAm).toBeNull();
		expect(await webhook(e)).toBe(200);
		expect((await zeile('nas'))!.meldungen).toBe(1);
		// Die nächste Erinnerung ist wieder eine.
		expect(await webhook(e)).toBe(200);
		expect(titel()).toEqual(['Rauch', 'Rauch']);
	});

	it('kommt er auf zwei Geräten verschieden spät an, ist die nächste Erinnerung trotzdem wieder eine', async () => {
		await geraet('iphone');
		await geraet('ipad');
		await geraet('leise', { ruheVon: 0, ruheBis: 23, umfang: 'alle' });
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-12-20T12:00:00Z') });
		zustand = { iphone: 503, ipad: 503 };
		const e = eingang([{}]);
		e.alerts[0].labels.severity = 'warning';
		void webhook(e);
		await vergehen(10);
		delete zustand.iphone;
		await vergehen(60);
		zustand = {};
		await vergehen(130);
		expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], ['Rauch']]);
		// Wer Nachtruhe hat, dem fehlt eine Mitteilung, nicht zwei.
		expect((await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'leise')))[0].ruheVerpasst).toBe(1);
		void webhook(e);
		await vergehen(2);
		expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch', 'Rauch'], ['Rauch', 'Rauch']]);
	});

	it('ist das Gerät ganz weg, erfährt Vink das einmal und fragt nicht für jeden Alarm noch einmal', async () => {
		await mit_ersatz();
		await geraet('iphone');
		zustand.iphone = 410;
		await app('A', 'B', 'C', 'D');
		expect(sendNotification).toHaveBeenCalledTimes(1);
		expect(ueber_ersatz().sort()).toEqual(['firing A', 'firing B', 'firing C', 'firing D']);
	});

	it('holt der Takt dieselbe gerade noch einmal hervor, klingelt es trotzdem nur einmal', async () => {
		await geraet('iphone');
		zustand.iphone = 503;
		void app('Rauch');
		await vergehen(56);
		// Der Versuch aus der Schlange ist unterwegs, da kommt der Takt.
		const los = besetzt('iphone');
		const vorher = sendNotification.mock.calls.length;
		while (sendNotification.mock.calls.length === vorher) await vergehen(1);
		void takt({ nachholen: true });
		await vergehen(1);
		los();
		await vergehen(200);
		expect(titel()).toEqual(['Rauch']);
		expect(await verlauf()).toEqual(['Rauch: 1 Gerät(e)']);
	});

	/** Wer als Nächstes wissen will, welche Geräte es gibt, erfährt es erst mit `los()`. */
	function geraete_spaeter() {
		const echt = db.select.bind(db);
		let los = () => {};
		const warten = new Promise<void>((f) => (los = f));
		let gefragt = false;
		vi.spyOn(db, 'select').mockImplementation(((...a: []) => {
			const abfrage = echt(...a);
			const from = abfrage.from.bind(abfrage);
			return Object.assign(abfrage, { from: (t: typeof pushAnmeldung) => (t === pushAnmeldung && !gefragt ? ((gefragt = true), warten.then(() => from(t))) : from(t)) });
		}) as unknown as typeof db.select);
		return { los, gefragt: () => gefragt };
	}

	it('auch wenn der Takt schon gelesen hat, was fehlt, und erst danach dazu kommt', async () => {
		await geraet('iphone');
		zustand.iphone = 503;
		void app('Rauch');
		await vergehen(56);
		const geraete = geraete_spaeter();
		void takt({ nachholen: true });
		await vergehen(1);
		expect(geraete.gefragt()).toBe(true);
		zustand = {};
		await vergehen(20);
		expect(titel()).toEqual(['Rauch']);
		geraete.los();
		await vergehen(5);
		expect(titel()).toEqual(['Rauch']);
	});

	it('kommt „Behoben“ an, während Alertmanager es noch einmal schickt, zählt es einmal', async () => {
		await alertmanager();
		await geraet('iphone');
		await webhook(mal('erstes Mal', [{ seit: -60 }], '4'));
		zustand.iphone = 503;
		const ende = mal('erstes Mal', [{ seit: -60, ende: true, bis: -1 }], '4');
		void webhook(ende);
		await vergehen(56);
		const geraete = geraete_spaeter();
		const zweiter = webhook(ende);
		await vergehen(1);
		expect(geraete.gefragt()).toBe(true);
		zustand = {};
		await vergehen(20);
		geraete.los();
		expect(await zweiter).toBe(200);
		await vergehen(5);
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
		expect((await zeile('nas'))!.meldungen).toBe(2);
	});

	it('eine Erinnerung, die erst später ankommt, kommt mit dem zweiten Versuch ihres Absenders nicht noch einmal', async () => {
		await geraet('iphone');
		const e = eingang([{}]);
		expect(await webhook(e)).toBe(200);
		zustand.iphone = 503;
		const erinnerung = webhook(e);
		await vergehen(3);
		expect(await erinnerung).toBe(503);
		zustand = {};
		await vergehen(30);
		expect(await webhook(e)).toBe(200);
		expect(titel()).toEqual(['Rauch', 'Rauch']);
		// Und die nächste ist wieder eine.
		expect(await webhook(e)).toBe(200);
		expect(titel()).toEqual(['Rauch', 'Rauch', 'Rauch']);
	});

	it('mit derselben `nr` bei jedem Versuch: Ging nur die Antwort verloren, hat das Gerät ihn schon', async () => {
		await geraet('iphone');
		zustand.iphone = 'antwortet nicht';
		void app('Rauch');
		await vergehen(70);
		void takt({ nachholen: true });
		await vergehen(70);
		void takt({ nachholen: true });
		await vergehen(20);
		expect(post.length).toBeGreaterThan(4);
		expect(new Set(post.map((p) => p.nr)).size).toBe(1);
		expect(post.map((p) => p.folge)).toEqual([...post.map((p) => p.folge)].sort((a, b) => a - b));
	});

	it.each<[string, () => Promise<unknown>]>([
		['ist es abgemeldet', () => db.delete(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'ipad'))],
		['will es nur noch Kritisches', () => db.update(pushAnmeldung).set({ umfang: 'kritisch' }).where(eq(pushAnmeldung.geraetename, 'ipad'))],
		['hat es inzwischen Nachtruhe', () => db.update(pushAnmeldung).set({ ruheVon: 0, ruheBis: 23 }).where(eq(pushAnmeldung.geraetename, 'ipad'))],
		['ist es zwölf Stunden her', async () => void vi.setSystemTime(Date.now() + 12 * 3600_000)]
	])('%s, kommt eine Warnung nicht mehr nach', async (was, aendern) => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-12-20T12:00:00Z') });
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		void stand_uebernehmen('schluessel:x', stand_lesen({ alarme: [{ labels: { alertname: 'Tor', severity: 'warning' }, annotations: { summary: 'Tor' } }] }));
		await vergehen(12);
		await aendern();
		delete zustand.ipad;
		await vergehen(200);
		expect(titel('iphone')).toEqual(['Tor']);
		expect(titel('ipad')).toEqual([]);
		if (was.includes('Nachtruhe')) expect((await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'ipad')))[0].ruheVerpasst).toBe(1);
	});

	it('Kritisches hebt der Push-Dienst so lange auf wie alles andere, gerechnet ab dem ersten Versuch', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		void app('Rauch');
		await vergehen(100);
		delete zustand.ipad;
		await vergehen(200);
		expect(post.map((p) => p.an)).toEqual(['iphone', 'ipad']);
		expect(post[0].ttl).toBe(12 * 3600);
		expect(post[1].ttl).toBeGreaterThan(12 * 3600 - 310);
		expect(post[1].ttl).toBeLessThan(12 * 3600 - 100);
	});

	it('beim Beenden wartet Vink darauf nicht, und danach versucht es nichts mehr', async () => {
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 'haengt';
		void app('Rauch');
		await vergehen(100);
		let zu = false;
		void stoppen().then(() => (zu = true));
		await vergehen(0.5);
		expect(zu).toBe(true);
		const versuche = sendNotification.mock.calls.length;
		delete zustand.ipad;
		await vergehen(600);
		expect(sendNotification).toHaveBeenCalledTimes(versuche);
	});

	it('eine Probe aus den Einstellungen nicht: Wer sie angefordert hat, weiß längst, dass sie nicht ankam', async () => {
		await geraet('iphone');
		zustand.iphone = 503;
		const lauf = an_benutzer(person, { titel: 'Probe' });
		await vergehen(3);
		expect(await lauf).toBe(0);
		delete zustand.iphone;
		await vergehen(300);
		expect(post).toEqual([]);
	});
});
