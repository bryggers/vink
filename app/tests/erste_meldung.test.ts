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
import { anmelden as mithoeren } from '#lib/server/live';
import { an_benutzer, nachtruhe_pruefen } from '#lib/server/push';
import { regeln_pruefen } from '#lib/server/regeln';
import { stoppen } from '#lib/server/takt';
import type { AmEingang } from '#lib/server/text';
import { pleje_verbinden } from '#lib/server/verbund';
import { nachziehen } from '#lib/server/wartung';
import { POST as eingang_weg } from '../src/routes/eingang/+server';
import { falsches_pleje, SCHLUESSEL } from './falsches_pleje';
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

type Post = { an: string; um: number; eilt: boolean; daneben?: boolean; marke?: string; ttl: number; titel: string; text: string; pfad: string; schwere: string; aktiv?: number; folge: number; nr: string; auch?: string[] };
let post: Post[] = [];
/** Wie es dem Push-Dienst mit einem Gerät geht. Eine Zahl ist sein Status, eine Funktion sagt, wann er weitermacht. */
let zustand: Record<string, 'haengt' | 'langsam' | 'reisst' | 'kein Netz' | 'keine Adresse' | 'antwortet nicht' | number | (() => Promise<void>)> = {};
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
		if (z === 'kein Netz') throw Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' });
		// So wirft es Node, wenn der Push-Dienst mehrere Adressen hat (abruf.test.ts).
		if (z === 'keine Adresse') throw Object.assign(new AggregateError([]), { code: 'ETIMEDOUT' });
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
/** Wie er im Text steht, damit sich zwei Male desselben unterscheiden lassen. */
const mal = (text: string, teile: Teil[], fassung = '1') => {
	const e = eingang(teile, fassung);
	e.alerts[0].annotations.description = text;
	return e;
};
const texte = (an = 'iphone') => post.filter((p) => p.an === an).map((p) => `${p.titel}: ${p.text.replaceAll('\n', ', ')}`);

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
	const am = { liste: [] as { teil: Teil; stumm?: boolean }[], weg: false };
	const g = await gegenstelle((a: Anfrage) => {
		if (am.weg) return { status: 502 };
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

/** Lässt danach noch so viele Sekunden vergehen. Alles Weitere läuft in derselben Zeit. `schritt`: So viele Millisekunden auf einmal. */
async function vergehen(sekunden: number, schritt = 250) {
	const bis = Date.now() + sekunden * 1000;
	if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.now() });
	while (Date.now() < bis) {
		for (let i = 0; i < 20; i++) await new Promise((f) => setImmediate(f));
		await vi.advanceTimersByTimeAsync(Math.min(schritt, bis - Date.now()));
	}
	for (let i = 0; i < 200; i++) await new Promise((f) => setImmediate(f));
}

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
		// Auch nach einem Neustart, wenn Vink nicht mehr weiß, was das Gerät schon las.
		fehlschlaege_vergessen();
		await takt({ nachholen: true });
		expect([titel(), await verlauf()]).toEqual([['Rauch'], ['Rauch: 1 Gerät(e)']]);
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

	it.each([['meldet er auch das', true], ['ist auch das vorbei, bevor er es meldet', false]])('und das Ende kommt nach: Feuert derselbe schon wieder und %s, steht danach nichts mehr da', async (_, meldet) => {
		const am = await alertmanager();
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
		await webhook(eingang([{ seit: -300 }], '4'));
		am.liste = [{ teil: { seit: 10 } }];
		vi.setSystemTime(basis + 15_000);
		await abgleichen();
		// Sein „vorbei“ gilt noch dem ersten Mal. Nimmt Vink es an, schickt er es nicht wieder.
		expect(await webhook(eingang([{ seit: -300, ende: true, bis: 5 }], '4'))).toBe(200);
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch']);
		if (meldet) {
			expect(await webhook(eingang([{ seit: 10 }], '4'))).toBe(200);
			expect(titel()).toEqual(['Rauch', 'Rauch']);
			await takt({ nachholen: true });
			expect(await webhook(eingang([{ seit: 10, ende: true, bis: 14 }], '4'))).toBe(200);
		}
		am.liste = [];
		vi.setSystemTime(basis + 75_000);
		await abgleichen();
		for (let i = 0; i < 2; i++) await takt({ nachholen: true });
		expect(titel()).toEqual([...(meldet ? ['Rauch', 'Rauch'] : ['Rauch']), 'Behoben: Rauch']);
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

	it.each([['und schickt ihn danach doch noch', true], ['und weiß danach nichts mehr davon', false]])('muss Vink ihn abweisen und antwortet er dann nicht mehr %s, meldet Vink den Alarm und sein Ende, beides einmal', async (_, doch) => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		const brand = eingang([{ seit: -5 }], '4');
		expect(await webhook(brand)).toBe(503);
		zustand = {};
		am.liste = [{ teil: { seit: -5 } }];
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		await abgleichen();
		await takt({ nachholen: true });
		// Solange er antwortet, ist es seine Sache.
		expect(titel()).toEqual([]);
		am.weg = true;
		await abgleichen();
		await takt({ nachholen: true });
		await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch']);
		vi.setSystemTime(Date.now() + 5000);
		am.weg = false;
		await abgleichen();
		if (doch) {
			expect(await webhook(brand)).toBe(200);
			expect(titel()).toEqual(['Rauch']);
			// Die nächste Erinnerung ist wieder eine, und das Ende sagt er jetzt selbst.
			expect(await webhook(brand)).toBe(200);
			expect(titel().splice(1)).toEqual(['Rauch']);
			post.pop();
			expect(await webhook(eingang([{ seit: -5, ende: true, bis: 60 }], '4'))).toBe(200);
		}
		am.liste = [];
		await abgleichen();
		for (let i = 0; i < 2; i++) await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
		expect(await zeile('nas')).toMatchObject({ zustand: 'behoben', entwarnungOffen: false });
		// Brennt es danach kurz noch einmal, steht davon nichts mehr auf dem Handy: Auch das kommt als Alarm.
		vi.setSystemTime(Date.now() + 60_000);
		expect(await webhook(eingang([{ seit: 130, ende: true, bis: 135 }], '4'))).toBe(200);
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch', 'Rauch', 'Behoben: Rauch']);
	});

	it.each([1, 2, 3, 4, 5, 6])('meldet Vink einen Alarm für ihn und scheitert dabei der %i. Schreibvorgang, sagt es trotzdem beides einmal', async (welcher) => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		expect(await webhook(eingang([{ seit: -5 }], '4'))).toBe(503);
		zustand = {};
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		am.weg = true;
		await abgleichen();
		const echt = db.update.bind(db);
		const gerissen = () => Promise.reject(new Error('Connection terminated'));
		let bisher = 0;
		vi.spyOn(db, 'update').mockImplementation(((...a: Parameters<typeof echt>) => (++bisher === welcher ? { set: () => ({ where: () => ({ then: (...x: []) => gerissen().then(...x), catch: (...x: []) => gerissen().catch(...x), returning: gerissen }) }) } : echt(...a))) as never);
		await takt({ nachholen: true }).catch(() => undefined);
		await alles_hinaus();
		for (let i = 0; i < 2; i++) await takt({ nachholen: true });
		am.weg = false;
		await abgleichen();
		for (let i = 0; i < 2; i++) await takt({ nachholen: true });
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
	});

	it('was er nur auf seiner Liste hat, davon steht auf dem Handy auch nichts: Eine andere Mitteilung bleibt dafür nicht liegen', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		am.liste = [{ teil: { host: 'keller' } }];
		await abgleichen();
		await webhook(eingang([{ host: 'dach' }], '4'));
		await webhook(eingang([{ host: 'dach', ende: true }, { host: 'flur' }], '4'));
		await webhook(eingang([{ host: 'garage' }], '4'));
		// Vom Keller weiß niemand, vom Flur schon.
		expect(post.map((p) => [p.text.split('\n')[0], p.daneben])).toEqual([['Rauch/dach brennt', undefined], ['Rauch/flur brennt', undefined], ['Rauch/garage brennt', true]]);
	});

	it('kommt mit dem, was Vink für ihn gemeldet hat, noch etwas Neues, geht beides hinaus', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		await webhook(eingang([{ seit: -5 }], '4'));
		zustand = {};
		am.weg = true;
		await abgleichen();
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		await takt({ nachholen: true });
		// Er ist wieder da und damit zuständig.
		[am.weg, am.liste] = [false, [{ teil: { seit: -5 } }]];
		await abgleichen();
		expect(await webhook(eingang([{ seit: -5 }, { host: 'dach', seit: 60 }], '4'))).toBe(200);
		expect(post.map((p) => p.text)).toEqual(['Rauch/nas brennt', 'Rauch/nas brennt\nRauch/dach brennt']);
	});

	it.each([['gleich', false], ['erst später', true]])('sagt Vink das Ende für ihn, zählt es einmal: Es kommt %s an', async (_, spaeter) => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		await webhook(eingang([{ seit: -5 }], '4'));
		zustand = {};
		am.weg = true;
		await abgleichen();
		await vergehen(120);
		void takt({ nachholen: true });
		await vergehen(2);
		if (spaeter) zustand.iphone = 503;
		am.weg = false;
		await abgleichen();
		void takt({ nachholen: true });
		await vergehen(3);
		zustand = {};
		await vergehen(60);
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
		// Gemeldet und entwarnt, das sind zwei.
		expect(await zeile('nas')).toMatchObject({ meldungen: 2, entwarnungOffen: false });
	});

	it('was er zuletzt stumm nannte, meldet Vink auch dann nicht, wenn er nicht mehr antwortet', async () => {
		const am = await alertmanager();
		await geraet('iphone');
		zustand.iphone = 403;
		await webhook(eingang([{ seit: -5 }], '4'));
		zustand = {};
		am.liste = [{ teil: { seit: -5 }, stumm: true }];
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
		await abgleichen();
		am.weg = true;
		await abgleichen();
		await takt({ nachholen: true });
		expect(titel()).toEqual([]);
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

const stumm = (name = 'Rauch', host?: string) => db.insert(stummschaltung).values({ abgleicher: [{ name: 'alertname', value: name, isRegex: false }, ...(host ? [{ name: 'host', value: host, isRegex: false }] : [])], beginn: new Date(Date.now() - 1000), ende: new Date(Date.now() + 3600_000), von: 'anna', kommentar: 'Test' });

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

	it('ist die Stummschaltung eben abgelaufen und der Alarm gleich danach vorbei, war er zuletzt laut: Man erfährt beides', async () => {
		await geraet('iphone');
		await stumm();
		await app('Rauch');
		expect(titel()).toEqual([]);
		await db.update(stummschaltung).set({ ende: new Date(Date.now() - 100) });
		await app();
		expect(titel()).toEqual(['Rauch', 'Behoben: Rauch']);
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
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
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
		await eintrag('Alt', { zustand: 'behoben', beginn: new Date(basis - 3600_000), ende: new Date(), entwarnungOffen: true, gemeldetAm: new Date(), meldungen: 1 });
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

describe('Hängt Alertmanager,', () => {
	/** Er nimmt jede Anfrage an und antwortet erst wieder, wenn er darf. Vink wartet nach der gestellten Uhr. */
	async function haengender() {
		const am = { haengt: true, gefragt: 0, stumm: [] as string[] };
		const wo = `am${lauf}.example.org`;
		const echt = globalThis.fetch;
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
			if (!String(url).includes(wo)) return echt(url, init);
			am.gefragt++;
			if (am.haengt) return new Promise((_, nein) => init!.signal!.addEventListener('abort', () => nein(init!.signal!.reason)));
			const um = (ms: number) => new Date(Date.now() + ms).toISOString();
			return Response.json(
				String(url).endsWith('/status') ? { uptime: '2026-12-01T00:00:00Z' }
				: String(url).endsWith('/silences') ? am.stumm.map((name, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, matchers: [{ name: 'alertname', value: name, isRegex: false, isEqual: true }], startsAt: um(-60_000), endsAt: um(3600_000), updatedAt: um(-60_000), createdBy: 'anna', comment: 'Test', status: { state: 'active' } }))
				: []
			);
		});
		vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
			const c = new AbortController();
			setTimeout(() => c.abort(new DOMException('zu lange', 'TimeoutError')), ms);
			return c.signal;
		});
		await verbinden('alertmanager', `http://${wo}`);
		return am;
	}

	it('warten die Alarme aller anderen Quellen zusammen höchstens einmal auf ihn', async () => {
		await haengender();
		await geraet('iphone');
		const namen = Array.from({ length: 10 }, (_, i) => `W${i}`);
		expect(await vorspulen(() => Promise.all([...namen.map((name) => webhook(eingang([{ name }]))), app('Rauch')]))).toBeLessThan(9);
		expect(titel().sort()).toEqual(['Rauch', ...namen]);
	});

	it('auch nach Minuten nicht, solange der Abgleich ihn nicht erreicht', async () => {
		await haengender();
		await geraet('iphone');
		for (let i = 0; i < 4; i++) {
			void abgleichen();
			await vergehen(60);
		}
		void webhook(eingang([{ name: 'A' }]));
		await vergehen(1);
		expect(titel()).toEqual(['A']);
	});

	it('und läuft der Abgleich nicht, fragt Vink nach anderthalb Minuten wieder selbst', async () => {
		const am = await haengender();
		await geraet('iphone');
		await vorspulen(() => webhook(eingang([{ name: 'A' }])));
		[am.haengt, am.stumm] = [false, ['B']];
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 200_000 });
		await webhook(eingang([{ name: 'B' }]));
		expect(titel()).toEqual(['A']);
	});

	it('gilt so lange, was Vink zuletzt wusste, und sobald der Abgleich ihn wieder erreicht, was er dann sagt', async () => {
		const am = await haengender();
		await geraet('iphone');
		await vorspulen(() => webhook(eingang([{ name: 'A' }])));
		[am.haengt, am.stumm] = [false, ['B', 'C']];
		const davor = am.gefragt;
		await webhook(eingang([{ name: 'B' }]));
		expect(am.gefragt).toBe(davor);
		await abgleichen();
		await webhook(eingang([{ name: 'C' }]));
		expect(titel()).toEqual(['A', 'B']);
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

	/** Dreißig Warnungen stehen an, eine davon heißt „Platte“. Dann wird sie kritisch. */
	const stau = async (warten: number) => {
		const warnung = (name: string) => {
			const e = eingang([{ name, host: 'flur' }]);
			e.alerts[0].labels.severity = 'warning';
			return webhook(e);
		};
		const davor = [...Array.from({ length: 30 }, (_, i) => `T${i}`), 'Platte'].map(warnung);
		await new Promise((f) => setTimeout(f, warten));
		await Promise.all([...davor, webhook(eingang([{ name: 'Platte' }]))]);
	};

	it('wird aus einer wartenden Warnung etwas Kritisches, rückt sie vor: Dahinter wartet sonst der Brand', async () => {
		await geraet('iphone');
		zustand.iphone = () => new Promise((f) => setTimeout(f, 150));
		await vorspulen(() => stau(800));
		expect(post).toHaveLength(32);
		expect(post.filter((p) => p.titel === 'Platte').map((p) => p.eilt)).toEqual([false, true]);
		expect(post.findIndex((p) => p.titel === 'Platte' && p.eilt)).toBeLessThan(12);
	});

	it('auch wenn sie da noch gar nicht anstand, und danach hat eine Warnung wieder ihren Platz', async () => {
		await geraet('iphone');
		zustand.iphone = () => new Promise((f) => setTimeout(f, 150));
		const warnung = (name: string) => {
			const e = eingang([{ name, host: 'flur' }]);
			e.alerts[0].labels.severity = 'warning';
			return webhook(e);
		};
		for (let i = 0; i < 30; i++) void warnung(`T${i}`);
		await vergehen(0.3);
		const geraete = geraete_spaeter();
		void warnung('Platte');
		await vergehen(0.1);
		expect(geraete.gefragt()).toBe(true);
		void webhook(eingang([{ name: 'Platte' }]));
		await vergehen(0.1);
		geraete.los();
		await vergehen(8);
		expect(post).toHaveLength(32);
		expect(post.findIndex((p) => p.titel === 'Platte' && p.eilt)).toBeLessThan(12);
		post = [];
		for (let i = 0; i < 10; i++) void warnung(`U${i}`);
		await vergehen(0.1);
		void warnung('Platte');
		await vergehen(4);
		expect(titel().at(-1)).toBe('Platte');
	});

	it('auch auf dem Ersatzweg', async () => {
		const langsam = await gegenstelle(async () => (await new Promise((f) => setTimeout(f, 20)), { json: {} }));
		zu.push(langsam.zu);
		await verbinden('ersatz', `${langsam.url}/hook`);
		await stau(150);
		const kritisch = langsam.anfragen.map((a) => a.koerper.includes('"alertname":"Platte"') && a.koerper.includes('"critical"'));
		expect(kritisch).toHaveLength(32);
		expect(kritisch.indexOf(true)).toBeLessThan(20);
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

	it('ein kurzer Brand als Alarm und danach „Behoben“, eine kurze Warnung in einem', async () => {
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
		expect(titel('ipad')).toEqual(['Rauch', 'Behoben: Rauch', 'Vorbei: Tor']);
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
		// Vom Keller weiß es schon, und dort brennt es nicht mehr.
		for (const g of ['iphone', 'ipad']) expect(post.filter((p) => p.an === g).map((p) => p.text)).toEqual(['Rauch/keller brennt', 'Rauch/dach brennt']);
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

	it('kommt das zweite Mal an, kommt das erste nicht hinterher, auch wenn dazwischen jemand stummschaltet, und danach klingelt es nicht noch einmal', async () => {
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
		expect(texte()).toEqual([]);
		await db.delete(stummschaltung);
		for (let i = 0; i < 2; i++) {
			await takt({ nachholen: true });
			await vergehen(1);
			expect(texte()).toEqual(['Rauch: zweites Mal']);
		}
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
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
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

	it('was etwas anderes sagt, hat im Verlauf eine eigene Zeile, auch wenn beides niemanden erreicht, und auf dem Gerät klingelt nur, was jetzt gilt', async () => {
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
		expect(texte()).toEqual(['Rauch: Rauch/keller brennt, Rauch/dach brennt', 'Rauch: Rauch/dach brennt, 1 davon behoben', 'Wasser: Wasser brennt']);
		expect(new Set(post.map((p) => p.nr)).size).toBe(3);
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
		await db.delete(stummschaltung);
		zustand = {};
		await takt();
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

	it('fehlt ihm noch „Behoben“ vom vorigen Mal, kommt das nicht mehr, sobald derselbe wieder brennt, auch wenn nebenan etwas brennt', async () => {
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
		expect(texte('iphone')).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt', 'Behoben: Rauch: Rauch/keller brennt', 'Rauch: Rauch/keller brennt']);
		expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt', 'Rauch: Rauch/keller brennt']);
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

	it('verdrängt ein neuer Alarm ein „Behoben“, das noch fehlt, und geht dann über den Ersatzweg, bleibt auf dem Gerät trotzdem nichts Altes stehen', async () => {
		await mit_ersatz();
		await geraet('iphone');
		await geraet('ipad');
		await webhook(eingang([{ host: 'dach' }]));
		zustand.ipad = 503;
		void webhook(eingang([{ host: 'dach', ende: true }]));
		await vergehen(3);
		// Vom Ende des einen weiß das iPad noch nichts, da brennt es nebenan, und jetzt antwortet gar keins.
		zustand.iphone = 503;
		void webhook(eingang([{ host: 'flur', seit: 3 }]));
		await vergehen(3);
		expect(ueber_ersatz()).toEqual(['firing Rauch']);
		zustand = {};
		await vergehen(130);
		expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/flur brennt']);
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

	it('auch wenn sie erst aus der Schlange ankommt, während Vink diesen zweiten Versuch schon liest', async () => {
		await geraet('iphone');
		const e = eingang([{}]);
		expect(await webhook(e)).toBe(200);
		zustand.iphone = 503;
		void webhook(e);
		await vergehen(30);
		const geraete = geraete_spaeter();
		const zweiter = webhook(e);
		await vergehen(1);
		expect(geraete.gefragt()).toBe(true);
		zustand = {};
		await vergehen(60);
		expect(titel()).toEqual(['Rauch', 'Rauch']);
		geraete.los();
		await vergehen(5);
		expect(await zweiter).toBe(200);
		expect(titel()).toEqual(['Rauch', 'Rauch']);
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

describe('Was ein Gerät erst später bekommt, sagt, was dann gilt', () => {
	/** Eins ist gesund, eins gestört. Um eins am Mittag, damit die Zeiten im Text feststehen. Vink läuft da seit einer Stunde. */
	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-12-20T11:00:00Z') });
		fehlschlaege_vergessen();
		vi.setSystemTime(Date.parse('2026-12-20T12:00:00Z'));
		basis = Date.now();
		await geraet('iphone');
		await geraet('ipad');
		zustand.ipad = 503;
	});
	const minuten = async (n: number) => {
		for (let i = 0; i < n; i++) {
			void takt({ nachholen: true });
			await vergehen(10);
			await vergehen(50, 2000);
		}
	};
	/** Was hört, wer an der Schnittstelle lauscht? */
	const zuhoeren = () => {
		const gehoert: string[] = [];
		zu.push(mithoeren((e) => e.art === 'mitteilung' && gehoert.push(`${e.daten.art} ${e.daten.titel} (${e.daten.feuernd} aktiv, ${e.daten.behoben} behoben)`)));
		return gehoert;
	};
	const laut = () => db.update(stummschaltung).set({ ende: new Date(Date.now() - 1) });
	const warnung = (an: boolean, name = 'Tor') => stand_uebernehmen('schluessel:x', stand_lesen({ alarme: an ? [{ labels: { alertname: name, severity: 'warning' }, annotations: { summary: name, description: `${name} klemmt` } }] : [] }));
	const warnt = (teile: Teil[]) => {
		const e = eingang(teile);
		for (const a of e.alerts) a.labels.severity = 'warning';
		return e;
	};
	const ruhe = async (name = 'ipad') => (await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.geraetename, name)))[0].ruheVerpasst;
	const nacht = (name = 'ipad') => db.update(pushAnmeldung).set({ ruheVon: 13, ruheBis: 14 }).where(eq(pushAnmeldung.geraetename, name));

	describe('Stummes ruht', () => {
		const WEGE: [string, (an: boolean) => Promise<unknown>][] = [
			['eine App', (an) => app(...(an ? ['Rauch'] : []))],
			['Grafana', (an) => webhook(eingang([{ ende: !an, seit: -5, bis: 700 }]))]
		];

		it.each(WEGE)('bis es wieder laut ist, und brennt es dann noch, klingelt es: %s', async (_, schicken) => {
			void schicken(true);
			await vergehen(10);
			await stumm();
			await minuten(1);
			zustand = {};
			await minuten(10);
			expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], []]);
			await laut();
			await minuten(2);
			expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], ['Rauch']]);
			expect(post.at(-1)).toMatchObject({ an: 'ipad', eilt: true, pfad: expect.stringMatching(/^\/alarm\/\d+$/) });
			expect(await verlauf()).toEqual(['Rauch: 2 Gerät(e)']);
			// Danach ist es ein Alarm wie jeder andere.
			await schicken(false);
			await minuten(2);
			expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch', 'Behoben: Rauch'], ['Rauch', 'Behoben: Rauch']]);
		});

		it('und hebt jemand die Stummschaltung auf, klingelt es gleich und nicht erst beim nächsten Takt', async () => {
			void app('Rauch');
			await vergehen(10);
			await stumm();
			await minuten(1);
			zustand = {};
			await minuten(3);
			expect(titel('ipad')).toEqual([]);
			await laut();
			await nachziehen();
			await vergehen(1);
			expect(titel('ipad')).toEqual(['Rauch']);
		});

		it.each(WEGE)('und endet es so, erfährt das Gerät gar nichts davon, auch kein „Behoben“: %s', async (_, schicken) => {
			void schicken(true);
			await vergehen(10);
			await stumm();
			await minuten(12);
			await schicken(false);
			await minuten(1);
			// Die Schaltung läuft ab, und erst dann geht das Gerät wieder.
			await laut();
			await minuten(1);
			zustand = {};
			await minuten(10);
			expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], []]);
		});

		it('auch bei einem verbundenen Alertmanager, was er unterdrückt, und wer dort so endet, endet still', async () => {
			const am = await alertmanager();
			const teile: Teil[] = ['keller', 'dach'].map((host) => ({ host, seit: -5 }));
			am.liste = teile.map((teil) => ({ teil }));
			void webhook(eingang(teile, '4'));
			await vergehen(10);
			am.liste = teile.map((teil) => ({ teil, stumm: true }));
			await abgleichen();
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual([]);
			am.liste = [{ teil: teile[1], stumm: true }];
			await abgleichen();
			am.liste = [{ teil: teile[1] }];
			await abgleichen();
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt']);
		});

		it('schickt Alertmanager das Ende selbst, war es laut: Dann fehlt dem Gerät beides', async () => {
			const am = await alertmanager();
			const teil: Teil = { seit: -5 };
			void webhook(eingang([teil], '4'));
			await vergehen(10);
			am.liste = [{ teil, stumm: true }];
			await abgleichen();
			zustand = {};
			await minuten(3);
			expect(titel('ipad')).toEqual([]);
			await webhook(eingang([{ ...teil, ende: true, bis: 190 }], '4'));
			await vergehen(1);
			expect([titel('iphone'), titel('ipad')]).toEqual(Array(2).fill(['Rauch', 'Behoben: Rauch']));
		});

		it('und ist nur ein Teil stumm, kommt der andere gleich und der Rest für sich, sobald auch er wieder laut ist', async () => {
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(5);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt']);
			await laut();
			await minuten(2);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt']);
			const [dach, keller] = post.filter((p) => p.an === 'ipad');
			expect(keller.nr).not.toBe(dach.nr);
			// Vom Dach steht die Mitteilung noch da.
			expect(keller.daneben).toBe(true);
			expect(await verlauf()).toEqual(['Rauch: 2 Gerät(e)']);
		});

		it('auch wenn er schon feuerte, bevor Vink zuletzt startete', async () => {
			void webhook(eingang([{ host: 'keller', seit: -7200 }, { host: 'dach', seit: -7200 }]));
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(3);
			await laut();
			await minuten(2);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt']);
		});

		it('auch wenn der laute Teil inzwischen in einer neueren Mitteilung steht', async () => {
			void webhook(eingang([{ host: 'keller' }, { host: 'dach' }]));
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			void webhook(eingang([{ host: 'dach' }]));
			await vergehen(10);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt']);
			await laut();
			await minuten(2);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt']);
		});

		it('wusste davon noch niemand, ist nur gemeldet, was wirklich ankam', async () => {
			zustand.iphone = 503;
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(12);
			for (const g of ['iphone', 'ipad']) expect(texte(g)).toEqual(['Rauch: Rauch/dach brennt']);
			expect([(await zeile('keller'))!.gemeldetAm, (await zeile('dach'))!.gemeldetAm !== null]).toEqual([null, true]);
			await laut();
			await minuten(12);
			for (const g of ['iphone', 'ipad']) expect(texte(g).filter((t) => t.includes('keller'))).toHaveLength(1);
			expect((await zeile('keller'))!.gemeldetAm).not.toBeNull();
		});

		it.each([['allein', []], ['neben etwas Lautem', ['Rauch/dach']]])('wusste davon noch niemand und erfährt es dann zuerst das andere Gerät, klingelt es hier trotzdem, und überall einmal: %s', async (_, daneben) => {
			// Beim einen liegt davor etwas, an dem seine Schlange nicht vorbeikommt.
			void webhook(eingang([{ name: 'Wasser' }]));
			await vergehen(3);
			zustand.iphone = 503;
			void app('Rauch/keller', ...daneben);
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			// Eins ist schon wieder da, solange es stumm ist, das andere noch nicht.
			zustand = { ipad: 503 };
			await minuten(3);
			expect(texte('iphone').filter((t) => t.includes('keller'))).toEqual([]);
			zustand = {};
			await laut();
			// Ein Webhook zu etwas anderem zieht „stumm“ nach und ist zugleich der nächste Versuch. Der Takt kommt erst danach.
			void webhook(eingang([{ name: 'Strom' }]));
			await vergehen(5);
			await minuten(12);
			for (const g of ['iphone', 'ipad']) expect(texte(g).filter((t) => t.includes('keller')), g).toHaveLength(1);
			expect((await zeile('keller'))!.gemeldetAm).not.toBeNull();
		});

		it('auch wenn der Takt noch gar nicht dran war', async () => {
			zustand.iphone = 503;
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			zustand = {};
			// Ein Webhook zu etwas anderem zieht „stumm“ nach, und Neues ist zugleich der nächste Versuch.
			void webhook(eingang([{ name: 'Wasser' }]));
			await vergehen(3);
			for (const g of ['iphone', 'ipad']) expect(texte(g)).toEqual(['Rauch: Rauch/dach brennt', 'Wasser: Wasser/nas brennt']);
			expect([(await zeile('keller'))!.gemeldetAm, (await zeile('dach'))!.gemeldetAm !== null]).toEqual([null, true]);
			await laut();
			await minuten(2);
			for (const g of ['iphone', 'ipad']) expect(texte(g).filter((t) => t.includes('keller'))).toHaveLength(1);
		});

		it('wird etwas davon in dem Augenblick stumm, in dem der Takt es hervorholt, gilt es nicht als gemeldet', async () => {
			zustand = { iphone: 403, ipad: 403 };
			await app('Rauch/keller', 'Rauch/dach');
			zustand = {};
			// Der Takt liest erst, was aussteht, und dann noch einmal, was davon jetzt gilt. Dazwischen schaltet jemand stumm.
			const echt = db.select.bind(db);
			let gelesen = 0;
			vi.spyOn(db, 'select').mockImplementation(((...a: []) => {
				const abfrage = echt(...a);
				if (a.length > 0) return abfrage;
				const from = abfrage.from.bind(abfrage);
				return { from: (t: typeof alarm) => (t !== alarm || ++gelesen !== 2 ? from(t) : { where: async (w: never) => (await db.update(alarm).set({ unterdrueckt: true }).where(sql`${alarm.labels}->>'host' = 'keller'`), from(t).where(w)) }) };
			}) as unknown as typeof db.select);
			await takt({ nachholen: true });
			expect(gelesen).toBeGreaterThan(1);
			vi.mocked(db.select).mockRestore();
			expect([(await zeile('keller'))!.gemeldetAm, (await zeile('dach'))!.gemeldetAm]).toEqual([null, null]);
			await minuten(3);
			for (const g of ['iphone', 'ipad']) expect(texte(g).some((t) => t.includes('keller'))).toBe(true);
		});

		it('und was daneben lag und inzwischen mit einer anderen ankam, klingelt nicht noch einmal', async () => {
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(5);
			void app('Rauch/keller', 'Rauch/dach', 'Rauch/flur');
			await vergehen(5);
			await stumm('Rauch', 'keller');
			void app('Rauch/keller', 'Rauch/flur');
			await vergehen(5);
			// Das Dach brennt von Neuem, und davon weiß noch niemand.
			zustand.iphone = 503;
			void app('Rauch/keller', 'Rauch/dach', 'Rauch/flur');
			await vergehen(5);
			zustand = {};
			await minuten(6);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/flur brennt', 'Rauch: Rauch/flur brennt, Rauch/dach brennt']);
		});

		it('und eine alte Erinnerung meint nicht das neue Mal, von dem das Gerät schon weiß', async () => {
			zustand = {};
			await webhook(eingang([{ host: 'keller', seit: -60 }, { host: 'dach', seit: -60 }]));
			zustand.ipad = 503;
			await vergehen(10);
			void webhook(eingang([{ host: 'keller', seit: -60 }, { host: 'dach', seit: -60, ende: true, bis: 5 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'keller', seit: -60, ende: true, bis: 12 }]));
			await vergehen(10);
			void webhook(eingang([{ host: 'keller', seit: 20 }, { host: 'dach', seit: 20 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'flur', seit: 25 }]));
			await vergehen(5);
			zustand = {};
			await minuten(5);
			expect(texte('ipad')).toEqual([...Array(2).fill('Rauch: Rauch/keller brennt, Rauch/dach brennt'), 'Rauch: Rauch/flur brennt']);
		});

		it('kennt das Gerät den stummen schon, klingelt es für ihn danach nicht noch einmal', async () => {
			delete zustand.ipad;
			await app('Rauch/keller');
			zustand.ipad = 503;
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(3);
			await laut();
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/keller brennt', 'Rauch: Rauch/dach brennt']);
		});

		it('und kennt es schon, was davon laut ist, klingelt vorerst nichts', async () => {
			delete zustand.ipad;
			await app('Rauch/keller');
			zustand.ipad = 503;
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'dach');
			await minuten(1);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/keller brennt']);
			await laut();
			await minuten(3);
			expect(texte('ipad').slice(1)).toEqual(['Rauch: Rauch/keller brennt, Rauch/dach brennt']);
		});

		it('und kommt eine ältere Mitteilung zurück, von der es den lauten Teil inzwischen kennt, bleibt der stumme', async () => {
			const keller: Teil = { host: 'keller', seit: 5 };
			for (const teile of [
				[{ host: 'flur', seit: -5 }],
				[{ host: 'dach', seit: 5 }, keller, { host: 'flur', seit: -5, ende: true, bis: 5 }],
				[{ host: 'dach', seit: 5 }, keller],
				[{ host: 'dach', seit: 5, ende: true, bis: 20 }],
				[keller, { host: 'flur', seit: 20 }],
				[{ host: 'flur', seit: 20, ende: true, bis: 30 }]
			]) {
				void webhook(eingang(teile));
				await vergehen(5);
			}
			await stumm('Rauch', 'keller');
			await minuten(3);
			zustand = {};
			await minuten(3);
			expect(texte('ipad').filter((t) => t.includes('keller'))).toEqual([]);
			await laut();
			await minuten(3);
			expect(texte('ipad').filter((t) => t.includes('keller'))).toEqual(['Rauch: Rauch/keller brennt']);
		});

		it('lehnt der Push-Dienst ab, was laut war, bleibt der stumme Rest trotzdem', async () => {
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand.ipad = 403;
			await minuten(3);
			zustand = {};
			await laut();
			await minuten(2);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/keller brennt']);
		});

		it('und kommt er an, ist auch nur er gemeldet und nicht, was der Push-Dienst ablehnte', async () => {
			const am = await alertmanager();
			const [keller, dach]: Teil[] = ['keller', 'dach'].map((host) => ({ host, seit: -5 }));
			am.liste = [{ teil: keller }];
			void webhook(eingang([keller], '4'));
			await vergehen(10);
			expect(texte('iphone')).toEqual(['Rauch: Rauch/keller brennt']);
			// Vom Dach erfährt niemand, und den Keller schaltet gleich danach jemand stumm.
			zustand.iphone = 503;
			void webhook(eingang([keller, dach], '4'));
			await vergehen(10);
			am.liste = [{ teil: keller, stumm: true }, { teil: dach }];
			await abgleichen();
			zustand = { iphone: 403, ipad: 403 };
			await minuten(3);
			am.liste = [{ teil: keller }, { teil: dach }];
			await abgleichen();
			zustand = {};
			await minuten(1);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/keller brennt']);
			// Jetzt versucht es Alertmanager noch einmal.
			const status = webhook(eingang([dach], '4'));
			await vergehen(3);
			expect(await status).toBe(200);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/keller brennt', 'Rauch: Rauch/dach brennt']);
		});

		it.each([['liegt er schon für sich', true], ['liegen beide noch zusammen', false]])('und das „Behoben“ für den anderen nimmt ihn nicht mit: Da %s', async (_, vorher) => {
			void webhook(warnt([{ host: 'keller' }, { host: 'dach' }]));
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			if (vorher) zustand = {};
			await minuten(3);
			void webhook(warnt([{ host: 'dach', ende: true, bis: 250 }]));
			await vergehen(5);
			zustand = {};
			await minuten(3);
			const vom_dach = vorher ? ['Rauch: Rauch/dach brennt', 'Behoben: Rauch: Rauch/dach brennt'] : ['Vorbei: Rauch: Rauch/dach brennt · 12:00 bis 13:04'];
			expect(texte('ipad')).toEqual(vom_dach);
			await laut();
			await minuten(2);
			expect(texte('ipad')).toEqual([...vom_dach, 'Rauch: Rauch/keller brennt']);
		});

		describe('und hält nicht auf, was von derselben Art daneben geschieht:', () => {
			const brennt = (...hosts: string[]) => app(...hosts.map((host) => `Rauch/${host}`));
			/** Der Keller ist vorbei, das erreicht niemanden, und gleich danach brennt es dort stumm weiter. */
			const keller_wieder = async () => {
				zustand = { iphone: 403, ipad: 403 };
				await vergehen(2);
				await brennt();
				await vergehen(2);
				await stumm('Rauch', 'keller');
				await brennt('keller');
				[zustand, post] = [{}, []];
			};

			it('Vom Keller weiß noch niemand, das Dach klingelt trotzdem gleich', async () => {
				zustand = { iphone: 403, ipad: 403 };
				await brennt('keller');
				await keller_wieder();
				await brennt('keller', 'dach');
				await minuten(1);
				for (const g of ['iphone', 'ipad']) expect(texte(g), g).toEqual(['Rauch: Rauch/dach brennt']);
			});

			it('Vom Keller fehlt noch „Behoben“, und das kommt nach, sobald er auch jetzt vorbei ist', async () => {
				zustand = {};
				await brennt('keller');
				await keller_wieder();
				for (const da of [['keller', 'dach'], ['keller'], []]) {
					await brennt(...da);
					await minuten(1);
				}
				for (const g of ['iphone', 'ipad']) expect(texte(g), g).toEqual(['Rauch: Rauch/dach brennt', 'Behoben: Rauch: Rauch/dach brennt', 'Behoben: Rauch: Rauch/keller brennt']);
			});
		});

		it('zwei derselben Art ruhen nebeneinander, und keiner verdrängt den anderen', async () => {
			// Grafana kann eine Alarmart auf mehrere Gruppen verteilen, jede kommt für sich.
			void webhook(warnt([{ host: 'keller' }]));
			await vergehen(3);
			void webhook(warnt([{ host: 'dach' }, { host: 'flur' }]));
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await stumm('Rauch', 'dach');
			await minuten(1);
			zustand = {};
			await minuten(3);
			await webhook(eingang([{ name: 'Wasser' }]));
			expect(texte('ipad')).toEqual(['Rauch: Rauch/flur brennt', 'Wasser: Wasser/nas brennt']);
			await laut();
			await minuten(2);
			expect(texte('ipad').slice(2).sort()).toEqual(['Rauch: Rauch/dach brennt', 'Rauch: Rauch/keller brennt']);
		});

		it('endet erst das zweite Mal still, erfährt das Gerät vom ersten, das laut war', async () => {
			void webhook(mal('erstes Mal', [{ seit: -5 }]));
			await vergehen(10);
			void webhook(mal('erstes Mal', [{ seit: -5, ende: true, bis: 10 }]));
			await vergehen(10);
			void webhook(mal('zweites Mal', [{ seit: 20 }]));
			await vergehen(10);
			await stumm();
			await minuten(1);
			void webhook(mal('zweites Mal', [{ seit: 20, ende: true, bis: 90 }]));
			await minuten(2);
			zustand = {};
			await minuten(5);
			expect(texte('iphone')).toEqual(['Rauch: erstes Mal', 'Behoben: Rauch: erstes Mal', 'Rauch: zweites Mal']);
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: erstes Mal · 12:59 bis 13:00']);
		});

		it('auch wenn neben dem zweiten Mal noch etwas anderes in derselben Mitteilung stand', async () => {
			void webhook(eingang([{ host: 'keller', seit: -5 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'keller', seit: -5, ende: true, bis: 5 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'keller', seit: 10 }, { host: 'dach', seit: 10 }]));
			await vergehen(10);
			void webhook(eingang([{ host: 'dach', seit: 10, ende: true, bis: 20 }, { host: 'keller', seit: 10 }]));
			await stumm('Rauch', 'keller');
			await minuten(1);
			void webhook(eingang([{ host: 'keller', seit: 10, ende: true, bis: 70 }]));
			await minuten(2);
			zustand = {};
			await minuten(5);
			// Der Keller zum ersten Mal und das Dach waren laut, der Keller zum zweiten Mal endete stumm.
			expect(texte('ipad').sort()).toEqual(['Vorbei: Rauch: Rauch/dach brennt · 13:00', 'Vorbei: Rauch: Rauch/keller brennt · 12:59 bis 13:00']);
		});

		it('und steht weiter vor seinem „Behoben“: Sonst erführe das Gerät von einem Brand erst, dass er vorbei ist', async () => {
			void webhook(eingang([{ host: 'keller', seit: -5 }, { host: 'dach', seit: -5 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'keller', seit: -5, ende: true, bis: 5 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'keller', seit: 10 }]));
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt']);
			await webhook(eingang([{ host: 'keller', seit: 10, ende: true, bis: 200 }]));
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Vorbei: Rauch: Rauch/keller brennt · 12:59 bis 13:00']);
		});

		it('auch wenn das Gerät den Rest gar nicht wissen will', async () => {
			await db.update(pushAnmeldung).set({ umfang: 'kritisch' }).where(eq(pushAnmeldung.geraetename, 'ipad'));
			void webhook(eingang([{ host: 'keller', seit: -5 }]));
			await vergehen(5);
			void webhook(eingang([{ host: 'keller', seit: -5, ende: true, bis: 5 }]));
			await vergehen(5);
			const e = eingang([{ host: 'keller', seit: 10 }, { host: 'dach', seit: 10 }]);
			e.alerts[1].labels.severity = 'warning';
			void webhook(e);
			await vergehen(10);
			// Der Keller endet beim zweiten Mal stumm, und übrig bleibt eine Warnung.
			await stumm('Rauch', 'keller');
			await minuten(1);
			await webhook(eingang([{ host: 'keller', seit: 10, ende: true, bis: 80 }]));
			await minuten(2);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: Rauch/keller brennt · 12:59 bis 13:00']);
		});

		it('und sein „Behoben“ bleibt bei ihm, auch wenn es sonst über den Ersatzweg ankam', async () => {
			await mit_ersatz();
			void webhook(eingang([{ host: 'keller', seit: 0 }, { host: 'dach', seit: 0 }]));
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt']);
			// Das Dach brennt weiter, der Keller ist wieder laut und gleich danach vorbei.
			zustand = { iphone: 503, ipad: 503 };
			await laut();
			void webhook(eingang([{ host: 'keller', seit: 0, ende: true, bis: 255 }]));
			await vergehen(20);
			expect(ueber_ersatz()).toEqual(['resolved Rauch']);
			zustand = {};
			await minuten(2);
			expect(texte('ipad').slice(1)).toEqual(['Rauch: Rauch/keller brennt', 'Behoben: Rauch: Rauch/keller brennt']);
		});

		it('hält dabei nichts auf und läuft nicht ab', async () => {
			void app('Rauch');
			await vergehen(10);
			await stumm();
			await db.update(stummschaltung).set({ ende: new Date(Date.now() + 30 * 3600_000) });
			await minuten(1);
			zustand = {};
			await minuten(3);
			// Darauf wartet Vink: Dem Gerät fehlt ja nichts, was gerade jemand hören will.
			const ergebnis = webhook_annehmen(eingang([{ name: 'Wasser' }]), '{}', 'schluessel:x');
			await vergehen(1);
			expect(await ergebnis).toMatchObject({ zugestellt: 2 });
			for (let h = 0; h < 29; h++) {
				vi.setSystemTime(Date.now() + 3600_000);
				await minuten(1);
			}
			expect(titel('ipad')).toEqual(['Wasser']);
			await laut();
			await minuten(2);
			expect(titel('ipad')).toEqual(['Wasser', 'Rauch']);
		});

		it('endet er still und geht mit demselben Beginn wieder auf, zählt das neue Mal', async () => {
			const seit = new Date(basis).toISOString();
			const melden = (an: boolean) => stand_uebernehmen('schluessel:app', stand_lesen({ alarme: an ? [{ labels: { alertname: 'Rauch', severity: 'critical' }, annotations: { summary: 'Rauch' }, startsAt: seit }] : [] }));
			void melden(true);
			await vergehen(10);
			await stumm();
			await melden(false);
			await laut();
			void melden(true);
			await vergehen(10);
			expect((await db.select().from(alarm)).map((a) => [a.mal, a.stillGeendet])).toEqual([[2, false]]);
			void melden(false);
			await vergehen(130);
			zustand = {};
			await minuten(3);
			expect(titel('ipad')).toEqual(['Vorbei: Rauch']);
		});

		it('ein „Behoben“ wartet, solange derselbe stumm schon wieder brennt', async () => {
			delete zustand.ipad;
			await app('Rauch');
			zustand.ipad = 503;
			void app();
			await vergehen(10);
			await stumm();
			await app('Rauch');
			zustand = {};
			await minuten(5);
			expect(titel('ipad')).toEqual(['Rauch']);
			await app();
			await minuten(5);
			expect(titel('ipad')).toEqual(['Rauch', 'Behoben: Rauch']);
		});

		it('widerruft jemand den Schlüssel seines Absenders, ist es auch dort still', async () => {
			const { id } = await schluessel_anlegen({ name: 'App', bereich: 'melden' });
			void stand_uebernehmen(`schluessel:${id}`, stand_lesen({ alarme: [{ labels: { alertname: 'Rauch', severity: 'critical' } }] }));
			await vergehen(10);
			await schluessel_widerrufen(id);
			zustand = {};
			await minuten(5);
			expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], []]);
		});
	});

	describe('Länger Vergangenes heißt „Vorbei“', () => {
		it('mit der Zeit, ohne zu drängen, und danach kommt kein „Behoben“ mehr, auch bei Geräten, die keine Entwarnungen wollen', async () => {
			await geraet('uhr', { entwarnungen: false });
			zustand.uhr = 'haengt';
			void Promise.all([app('Rauch'), warnung(true)]);
			await vergehen(300);
			void Promise.all([app(), warnung(false)]);
			await vergehen(130);
			zustand = {};
			await minuten(20);
			expect(texte('iphone')).toEqual(['Rauch: Rauch brennt', 'Tor: Tor klemmt', 'Behoben: Rauch: Rauch brennt', 'Behoben: Tor: Tor klemmt']);
			for (const g of ['ipad', 'uhr']) expect(texte(g), g).toEqual(['Vorbei: Rauch: Rauch brennt · 13:00 bis 13:05', 'Vorbei: Tor: Tor klemmt · 13:00 bis 13:05']);
			expect(post.filter((p) => p.titel.startsWith('Vorbei')).map((p) => [p.eilt, p.aktiv, p.pfad.startsWith('/alarm/')])).toEqual(Array(4).fill([false, 0, true]));
		});

		it('von mehreren Malen, die es alle verpasst hat, kommt nur das letzte', async () => {
			for (const [text, seit, bis] of [['erstes Mal', -5, 5], ['zweites Mal', 10, 15]] as const) {
				void webhook(mal(text, [{ seit }]));
				await vergehen(5);
				void webhook(mal(text, [{ seit, ende: true, bis }]));
				await vergehen(5);
			}
			await vergehen(130);
			zustand = {};
			await minuten(5);
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: zweites Mal · 13:00']);
		});

		it('auch beim ersten Versuch, wenn der Alarm dort nie stand', async () => {
			void warnung(true);
			await vergehen(10);
			zustand = {};
			void warnung(false);
			await vergehen(2);
			expect(texte('iphone')).toEqual(['Tor: Tor klemmt', 'Behoben: Tor: Tor klemmt']);
			expect(texte('ipad')).toEqual(['Vorbei: Tor: Tor klemmt · 13:00']);
			expect(await verlauf()).toEqual(['Tor: 1 Gerät(e)', 'Behoben: Tor: 2 Gerät(e)']);
		});

		it('auch wenn dort vom vorigen Mal längst „Behoben“ steht', async () => {
			zustand = {};
			await warnung(true);
			await warnung(false);
			zustand.ipad = 503;
			await vergehen(60);
			void warnung(true);
			await vergehen(10);
			void warnung(false);
			await vergehen(10);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Tor: Tor klemmt', 'Behoben: Tor: Tor klemmt', 'Vorbei: Tor: Tor klemmt · 13:01']);
		});

		it('auch wer den Alarm in der Nachtruhe nicht bekam', async () => {
			zustand = {};
			await nacht();
			await warnung(true);
			vi.setSystemTime(Date.parse('2026-12-20T13:10:00Z'));
			await warnung(false);
			expect(texte('iphone')).toEqual(['Tor: Tor klemmt', 'Behoben: Tor: Tor klemmt']);
			expect(texte('ipad')).toEqual(['Vorbei: Tor: Tor klemmt · 13:00 bis 14:10']);
		});

		it('hat Vink dazwischen neu gestartet, weiß es nicht mehr, wer ihn las, und bleibt bei „Behoben“, auch wenn es erst später ankommt', async () => {
			zustand = {};
			await warnung(true);
			await vergehen(10);
			fehlschlaege_vergessen();
			zustand.ipad = 503;
			void warnung(false);
			await minuten(3);
			zustand = {};
			await minuten(3);
			for (const g of ['iphone', 'ipad']) expect(texte(g), g).toEqual(['Tor: Tor klemmt', 'Behoben: Tor: Tor klemmt']);
		});

		it('hält Alertmanager zwei Male für eines, steht der Alarm dort noch vom ersten: Dann heißt es „Behoben“', async () => {
			zustand = {};
			const am = await alertmanager();
			await webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(60);
			// Weg und wieder da, bevor er sich das nächste Mal meldet.
			am.liste = [{ teil: { seit: 30 } }];
			await abgleichen();
			await vergehen(30);
			await webhook(eingang([{ seit: 30, ende: true, bis: 80 }], '4'));
			for (const g of ['iphone', 'ipad']) expect(titel(g), g).toEqual(['Rauch', 'Behoben: Rauch']);
		});

		it.each([[100, ['Rauch: Rauch brennt', 'Behoben: Rauch: Rauch brennt'], true], [125, ['Vorbei: Rauch: Rauch brennt · 13:00'], false]])('ab zwei Minuten nach dem Ende, nicht früher: nach %i Sekunden', async (nach, soll, eilt) => {
			void app('Rauch');
			await vergehen(10);
			void app();
			await vergehen(nach);
			zustand = {};
			// Neues ist zugleich der nächste Versuch.
			void warnung(true);
			await vergehen(2);
			expect(texte('ipad').filter((t) => t.includes('Rauch'))).toEqual(soll);
			expect(post.find((p) => p.an === 'ipad' && p.titel.includes('Rauch'))!.eilt).toBe(eilt);
		});

		it('brennt daneben noch etwas, von dem es nichts weiß, zählt das, und der Rest heißt „davon behoben“', async () => {
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			void app('Rauch/dach');
			await vergehen(130);
			zustand = {};
			await minuten(5);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt, 1 davon behoben']);
			expect(post.at(-1)!.eilt).toBe(true);
			await app();
			await minuten(1);
			expect(titel('ipad').at(-1)).toBe('Behoben: Rauch');
		});

		it('war daran etwas Kritisches, erfährt es auch, wer nur Kritisches will, und nachts wartet es bis zum Morgen', async () => {
			await geraet('uhr', { umfang: 'kritisch' });
			zustand.uhr = 503;
			const stufen = (...schwere: string[]) => stand_uebernehmen('schluessel:app', stand_lesen({ alarme: schwere.map((s) => ({ labels: { alertname: 'Hitze', severity: s }, annotations: { summary: 'Hitze', description: `Hitze ist ${s}` } })) }));
			void stufen('warning', 'critical');
			await vergehen(10);
			void stufen('warning');
			await vergehen(130);
			await nacht();
			zustand = {};
			await minuten(5);
			const soll = { titel: 'Hitze', text: 'Hitze ist warning\n1 davon behoben', eilt: false };
			expect(post.filter((p) => p.an === 'uhr')).toMatchObject([soll]);
			expect([titel('ipad'), await ruhe()]).toEqual([[], 0]);
			await minuten(55);
			expect(post.filter((p) => p.an === 'ipad')).toMatchObject([soll]);
		});

		it('die Marke bleibt, auch wenn in einer Gruppe mit mehreren Namen dann ein anderer vorn steht', async () => {
			const gruppe = (ende: boolean) => {
				const e = eingang([{ host: 'keller', ende, bis: 10 }, { name: 'Wasser' }]);
				return { ...e, groupLabels: { alertgroup: 'haus' }, commonAnnotations: {} };
			};
			void webhook(gruppe(false));
			await vergehen(10);
			await webhook(eingang([{ host: 'keller', ende: true, bis: 10 }]));
			await vergehen(130);
			zustand = {};
			await minuten(3);
			const [davor, danach] = [post[0], post.find((p) => p.an === 'ipad')!];
			expect([davor.titel, danach.titel]).toEqual(['Rauch', 'Wasser']);
			expect(danach.marke).toBe(davor.marke);
		});

		it('ließ sich einer nicht eintragen, weiß Vink nichts Neueres von ihm: Dann kommt er, wie er war', async () => {
			const echt = db.insert.bind(db);
			vi.spyOn(db, 'insert').mockImplementation(((t: unknown) => {
				const einfuegen = echt(t as never);
				return t !== alarm ? einfuegen : { values: () => { throw new Error('disk full'); } };
			}) as unknown as typeof db.insert);
			void webhook(eingang([{}]));
			await vergehen(200);
			zustand = {};
			await minuten(3);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/nas brennt']);
		});

		it('ließ sich das zweite Mal nicht eintragen, klingelt es dort trotzdem: Das vorige ist kein späteres', async () => {
			zustand = {};
			await webhook(eingang([{ seit: -60 }]));
			await vergehen(5);
			await webhook(eingang([{ seit: -60, ende: true, bis: 5 }]));
			await minuten(12);
			zustand.ipad = 503;
			const echt = db.insert.bind(db);
			vi.spyOn(db, 'insert').mockImplementation(((t: unknown) => {
				const einfuegen = echt(t as never);
				return t !== alarm ? einfuegen : { values: () => { throw new Error('disk full'); } };
			}) as unknown as typeof db.insert);
			// Der Absender bekommt 500, versucht es noch zweimal und gibt dann auf.
			const zweites = mal('zum zweiten Mal', [{ seit: Math.round((Date.now() - basis) / 1000) }]);
			void webhook(zweites);
			await vergehen(30);
			zustand = {};
			for (let i = 0; i < 2; i++) {
				await minuten(1);
				void webhook(zweites);
			}
			await minuten(3);
			expect(texte('ipad').filter((t) => t.includes('zum zweiten Mal'))).toEqual(['Rauch: zum zweiten Mal']);
		});

		it('schickt Alertmanager ihn danach doch noch, kommt auch „Behoben“ noch einmal: Sonst bliebe der Alarm dort stehen', async () => {
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'iphone'));
			const am = await alertmanager();
			zustand = {};
			await webhook(eingang([{ host: 'flur', seit: -60 }], '4'));
			zustand.ipad = 503;
			await vergehen(25);
			const keller = { host: 'keller', seit: 10, ende: true, bis: 15 };
			const beide = eingang([{ host: 'flur', seit: -60, ende: true, bis: 20 }, keller], '4');
			void webhook(beide);
			await minuten(5);
			void webhook(beide);
			await vergehen(5);
			zustand = {};
			await vergehen(125);
			expect(titel('ipad')).toEqual(['Rauch', 'Vorbei: Rauch']);
			// Abgewiesen wurde er, also versucht er es wieder. Der Flur war inzwischen noch einmal da, und für Alertmanager ist das derselbe.
			am.liste = [{ teil: { host: 'flur', seit: 400 } }];
			await abgleichen();
			await vergehen(10);
			await webhook(eingang([{ host: 'flur', seit: 400, ende: true, bis: 460 }, keller], '4'));
			await minuten(2);
			expect(titel('ipad').slice(2)).toEqual(['Rauch', 'Behoben: Rauch']);
			expect(post[2].text).toBe('Rauch/flur brennt\n1 davon behoben');
			expect(post[3].text).toBe('Rauch/flur brennt\nRauch/keller brennt');
		});

		it('ließ er sich nur beim zweiten Mal nicht eintragen, ist es trotzdem derselbe: Danach steht dort nichts mehr', async () => {
			void webhook(eingang([{}]));
			await vergehen(5);
			const echt = db.update.bind(db);
			const kaputt = vi.spyOn(db, 'update').mockImplementation(((t: unknown) => {
				const aendern = echt(t as never);
				return Object.assign(Object.create(aendern), {
					set: (werte: { zustand?: string }) => {
						if (t === alarm && werte.zustand) throw new Error('disk full');
						return aendern.set(werte as never);
					}
				});
			}) as unknown as typeof db.update);
			void webhook(eingang([{}]));
			await vergehen(5);
			kaputt.mockRestore();
			void webhook(eingang([{ ende: true }]));
			await vergehen(130);
			zustand = {};
			await minuten(3);
			expect(titel('ipad')).toEqual(['Vorbei: Rauch']);
		});

		it.each([
			[119, 'Rauch: Rauch/keller brennt, Rauch/dach brennt, Rauch/flur brennt'],
			[120, 'Rauch: Rauch/dach brennt, Rauch/flur brennt, 1 davon behoben']
		] as const)('wechselt die Gruppe nach einem Fehlschlag, zählt die Frist für jedes Mal einzeln (%i Sekunden)', async (sekunden, text) => {
			await alertmanager();
			zustand = { iphone: 403, ipad: 403 };
			const keller = { host: 'keller', seit: -10, ende: true, bis: 0 };
			expect(await webhook(eingang([keller], '4'))).toBe(503);
			await vergehen(sekunden);
			zustand = {};
			// Das Dach meldet der Verteiler zum ersten Mal, obwohl es schon länger vorbei ist.
			const dach = { host: 'dach', seit: -700, ende: true, bis: -600 };
			expect(await webhook(eingang([keller, dach, { host: 'flur', seit: 100 }], '4'))).toBe(200);
			expect(texte()).toEqual([text]);
		});

		it('schickt ihn ein Verteiler zum ersten Mal, bleibt es dabei: erst der Alarm, dann „Behoben“, auch wenn er schon zehn Minuten vorbei ist', async () => {
			zustand = {};
			await webhook(eingang([{ ende: true, seit: -700, bis: -600 }]));
			for (const g of ['iphone', 'ipad']) expect(titel(g)).toEqual(['Rauch', 'Behoben: Rauch']);
			expect(post[0].eilt).toBe(true);
		});

		it('kennt es das längst, klingelt es dafür nicht noch einmal: Neu ist nur, was es verpasst hat', async () => {
			delete zustand.ipad;
			await app('Rauch/dach');
			zustand.ipad = 503;
			void app('Rauch/dach', 'Rauch/keller');
			await vergehen(10);
			void app('Rauch/dach');
			await vergehen(130);
			zustand = {};
			await minuten(5);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt', 'Vorbei: Rauch: Rauch/keller brennt · 13:00']);
			// Die vom Dach bleibt stehen.
			expect(post.at(-1)!.daneben).toBe(true);
		});

		it('steht in einer neueren alles, was von ihr noch übrig ist, kommt nur die', async () => {
			zustand.iphone = 503;
			// Schon länger gestört: Von selbst versucht es Vink dann nur noch alle zwei Minuten.
			void warnung(true);
			await vergehen(90, 2000);
			void app('Rauch/keller');
			await vergehen(5);
			void app('Rauch/dach');
			await vergehen(5);
			// Im Keller zum zweiten Mal, und das endet stumm.
			void app('Rauch/dach', 'Rauch/keller');
			await vergehen(5);
			await stumm('Rauch', 'keller');
			await app('Rauch/dach');
			zustand = {};
			void takt({ nachholen: true });
			await vergehen(5);
			for (const g of ['iphone', 'ipad']) expect(texte(g)).toEqual(['Rauch: Rauch/keller brennt, Rauch/dach brennt', 'Tor: Tor klemmt']);
		});

		it('auch nicht, wenn der, um den es ging, stumm geendet ist: Dann bleibt davon gar nichts', async () => {
			delete zustand.ipad;
			await app('Rauch/dach');
			zustand.ipad = 503;
			void app('Rauch/dach', 'Rauch/keller');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await minuten(1);
			await app('Rauch/dach');
			zustand = {};
			await minuten(5);
			expect(texte('ipad')).toEqual(['Rauch: Rauch/dach brennt']);
		});

		it('kommt der letzte Alarm noch als Alarm an, obwohl schon alles vorbei ist, räumt „Behoben“ ihn danach weg', async () => {
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(3);
			void app('Rauch/keller');
			await vergehen(3);
			void app('Rauch/keller', 'Rauch/flur');
			await vergehen(3);
			void app('Rauch/keller');
			await vergehen(3);
			void app();
			await vergehen(20);
			zustand = {};
			await minuten(5);
			expect(titel('iphone').at(-1)).toBe('Behoben: Rauch');
			expect(titel('ipad').at(-1)).toBe('Behoben: Rauch');
		});

		it('eine Erinnerung an einen, den es schon kennt, klingelt nicht mehr als Alarm: Dann genügt „Behoben“, und wer keine Entwarnungen will, hört nichts', async () => {
			await geraet('uhr', { entwarnungen: false });
			delete zustand.ipad;
			await webhook(eingang([{}]));
			zustand = { ipad: 503, uhr: 503 };
			void webhook(eingang([{}]));
			await vergehen(10);
			void webhook(eingang([{ ende: true, bis: 10 }]));
			await vergehen(10);
			zustand = {};
			await minuten(5);
			expect(titel('iphone')).toEqual(['Rauch', 'Rauch', 'Behoben: Rauch']);
			expect(titel('ipad')).toEqual(['Rauch', 'Behoben: Rauch']);
			expect(titel('uhr')).toEqual(['Rauch']);
		});

		it('sagt es erst danach der Absender, braucht es das „Behoben“ dort nicht mehr', async () => {
			const am = await alertmanager();
			am.liste = [{ teil: { seit: -5 } }];
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			am.liste = [];
			await abgleichen();
			await vergehen(130);
			zustand = {};
			await minuten(3);
			expect(titel('ipad')).toEqual(['Vorbei: Rauch']);
			// Dazwischen etwas anderes derselben Art.
			void webhook(eingang([{ host: 'dach', seit: 200 }], '4'));
			await vergehen(2);
			void webhook(eingang([{ seit: -5, ende: true, bis: 10 }], '4'));
			await vergehen(2);
			expect(titel('iphone')).toEqual(['Rauch', 'Rauch', 'Behoben: Rauch']);
			expect(titel('ipad')).toEqual(['Vorbei: Rauch', 'Rauch']);
		});

		it('brennt derselbe schon wieder, geht es um das neue Mal: Alertmanager hält beide für eines und meldet es nicht eigens', async () => {
			const am = await alertmanager();
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			am.liste = [{ teil: { seit: 8 } }];
			await abgleichen();
			await minuten(4);
			zustand = {};
			await minuten(3);
			const [neu] = await aktive();
			expect(neu.beginn).toEqual(new Date(basis + 8000));
			expect(post.filter((p) => p.an === 'ipad')).toMatchObject([{ titel: 'Rauch', eilt: true, pfad: `/alarm/${neu.id}` }]);
		});

		it('meldet Alertmanager es danach doch eigens, erfahren es auch die anderen Geräte', async () => {
			const am = await alertmanager();
			zustand = {};
			await webhook(eingang([{ seit: -5 }], '4'));
			post = [];
			// Die Erinnerung daran erreicht niemanden.
			zustand = { iphone: 403, ipad: 503 };
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			am.liste = [{ teil: { seit: 30 } }];
			await vergehen(30);
			await abgleichen();
			// Aus der Schlange des einen kommt sie doch noch und nennt schon das neue Mal.
			zustand = {};
			await vergehen(60);
			expect([titel('iphone'), titel('ipad')]).toEqual([[], ['Rauch']]);
			const status = webhook(eingang([{ seit: 30 }], '4'));
			await vergehen(3);
			expect(await status).toBe(200);
			expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], ['Rauch']]);
		});

		it('und danach sagt ihm auch jemand das Ende: „Behoben“ vom vorigen Mal wartet, bis auch das neue vorbei ist', async () => {
			const am = await alertmanager();
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			void webhook(eingang([{ seit: -5, ende: true, bis: 10 }], '4'));
			await vergehen(5);
			// Das neue Mal steht nur auf der Liste. Dessen Ende meldet Alertmanager nicht.
			am.liste = [{ teil: { seit: 14 } }];
			await abgleichen();
			await minuten(1);
			zustand = {};
			await minuten(3);
			expect(titel('ipad')).toEqual(['Rauch']);
			am.liste = [];
			await abgleichen();
			await minuten(2);
			expect(titel('iphone')).toEqual(['Rauch', 'Behoben: Rauch']);
			expect(titel('ipad')).toEqual(['Rauch', 'Behoben: Rauch']);
		});

		it('erreichte er niemanden, sagt eine Mitteilung beides, und wer zuhört, hält das nicht für einen neuen Alarm', async () => {
			zustand.iphone = 403;
			zustand.ipad = 403;
			await app('Rauch');
			await vergehen(60);
			await app();
			// Ein Neustart: Was Vink schon versucht hat, weiß es nicht mehr.
			fehlschlaege_vergessen();
			await vergehen(600);
			zustand = {};
			const gehoert = zuhoeren();
			await minuten(3);
			expect(gehoert).toEqual(['entwarnung Vorbei: Rauch (0 aktiv, 1 behoben)']);
			for (const g of ['iphone', 'ipad']) expect(texte(g)).toEqual(['Vorbei: Rauch: Rauch brennt · 13:00 bis 13:01']);
			expect((await verlauf()).at(-1)).toBe('Vorbei: Rauch: 2 Gerät(e)');
			expect((await db.select().from(alarm)).map((a) => [a.gemeldetAm !== null, a.entwarnungOffen, a.meldungen])).toEqual([[true, false, 1]]);
		});

		it.each([['holt ihn der Takt hervor', 403], ['kommt er aus der Schlange eines Geräts', 503]])('wer zuhört, erfährt das Ende auch dann genau einmal: %s', async (_, wie) => {
			const gehoert = zuhoeren();
			zustand = { iphone: wie, ipad: wie };
			void app('Rauch');
			await vergehen(10);
			void app();
			// Der Takt versucht es mehrmals, als es schon lange vorbei ist. Oder er kommt gar nicht erst dazu.
			if (wie === 403) await minuten(15);
			else await vergehen(300, 2000);
			zustand = {};
			if (wie === 503) await vergehen(130, 2000);
			await minuten(12);
			for (const g of ['iphone', 'ipad']) expect(titel(g)).toEqual(['Vorbei: Rauch']);
			expect(gehoert).toEqual(['alarm Rauch (1 aktiv, 0 behoben)', 'entwarnung Vorbei: Rauch (0 aktiv, 1 behoben)']);
		});

		it('auch bei einem verbundenen Alertmanager', async () => {
			const gehoert = zuhoeren();
			const am = await alertmanager();
			am.liste = [{ teil: { seit: -5 } }];
			zustand.iphone = 503;
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			am.liste = [];
			await abgleichen();
			await vergehen(130);
			zustand = {};
			// Etwas Neues ist zugleich der nächste Versuch, noch vor dem Takt.
			void app('Wasser');
			await vergehen(3);
			await minuten(2);
			for (const g of ['iphone', 'ipad']) expect(titel(g), g).toEqual(['Vorbei: Rauch', 'Wasser']);
			expect(gehoert.filter((x) => x.includes('Rauch'))).toEqual(['alarm Rauch (1 aktiv, 0 behoben)', 'entwarnung Vorbei: Rauch (0 aktiv, 1 behoben)']);
		});

		it('auch wenn „Behoben“ erst später ankommt und dort „Vorbei“ heißt', async () => {
			const gehoert = zuhoeren();
			void warnung(true);
			await vergehen(10);
			zustand.iphone = 503;
			void warnung(false);
			await vergehen(10);
			zustand = { iphone: 503 };
			// Etwas Neues ist zugleich der nächste Versuch, noch vor dem Takt.
			void app('Rauch');
			await vergehen(10);
			expect(texte('ipad')).toEqual(['Rauch: Rauch brennt', 'Vorbei: Tor: Tor klemmt · 13:00']);
			await minuten(2);
			expect(gehoert.filter((x) => x.includes('Tor'))).toEqual(['alarm Tor (1 aktiv, 0 behoben)', 'entwarnung Behoben: Tor (0 aktiv, 1 behoben)']);
			expect((await db.select().from(alarm).where(eq(alarm.name, 'Tor'))).map((a) => [a.meldungen, a.entwarnungOffen])).toEqual([[1, false]]);
		});

		it('auch wenn er zuerst aus der Schlange eines Geräts kommt', async () => {
			zustand.iphone = 503;
			void app('Rauch');
			await vergehen(20);
			void app();
			await vergehen(130);
			zustand = {};
			void warnung(true);
			await vergehen(2);
			for (const g of ['iphone', 'ipad']) expect(titel(g)).toEqual(['Vorbei: Rauch', 'Tor']);
			await minuten(12);
			expect(post).toHaveLength(4);
			expect((await db.select().from(alarm).where(eq(alarm.name, 'Rauch'))).map((a) => [a.gemeldetAm !== null, a.entwarnungOffen, a.meldungen])).toEqual([[true, false, 1]]);
		});

		it('der Ersatzweg bekommt ihn weiter als Alarm und danach „resolved“: Sonst stünde er dort für immer', async () => {
			await mit_ersatz();
			ersatz_geht = false;
			zustand = { iphone: 403, ipad: 403 };
			await app('Rauch');
			await app();
			await vergehen(300);
			ersatz_geht = true;
			ersatz.anfragen.length = 0;
			await minuten(1);
			expect(ueber_ersatz()).toEqual(['firing Rauch', 'resolved Rauch']);
		});
	});

	describe('In der Nacht', () => {
		it('weckt Kritisches, das längst vorbei ist, niemanden: Es kommt am Morgen selbst, und die Zusammenfassung zählt es nicht', async () => {
			void app('Rauch');
			await vergehen(10);
			void Promise.all([app(), warnung(true)]);
			await vergehen(130);
			await nacht();
			zustand = {};
			await minuten(55);
			expect(titel('ipad')).toEqual([]);
			expect(await ruhe()).toBe(1);
			await minuten(5);
			await nachtruhe_pruefen();
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: Rauch brennt · 13:00', 'Während der Nachtruhe: Eine Mitteilung kam leise an. Nichts davon war kritisch.']);
		});

		it('ist das einzige Gerät im Schlaf, bleibt es bis zum Morgen offen, auch über einen Neustart, und der Ersatzweg weckt auch niemanden', async () => {
			await mit_ersatz();
			ersatz_geht = false;
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'iphone'));
			void app('Rauch');
			await vergehen(10);
			void app();
			await vergehen(130);
			await nacht();
			ersatz_geht = true;
			ersatz.anfragen.length = 0;
			zustand = {};
			await minuten(20);
			fehlschlaege_vergessen();
			await minuten(20);
			expect([post, ueber_ersatz()]).toEqual([[], []]);
			expect((await zeile('nas'))!.gemeldetAm).toBeNull();
			await minuten(25);
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: Rauch brennt · 13:00']);
			expect(ueber_ersatz()).toEqual([]);
		});

		it('steht daneben eine Warnung, die noch feuert, zählt die wie jede andere', async () => {
			void webhook(eingang([{ host: 'keller', seit: 0 }]));
			await vergehen(10);
			const e = eingang([{ host: 'flur', seit: 10 }, { host: 'keller', seit: 0, ende: true, bis: 10 }]);
			e.alerts[0].labels.severity = 'warning';
			void webhook(e);
			await vergehen(130);
			await nacht();
			zustand = {};
			await minuten(55);
			expect([titel('ipad'), await ruhe()]).toEqual([[], 1]);
			await minuten(5);
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: Rauch/keller brennt · 13:00']);
		});

		it('ein Brief, von dem nachts ein Teil stumm ist, zählt am Morgen einmal', async () => {
			const zwei = (...hosts: string[]) => stand_uebernehmen('schluessel:x', stand_lesen({ alarme: hosts.map((host) => ({ labels: { alertname: 'Tor', host, severity: 'warning' }, annotations: { summary: 'Tor' } })) }));
			void zwei('links', 'rechts');
			await vergehen(10);
			await stumm('Tor', 'links');
			await minuten(1);
			await nacht();
			zustand = {};
			await minuten(3);
			expect(await ruhe()).toBe(1);
			await laut();
			await minuten(3);
			expect([post.filter((p) => p.an === 'ipad'), await ruhe()]).toEqual([[], 1]);
		});

		it('brennt es noch, klingelt es auch nachts', async () => {
			void app('Rauch');
			await vergehen(10);
			await nacht();
			zustand = {};
			await minuten(3);
			expect(post.at(-1)).toMatchObject({ an: 'ipad', titel: 'Rauch', eilt: true });
		});

		it.each([['holt sie zuerst die Schlange hervor', 0], ['holt sie zuerst der Takt hervor', 1]])('zählt eine Warnung einmal, die niemanden erreichte: %s', async (_, takt_zuerst) => {
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'iphone'));
			void warnung(true);
			await vergehen(3);
			await nacht();
			zustand = {};
			if (takt_zuerst) await takt({ nachholen: true });
			await vergehen(20);
			await minuten(12);
			expect(post).toEqual([]);
			expect(await ruhe()).toBe(1);
			// Die nächste Nacht zählt von vorn.
			vi.setSystemTime(Date.parse('2026-12-20T14:00:00Z'));
			await nachtruhe_pruefen();
			expect(texte('ipad')).toEqual(['Während der Nachtruhe: Eine Mitteilung kam leise an. Nichts davon war kritisch.']);
			vi.setSystemTime(Date.parse('2026-12-21T12:30:00Z'));
			await warnung(false);
			expect(await ruhe()).toBe(1);
		});
	});

	describe('Schweigt die Quelle der Regeln, lässt Alertmanager auch ablaufen, was noch brennt:', () => {
		let am: Awaited<ReturnType<typeof alertmanager>>;
		let weg: boolean;
		beforeEach(async () => {
			am = await alertmanager();
			weg = false;
			const g = await gegenstelle(() => (weg ? { status: 502 } : { json: { status: 'success', data: { groups: [] } } }));
			zu.push(g.zu);
			await verbinden('regeln', g.url);
			await regeln_pruefen();
		});
		const schweigen = async (ja: boolean) => ((weg = ja), await regeln_pruefen());
		const weiter = async (n: number) => {
			for (let i = 0; i < n; i++) await abgleichen(), await minuten(1);
		};
		const allein = () => db.delete(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'iphone'));
		const klemmt = { name: 'Tor', seit: -5 };
		const tor = (ende: boolean) => {
			const e = eingang([{ ...klemmt, ende, bis: 200 }], '4');
			for (const a of e.alerts) a.labels.severity = 'warning';
			return e;
		};

		it.each([['am Tag', false], ['und in der Nacht weckt er', true]])('Kommt er verspätet an, bleibt er ein Alarm, der drängt, %s', async (_, nachts) => {
			am.liste = [{ teil: { seit: -5 } }];
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			await schweigen(true);
			await weiter(3);
			am.liste = [];
			await weiter(4);
			if (nachts) await nacht();
			zustand = {};
			await weiter(3);
			expect(post.filter((p) => p.an === 'ipad').map((p) => [p.titel, p.eilt])).toEqual([['Rauch', true]]);
		});

		it('„Behoben“ von Alertmanager geht hinaus wie sonst, aber wo der Alarm nie stand, kommt zuerst er', async () => {
			am.liste = [{ teil: klemmt }];
			void webhook(tor(false));
			await vergehen(10);
			await schweigen(true);
			await weiter(3);
			am.liste = [];
			void webhook(tor(true));
			await weiter(4);
			zustand = {};
			await weiter(4);
			for (const g of ['iphone', 'ipad']) expect(titel(g), g).toEqual(['Tor', 'Behoben: Tor']);
		});

		it.each<[string, () => Promise<unknown>, string[]]>([
			['ist dort gerade Nachtruhe', () => nacht(), ['Während der Nachtruhe']],
			['lehnt der Push-Dienst ihn ab', async () => (zustand.ipad = 403), []]
		])('Kommt er dort dabei nicht an, versucht Vink es nicht jede Minute wieder: %s', async (_, dann, am_morgen) => {
			am.liste = [{ teil: klemmt }];
			void webhook(tor(false));
			await vergehen(10);
			await schweigen(true);
			await weiter(3);
			am.liste = [];
			void webhook(tor(true));
			await weiter(4);
			zustand = {};
			await dann();
			await vergehen(130);
			const versuche = sendNotification.mock.calls.length;
			await weiter(5);
			expect(titel('ipad')).toEqual([]);
			expect(sendNotification).toHaveBeenCalledTimes(versuche);
			zustand = {};
			vi.setSystemTime(Date.parse('2026-12-20T13:01:00Z'));
			await nachtruhe_pruefen();
			await weiter(3);
			expect(titel('ipad')).toEqual(am_morgen);
		});

		it('Muss Vink selbst sagen, dass er vorbei ist, wartet das, bis es jemand belegt', async () => {
			await allein();
			am.liste = [{ teil: { seit: -5 } }];
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			await schweigen(true);
			await weiter(3);
			am.liste = [];
			await weiter(4);
			zustand = {};
			await weiter(5);
			expect(titel('ipad')).toEqual(['Rauch']);
			await schweigen(false);
			await weiter(2);
			expect(titel('ipad')).toEqual(['Rauch', 'Behoben: Rauch']);
		});

		it('Lief er stumm ab und brennt danach weiter, klingelt es auch, wo er noch fehlt', async () => {
			am.liste = [{ teil: { seit: -5 } }];
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			am.liste = [{ teil: { seit: -5 }, stumm: true }];
			await weiter(1);
			await schweigen(true);
			am.liste = [];
			await weiter(4);
			zustand = {};
			await weiter(3);
			expect(titel('ipad')).toEqual([]);
			// Alertmanager hat ihn schon gemeldet und tut es nicht noch einmal.
			am.liste = [{ teil: { seit: -5 } }];
			await schweigen(false);
			await weiter(2);
			expect(titel('ipad')).toEqual(['Rauch']);
		});

		it('Lief er stumm ab und ist wirklich vorbei, will davon niemand mehr hören', async () => {
			am.liste = [{ teil: { seit: -5 } }];
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			am.liste = [{ teil: { seit: -5 }, stumm: true }];
			await weiter(1);
			await schweigen(true);
			am.liste = [];
			await weiter(4);
			zustand = {};
			await schweigen(false);
			await weiter(4);
			expect(titel('ipad')).toEqual([]);
		});

		it.each([['schon davor', 60], ['gleich nach ihrer letzten Antwort', 0]])('Was %s endete, war wirklich vorbei', async (_, davor) => {
			am.liste = [{ teil: { seit: -5 } }];
			void webhook(eingang([{ seit: -5 }], '4'));
			await vergehen(10);
			if (!davor) await regeln_pruefen();
			am.liste = [];
			await vergehen(5);
			await abgleichen();
			await vergehen(davor);
			if (davor) await regeln_pruefen();
			await schweigen(true);
			await weiter(4);
			zustand = {};
			await weiter(3);
			expect(texte('ipad')).toEqual(['Vorbei: Rauch: Rauch/nas brennt · 12:59 bis 13:00']);
		});

		it('Was eine App oder Grafana meldet, hängt nicht an dieser Quelle', async () => {
			void Promise.all([app('Rauch'), webhook(eingang([{ name: 'Wasser', seit: 0 }]))]);
			await vergehen(10);
			await schweigen(true);
			await weiter(3);
			void Promise.all([app(), webhook(eingang([{ name: 'Wasser', seit: 0, ende: true, bis: 190 }]))]);
			await weiter(4);
			zustand = {};
			await weiter(3);
			expect(titel('ipad').sort()).toEqual(['Vorbei: Rauch', 'Vorbei: Wasser']);
		});
	});

	it('Hängt Pleje, wartet nichts darauf, was hier liegt, und der nächste Brand kommt gleich', async () => {
		const pleje = await falsches_pleje();
		zu.push(pleje.zu);
		await pleje_verbinden({ url: pleje.url, schluessel: SCHLUESSEL, melden: false }, 'https://vink.example.net');
		for (let i = 0; i < 12; i++) void webhook(eingang([{ name: `Alarm${i}`, seit: i }])), await vergehen(2);
		pleje.welt.langsam_ms = 24 * 3600_000;
		// So alt nimmt Vink nichts mehr, was es von Pleje weiß.
		await minuten(35);
		zustand = {};
		const ab = Date.now();
		void webhook(eingang([{ name: 'Neu', seit: 2300 }]));
		await vergehen(20);
		const neu = post.find((p) => p.an === 'ipad' && p.titel === 'Neu')!;
		expect((neu.um - ab) / 1000).toBeLessThan(3);
		expect(titel('ipad')).toHaveLength(13);
	});

	it('Beim ersten Versuch fragt Vink Pleje, welche Zelle es braucht, bei einem späteren nicht noch einmal', async () => {
		const pleje = await falsches_pleje();
		zu.push(pleje.zu);
		await pleje_verbinden({ url: pleje.url, schluessel: SCHLUESSEL, melden: false }, 'https://vink.example.net');
		const gefragt = () => pleje.anfragen.filter((a) => a.pfad.includes('/batterien')).length;
		const vorher = gefragt();
		pleje.welt.aus = true;
		zustand.iphone = 503;
		void app('Rauch');
		await vergehen(10);
		const beim_ersten = gefragt();
		expect(beim_ersten).toBeGreaterThan(vorher);
		zustand = {};
		await vergehen(30);
		expect([titel('iphone'), titel('ipad')]).toEqual([['Rauch'], ['Rauch']]);
		expect(gefragt()).toBe(beim_ersten);
	});

	describe('Ging nur die Antwort verloren, klingelt jedes Mal dort trotzdem genau einmal:', () => {
		/** Eine `nr`, die es schon kennt, zeigt ein Gerät still (reihenfolge.test.ts). */
		const klang = (an = 'ipad') => {
			const kennt = new Set<string>();
			return post
				.filter((p) => p.an === an)
				.map((p) => {
					const still = kennt.has(p.nr);
					kennt.add(p.nr);
					return `${still ? 'still' : 'klingelt'} ${p.pfad} ${p.titel}: ${p.text.replaceAll('\n', ', ')}`;
				});
		};
		const klingelt = () => klang().filter((x) => x.startsWith('klingelt'));
		const allein = () => db.delete(pushAnmeldung).where(eq(pushAnmeldung.geraetename, 'iphone'));
		/** Es kommt an, nur Vink erfährt es nicht. Danach geht dort eine Weile nichts. */
		const ohne_antwort = async (tun: () => Promise<unknown>, sekunden = 9) => {
			zustand.ipad = 'antwortet nicht';
			void tun();
			await vergehen(sekunden);
			zustand.ipad = 503;
		};

		it.each([
			['auf dem einzigen Gerät', true, false],
			['auf einem von zweien', false, false],
			['und auch davon ging die Antwort verloren', false, true]
		])('Brennt derselbe wieder, klingelt es dafür, auch wenn Vink es zuerst auf der Liste von Alertmanager sieht, %s', async (_, einziges, wieder_verloren) => {
			if (einziges) await allein();
			const am = await alertmanager();
			const abgleichen_und_warten = async (n: number) => {
				for (let i = 0; i < n; i++) await abgleichen(), await minuten(1);
			};
			const [erstes, zweites] = [{ seit: -5 }, { seit: 600 }];
			am.liste = [{ teil: erstes }];
			await ohne_antwort(() => webhook(eingang([erstes], '4')));
			await abgleichen_und_warten(4);
			am.liste = [];
			if (!einziges) await webhook(eingang([{ ...erstes, ende: true, bis: 250 }], '4'));
			await abgleichen_und_warten(6);
			am.liste = [{ teil: zweites }];
			await abgleichen();
			if (wieder_verloren) await ohne_antwort(() => vergehen(0), 130);
			zustand = {};
			await abgleichen_und_warten(3);
			expect(await webhook(eingang([zweites], '4'))).toBe(200);
			await abgleichen_und_warten(3);
			expect(klingelt()).toEqual(['klingelt /alarm/1 Rauch: Rauch/nas brennt', 'klingelt /alarm/2 Rauch: Rauch/nas brennt']);
			expect(klang().at(-1)).toContain('/alarm/2');
		});

		describe('Die Zusammenfassung am Morgen', () => {
			const TAG = 86400_000;
			/** Wie der Takt, jede Minute. */
			const morgens = async (n: number) => {
				for (let i = 0; i < n; i++) void nachtruhe_pruefen(), await vergehen(60);
			};
			let tor = true;
			/** Eine Warnung fällt in die Nachtruhe, eine Stunde später ist sie vorbei. */
			const nacht_mit_warnung = async (tag = 0) => {
				vi.setSystemTime(Date.parse('2026-12-20T12:30:00Z') + tag * TAG);
				await warnung(tor);
				tor = !tor;
				vi.setSystemTime(Date.parse('2026-12-20T13:30:00Z') + tag * TAG);
			};
			beforeEach(async () => {
				tor = true;
				zustand = {};
				await allein();
				await nacht();
				await nacht_mit_warnung();
			});

			it('klingelt einmal und liegt danach immer seltener neu da, bis eine Antwort kommt', async () => {
				zustand.ipad = 'antwortet nicht';
				const beginn = Date.now();
				await morgens(60);
				expect(klingelt()).toEqual(['klingelt /verlauf?ansicht=mitteilungen Während der Nachtruhe: Eine Mitteilung kam leise an. Nichts davon war kritisch.']);
				// Nach zwei Minuten, vier, acht und dann alle fünfzehn, gerechnet ab dem Ende des Wartens und zur nächsten vollen.
				expect(post.map((m) => Math.round((m.um - beginn) / 60_000))).toEqual([0, 3, 8, 17, 33, 49]);
				zustand = {};
				await morgens(15);
				expect(post).toHaveLength(7);
				await morgens(20);
				expect([post.length, klingelt().length]).toEqual([7, 1]);
				// Am nächsten Tag ist es eine andere.
				await nacht_mit_warnung(1);
				await morgens(2);
				expect([post.length, klingelt().length]).toEqual([8, 2]);
			});

			it.each([
				['Der Push-Dienst kann gerade nicht', 10, 503],
				['Der Push-Dienst kann gerade nicht', 11, 503],
				['Es kommt keine Verbindung zustande', 10, 'kein Netz'],
				['Es kommt keine Verbindung zustande', 11, 'kein Netz'],
				['Keine seiner Adressen nimmt eine an', 10, 'keine Adresse'],
				['Keine seiner Adressen nimmt eine an', 11, 'keine Adresse']
			] as const)('%s: Nach %i Minuten geht es wieder, dann kommt sie gleich und klingelt', async (_, n, warum) => {
				zustand.ipad = warum;
				await morgens(n);
				expect(post).toEqual([]);
				zustand = {};
				await morgens(1);
				expect(klingelt()).toHaveLength(1);
				await morgens(5);
				expect(post).toHaveLength(1);
			});

			it('ein Alarm, zu dem die Antwort ausblieb, hält sie nicht auf', async () => {
				await ohne_antwort(() => app('Rauch'), 60);
				zustand = {};
				await morgens(1);
				expect(klingelt()).toEqual([expect.stringContaining('Rauch: '), expect.stringContaining('Während der Nachtruhe: ')]);
			});

			it.each([
				['kam', undefined, 1, 'Eine Mitteilung kam'],
				['fehlt', 'antwortet nicht', 3, '3 Mitteilungen kamen']
			] as const)('gibt es am selben Tag noch eine zweite, klingelt auch die, und am nächsten wieder: Die Antwort zur ersten %s', async (_, wie, n, text) => {
				if (wie) zustand.ipad = wie;
				await morgens(1);
				await db.update(pushAnmeldung).set({ ruheVerpasst: n });
				await morgens(9);
				zustand = {};
				await morgens(15);
				expect(klingelt()).toEqual([expect.stringContaining('Eine Mitteilung kam'), expect.stringContaining(text)]);
				await nacht_mit_warnung(1);
				await morgens(1);
				expect(klingelt()).toHaveLength(3);
			});

			it('ging die Uhr vor, kommt sie trotzdem, sobald die wieder stimmt', async () => {
				const richtig = Date.now();
				zustand.ipad = 'haengt';
				vi.setSystemTime(richtig + 3 * TAG);
				await morgens(1);
				vi.setSystemTime(richtig);
				zustand = {};
				await morgens(1);
				expect(klingelt()).toHaveLength(1);
			});

			it('blieb die Antwort den ganzen Tag aus, klingelt am nächsten trotzdem die neue', async () => {
				zustand.ipad = 'antwortet nicht';
				await morgens(5);
				await nacht_mit_warnung(1);
				await morgens(5);
				expect(klingelt()).toHaveLength(2);
				expect(klang().at(-1)).toMatch(/2 Mitteilungen kamen leise an/);
			});
		});

		it('War ein Teil gerade stumm, klingelt es für ihn, sobald er wieder laut ist', async () => {
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(10);
			await stumm('Rauch', 'keller');
			await ohne_antwort(() => takt({ nachholen: true }), 120);
			expect(klingelt()).toEqual(['klingelt /alarm/2 Rauch: Rauch/dach brennt']);
			await laut();
			zustand = {};
			await minuten(4);
			expect(klingelt()).toEqual(['klingelt /alarm/2 Rauch: Rauch/dach brennt', 'klingelt /aktiv Rauch: Rauch/keller brennt, Rauch/dach brennt']);
		});

		it('Klingelte er dort schon, bevor ihn jemand stummschaltete, kommt er danach still', async () => {
			await ohne_antwort(() => app('Rauch/keller'));
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(5);
			await stumm('Rauch', 'keller');
			await minuten(1);
			zustand = {};
			await minuten(3);
			await laut();
			await minuten(2);
			expect(klang()).toEqual(['klingelt /alarm/1 Rauch: Rauch/keller brennt', 'klingelt /alarm/2 Rauch: Rauch/dach brennt', 'still /alarm/1 Rauch: Rauch/keller brennt']);
		});

		it.each<[string, number | 'reisst']>([['wies der Push-Dienst dazwischen eine ab', 503], ['blieb dazwischen auch eine ohne Antwort', 'reisst']])('Auch das: %s, in der mehr stand', async (_, dazwischen) => {
			// Die erste versucht Vink oft, die zweite nur kurz.
			await ohne_antwort(() => app('Rauch/keller'), 400);
			zustand.ipad = dazwischen;
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(4);
			await stumm('Rauch', 'dach');
			await minuten(1);
			zustand = {};
			await minuten(3);
			expect(klingelt()).toEqual(['klingelt /alarm/1 Rauch: Rauch/keller brennt']);
			expect(klang().at(-1)).toBe('still /alarm/1 Rauch: Rauch/keller brennt');
		});

		it('nennt für den Rest einer Gruppe alle passenden Versuche ohne Antwort', async () => {
			await ohne_antwort(() => app('Rauch/keller'), 60);
			const einzeln = post.find((p) => p.an === 'ipad')!;
			await ohne_antwort(() => app('Rauch/keller', 'Rauch/dach'), 30);
			const zusammen = post.find((p) => p.an === 'ipad' && p.text.includes('dach'))!;
			expect(zusammen.nr).not.toBe(einzeln.nr);
			expect(zusammen.auch).toBeUndefined();
			await stumm('Rauch', 'dach');
			await minuten(1);
			zustand = {};
			await minuten(3);
			const rest = post.findLast((p) => p.an === 'ipad')!;
			expect(rest.text).toBe('Rauch/keller brennt');
			expect([rest.nr, ...(rest.auch ?? [])].sort()).toEqual([einzeln.nr, zusammen.nr].sort());
		});

		it('Auch wenn er statt keiner Antwort einen Fehler sah: Ein Proxy sagt 504, und sie kam trotzdem an', async () => {
			zustand.ipad = 504;
			void app('Rauch');
			await minuten(4);
			const nummern = sendNotification.mock.calls.filter(([g]) => g.endpoint.endsWith('/ipad')).map(([, inhalt]) => JSON.parse(inhalt).nr);
			expect(nummern.length).toBeGreaterThan(3);
			expect(new Set(nummern).size).toBe(1);
		});

		it('Auch wenn es mehreren so ging', async () => {
			await ohne_antwort(() => Promise.all([app('Rauch', 'Wasser'), warnung(true)]), 12);
			await minuten(2);
			zustand = {};
			await minuten(3);
			expect(klingelt().sort()).toEqual(['klingelt /alarm/1 Rauch: Rauch brennt', 'klingelt /alarm/2 Wasser: Wasser brennt', 'klingelt /alarm/3 Tor: Tor klemmt']);
			expect(klang().length).toBeGreaterThan(3);
		});

		it('Wird aus der Warnung etwas Kritisches, klingelt es dafür', async () => {
			await allein();
			await ohne_antwort(() => webhook(warnt([{ host: 'keller' }])));
			zustand = {};
			await webhook(eingang([{ host: 'keller' }]));
			await minuten(2);
			expect(klingelt()).toEqual(Array(2).fill('klingelt /alarm/1 Rauch: Rauch/keller brennt'));
			expect(post.map((p) => p.schwere)).toEqual(['warning', 'critical']);
		});

		it('Ist er inzwischen vorbei, steht das still da', async () => {
			await ohne_antwort(() => app('Rauch'));
			void app();
			await minuten(3);
			zustand = {};
			await minuten(3);
			expect(klang()).toEqual(['klingelt /alarm/1 Rauch: Rauch brennt', 'still /alarm/1 Vorbei: Rauch: Rauch brennt · 13:00']);
		});

		it('Begann daneben noch etwas und ist auch das vorbei, klingelt es dafür', async () => {
			await ohne_antwort(() => app('Rauch/keller'));
			void app('Rauch/keller', 'Rauch/dach');
			await vergehen(5);
			void app();
			await minuten(4);
			zustand = {};
			await minuten(3);
			expect(klingelt()).toEqual(['klingelt /alarm/1 Rauch: Rauch/keller brennt', 'klingelt /verlauf Vorbei: Rauch: Rauch/keller brennt · 13:00, Rauch/dach brennt · 13:00']);
		});

		it('Auch für ein Mal, von dem es dabei nur das Ende liest', async () => {
			zustand = {};
			await webhook(warnt([{ host: 'keller', seit: -60 }]));
			await ohne_antwort(() => webhook(warnt([{ host: 'dach', seit: 0 }])));
			// Kritisches versucht das Gerät zuerst, so lange wartet alles andere.
			void app('Wasser');
			await vergehen(5);
			void webhook(warnt([{ host: 'keller', seit: -60, ende: true, bis: 5 }, { host: 'dach', seit: 0 }]));
			await vergehen(5);
			void webhook(warnt([{ host: 'keller', seit: 15 }, { host: 'dach', seit: 0 }]));
			await vergehen(5);
			void webhook(warnt([{ host: 'keller', seit: 15, ende: true, bis: 20 }, { host: 'dach', seit: 0, ende: true, bis: 20 }]));
			await minuten(3);
			// „Wasser“ kommt noch an, danach geht wieder jede Antwort verloren.
			zustand.ipad = async () => void (zustand.ipad = 'antwortet nicht');
			await minuten(5);
			zustand = {};
			await minuten(3);
			expect(klang().length).toBeGreaterThan(6);
			expect(klingelt().filter((x) => !x.includes('Wasser'))).toEqual(['klingelt /alarm/1 Rauch: Rauch/keller brennt', 'klingelt /alarm/2 Rauch: Rauch/dach brennt', 'klingelt /verlauf Vorbei: Rauch: Rauch/dach brennt · 13:00, Rauch/keller brennt · 13:00']);
		});

		it('Auch für eines von vor dem letzten Neustart: Dass es das kennt, nimmt Vink nur an', async () => {
			void webhook(warnt([{ host: 'keller', seit: -60 }]));
			await vergehen(5);
			fehlschlaege_vergessen();
			await vergehen(10);
			await ohne_antwort(() => webhook(warnt([{ host: 'dach', seit: 10 }])));
			void webhook(warnt([{ host: 'keller', seit: -60, ende: true, bis: 25 }, { host: 'dach', seit: 10, ende: true, bis: 25 }]));
			await minuten(3);
			zustand = {};
			await minuten(3);
			expect(klingelt()).toEqual(['klingelt /alarm/2 Rauch: Rauch/dach brennt', 'klingelt /verlauf Vorbei: Rauch: Rauch/dach brennt · 13:00, Rauch/keller brennt · 12:59 bis 13:00']);
		});

		it('Für „Behoben“ auch, selbst wenn es einen Teil davon schon weiß', async () => {
			await allein();
			zustand = {};
			await webhook(warnt([{ host: 'keller' }]));
			// „Rauch/dach brennt, 1 davon behoben“ kommt an, vom „Behoben“ danach geht die Antwort verloren.
			zustand.ipad = async () => void (zustand.ipad = 'antwortet nicht');
			void webhook(warnt([{ host: 'keller', ende: true }, { host: 'dach', seit: -5, ende: true }]));
			await minuten(6);
			zustand = {};
			await minuten(3);
			expect(klingelt()).toEqual(['klingelt /alarm/1 Rauch: Rauch/keller brennt', 'klingelt /verlauf Rauch: Rauch/dach brennt, 1 davon behoben', 'klingelt /verlauf Behoben: Rauch: Rauch/keller brennt, Rauch/dach brennt']);
			expect(klang().length).toBeGreaterThan(5);
		});

		it('Erinnert der Absender daran, klingelt es noch einmal, und auch das nur einmal', async () => {
			await ohne_antwort(() => webhook(eingang([{ host: 'keller' }])));
			await minuten(5);
			void webhook(eingang([{ host: 'keller' }]));
			await ohne_antwort(() => vergehen(0), 130);
			zustand = {};
			await minuten(4);
			expect(klingelt()).toEqual(Array(2).fill('klingelt /alarm/1 Rauch: Rauch/keller brennt'));
			expect(klang().length).toBeGreaterThan(2);
		});
	});
});
