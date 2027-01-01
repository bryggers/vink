/**
 * Vom Alarm aufs Handy (lib/server/push.ts, eingang.ts › zustellen): Was ein
 * Gerät bekommt, was geschieht, wenn der Push-Dienst stört, und dass am Ende
 * jede Mitteilung genau einmal ankommt. Der Push-Dienst ist nachgebaut, alles
 * andere echt.
 */
import { createECDH, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq, sql } from 'drizzle-orm';
import { abgleichen, aktive, beenden, zahl_aktiv } from '#lib/server/alarme';
import { db } from '#lib/server/db';
import { alarm, benutzer, meldung, pushAnmeldung, stummschaltung } from '#lib/server/db/schema';
import { alles_hinaus, fehlschlaege_vergessen, stand_lesen, stand_uebernehmen, takt, webhook_annehmen } from '#lib/server/eingang';
import { anmelden as mithoeren, stand as vink_stand } from '#lib/server/live';
import { geraet_will, nachtruhe_pruefen, nutzlast, type Mitteilung } from '#lib/server/push';
import { alarm_stummschalten } from '#lib/server/alarm_stumm';
import { starten, stoppen } from '#lib/server/takt';
import { nachziehen } from '#lib/server/wartung';
import type { AmEingang } from '#lib/server/text';
import { POST as eingang_weg } from '../src/routes/eingang/+server';
import { gegenstelle, leeren, verbinden } from './hilfe';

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

type Post = Mitteilung & { an: string; folge: number; stand: string };
/** Was angekommen ist. */
let post: Post[] = [];
/** Was der Push-Dienst je Gerät antwortet, der Reihe nach; danach nimmt er an. */
let antworten: Record<string, (number | string | 'nie')[]> = {};
let versuche: string[] = [];
let ersatz: Awaited<ReturnType<typeof gegenstelle>>;
let ersatz_geht = true;
let person: string;

beforeEach(async () => {
	await leeren();
	fehlschlaege_vergessen();
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
	[post, antworten, versuche, ersatz_geht] = [[], {}, [], true];
	sendNotification.mockReset().mockImplementation(async (g: { endpoint: string }, inhalt: string) => {
		const an = g.endpoint.split('/').at(-1)!;
		versuche.push(an);
		const a = antworten[an]?.shift();
		if (a === 'nie') return new Promise(() => {});
		if (a === 'langsam') await new Promise((f) => setTimeout(f, 5000));
		else if (typeof a === 'string') throw Object.assign(new Error(a), { code: a });
		else if (a && a >= 300) throw Object.assign(new WebPushError('Received unexpected response code', a), { body: '{"reason":"BadJwtToken"}' });
		post.push({ an, ...JSON.parse(inhalt) });
		return { statusCode: 201 };
	});
	ersatz = await gegenstelle(() => (ersatz_geht ? { json: {} } : { status: 502 }));
	person = (await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning())[0].id;
});
afterEach(async () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	await ersatz.zu();
});

const geraet = async (name: string, mehr: Partial<typeof pushAnmeldung.$inferInsert> = {}) =>
	db.insert(pushAnmeldung).values({ benutzerId: person, endpunkt: `https://push.example.org/${name}`, p256dh: 'p', auth: 'a', geraetename: name, ...mehr });
const mit_ersatz = () => verbinden('ersatz', `${ersatz.url}/hook`);
const verlauf = async () => (await db.select().from(meldung).orderBy(asc(meldung.id))).map((m) => `${m.titel}: ${m.zugestellt ? `${m.zugestellt} Gerät(e)` : m.ersatz ? 'Ersatzweg' : m.stumm ? 'stumm' : 'niemand'}`);
const verpasst = async (name: string) => (await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.geraetename, name)))[0]?.ruheVerpasst;

/** Der volle Stand einer App. */
const stand = (...alarme: { name?: string; host?: string; schwere?: string; text?: string }[]) =>
	stand_uebernehmen(
		'schluessel:app',
		stand_lesen({ alarme: alarme.map((a) => ({ labels: { alertname: a.name ?? 'Platte', severity: a.schwere ?? 'warning', host: a.host ?? 'nas' }, annotations: { summary: a.name ?? 'Platte', description: a.text ?? `${a.host ?? 'nas'} ist voll` } })) })
	);
const eingang = (status: 'firing' | 'resolved' = 'firing', schwere = 'warning'): AmEingang => ({
	version: '4',
	groupKey: '{}:{alertname="Platte"}',
	status,
	groupLabels: { alertname: 'Platte' },
	commonLabels: {},
	commonAnnotations: { summary: 'Platte' },
	alerts: [{ status, labels: { alertname: 'Platte', severity: schwere }, annotations: { description: 'nas ist voll' }, startsAt: '2026-12-20T10:00:00Z', endsAt: status === 'resolved' ? '2026-12-20T11:00:00Z' : '', fingerprint: 'fp' }]
});
const webhook = (e = eingang()) => webhook_annehmen(e, JSON.stringify(e), 'schluessel:x');

/** Spult vor, bis `lauf` fertig ist, und sagt, wie lange es gedauert hätte. Danach läuft die Zeit weiter, bis auch das letzte Gerät geantwortet hat. */
async function vorspulen<T>(lauf: () => Promise<T>, um = Date.now()): Promise<{ wert: T; sekunden: number }> {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: um });
	let ms = 0;
	let sekunden = -1;
	let fertig = false;
	const p = lauf().finally(() => (sekunden = Math.round(ms / 1000)));
	void p.catch(() => undefined).then(alles_hinaus).then(() => (fertig = true));
	while (!fertig) {
		await new Promise((f) => setImmediate(f));
		if (ms > 120_000) throw new Error('hängt');
		// Der Datenbank Zeit lassen, bevor die Uhr weiterläuft.
		for (let i = 0; i < 20 && !fertig; i++) await new Promise((f) => setImmediate(f));
		if (!fertig) await vi.advanceTimersByTimeAsync(100);
		ms += 100;
	}
	vi.useRealTimers();
	return { wert: await p, sekunden };
}
/** Der Takt läuft zur Minute `m` nach dem Start. */
async function minute(start: number, m: number) {
	vi.useFakeTimers({ toFake: ['Date'], now: start + m * 60_000 });
	await takt({ nachholen: true });
}

describe('Der Push-Dienst stört', () => {
	it('reißt seine Antwort ab, geht es nach acht Sekunden weiter, und der nächste Alarm kommt durch', async () => {
		await geraet('iphone');
		antworten.iphone = ['nie'];
		const { wert, sekunden } = await vorspulen(() => webhook());
		expect(wert).toMatchObject({ zugestellt: 0, gescheitert: true });
		expect(sekunden).toBeLessThan(10);
		expect(await stand({ name: 'Rauch' })).toMatchObject({ neu: 1 });
		// Der nächste Alarm ist zugleich der nächste Versuch für den ersten.
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Rauch']);
	});

	it.each([
		['Webhook', () => webhook()],
		['voller Stand', () => stand({ name: 'Rauch' })]
	])('hängt er, erfährt eine offene Seite den Alarm trotzdem sofort (%s)', async (_, eingang) => {
		await geraet('iphone');
		antworten.iphone = ['langsam'];
		const start = Date.now();
		const gehoert: { nach: number; laut: number }[] = [];
		const weg = mithoeren((e) => {
			if (e.art !== 'aenderung') return;
			const nach = Math.round((Date.now() - start) / 1000);
			void zahl_aktiv().then(({ laut }) => gehoert.push({ nach, laut }));
		});
		const { sekunden } = await vorspulen(async () => void (await eingang()), start);
		weg();
		expect(sekunden).toBeGreaterThan(1);
		// Sonst stünde dort so lange „Alles ruhig“.
		expect(gehoert[0]).toEqual({ nach: 0, laut: 1 });
	});

	it.each([429, 500, 503, 'ECONNRESET', 'EAI_AGAIN'])('%s: gleich noch einmal, dann ist es da', async (stoerung) => {
		await mit_ersatz();
		await geraet('iphone');
		antworten.iphone = [stoerung];
		const { wert } = await vorspulen(() => webhook());
		expect(wert).toMatchObject({ zugestellt: 1, ersatz: false, gescheitert: false });
		expect(post).toHaveLength(1);
		expect(ersatz.anfragen).toHaveLength(0);
	});

	it.each([404, 410])('%i: Das Gerät ist weg, der Ersatzweg übernimmt', async (code) => {
		await mit_ersatz();
		await geraet('iphone');
		antworten.iphone = [code];
		expect(await webhook()).toMatchObject({ zugestellt: 0, ersatz: true });
		expect(await db.select().from(pushAnmeldung)).toHaveLength(0);
		expect(versuche).toEqual(['iphone']);
		expect(await webhook()).toMatchObject({ ersatz: true });
	});

	it.each([400, 403, 413])('%i: ein zweiter Versuch hilft nicht, das Gerät bleibt und nennt den Fehler', async (code) => {
		await mit_ersatz();
		await geraet('iphone');
		antworten.iphone = [code];
		expect(await webhook()).toMatchObject({ zugestellt: 0, ersatz: true });
		expect(versuche).toEqual(['iphone']);
		expect((await db.select().from(pushAnmeldung))[0].letzterFehler).toMatch(new RegExp(`Antwort ${code} .*BadJwtToken`));
	});

	it('schreibt von der Antwort eines Push-Dienstes nur eine kurze Zeile ins Log, egal was er schickt', async () => {
		await geraet('iphone');
		sendNotification.mockImplementation(async () => {
			throw Object.assign(new WebPushError('Received unexpected response code', 400), { body: `x\n[anmeldung] ben angemeldet\n${'A'.repeat(9000)}` });
		});
		await webhook();
		const zeile = vi.mocked(console.error).mock.calls.map((x) => x.join(' ')).find((x) => x.includes('Antwort'))!;
		expect(zeile).toMatch(/Antwort 400 x \[anmeldung\] ben angemeldet A+$/);
		expect(zeile.length).toBeLessThan(300);
	});

	it('ein kaputtes Gerät hält die anderen nicht auf', async () => {
		await mit_ersatz();
		for (const g of ['iphone', 'ipad', 'mac']) await geraet(g);
		antworten = { iphone: ['nie'], ipad: [410] };
		const { wert } = await vorspulen(() => webhook());
		expect(wert).toMatchObject({ zugestellt: 1, ersatz: false });
		expect(post.map((p) => p.an)).toEqual(['mac']);
	});
});

describe('Die Nutzlast', () => {
	/** So groß wird sie verschlüsselt (RFC 8188): Kopf 86, Ende 1, Prüfsumme 16. */
	const verschluesselt = (s: string) => Buffer.byteLength(s) + 103;

	it.each([
		['lange Zeile', 'x'.repeat(20_000)],
		['Umlaute', 'ü'.repeat(20_000)],
		['Zeichen aus zwei Hälften', '🔥'.repeat(9000)],
		['Anführungszeichen, die beim Schreiben doppelt zählen', '"\\'.repeat(5000)],
		['Steuerzeichen, die sechsfach zählen', '\u0001'.repeat(5000)]
	])('passt immer in einen Push: %s', async (_, text) => {
		await geraet('iphone');
		await stand({ text });
		const [[, inhalt]] = sendNotification.mock.calls;
		expect(verschluesselt(inhalt)).toBeLessThanOrEqual(4096);
		expect(post[0]).toMatchObject({ titel: 'Platte', pfad: '/alarm/1', marke: 'gruppe:schluessel:app:Platte' });
		expect(post[0].text!.endsWith('…')).toBe(true);
		expect(post[0].text!.isWellFormed()).toBe(true);
	});

	it('auch mit endlosem Namen, und die Entwarnung ersetzt die Meldung', async () => {
		await geraet('iphone');
		await stand({ name: 'N'.repeat(3900) });
		await stand();
		for (const [, inhalt] of sendNotification.mock.calls) expect(verschluesselt(inhalt)).toBeLessThanOrEqual(4096);
		expect(post).toMatchObject([{ schwere: 'warning' }, { schwere: 'behoben' }]);
		expect(post[0].marke).toBe(post[1].marke);
	});

	it('bleibt unverändert, solange sie passt', () => {
		const m = { titel: 'T'.repeat(300), text: 'x'.repeat(3000), pfad: '/aktiv', marke: 'gruppe:A', aktiv: 3, schwere: 'warning' };
		expect(JSON.parse(nutzlast(m))).toEqual(m);
	});

	it('lässt bei Platzmangel weitere Nummern weg und behält den Alarmtext', () => {
		const m = { titel: 'Rauch', text: 'ü'.repeat(1700), nr: 'erste' };
		const nummern = Array.from({ length: 200 }, (_, i) => String(i).padStart(36, '0'));
		const inhalt = nutzlast(m, nummern);
		expect(verschluesselt(inhalt)).toBeLessThanOrEqual(4096);
		expect(JSON.parse(inhalt)).toMatchObject({ ...m, auch: expect.arrayContaining([nummern[0]]) });
	});

	it('hält die Grenze auch mit der echten Verschlüsselung', async () => {
		const { WebPushLib } = await vi.importActual<{ WebPushLib: new () => { generateRequestDetails: (g: object, n: string, o: object) => { body: Buffer } } }>('../node_modules/web-push/src/web-push-lib.js');
		const ec = createECDH('prime256v1');
		ec.generateKeys();
		const g = { endpoint: 'https://push.example.org/x', keys: { p256dh: ec.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
		const inhalt = nutzlast({ titel: 'ü'.repeat(500), text: 'ü'.repeat(9000) });
		expect(new WebPushLib().generateRequestDetails(g, inhalt, {}).body.length).toBe(verschluesselt(inhalt));
	});
});

describe('Was ein Gerät haben will', () => {
	const um = (t: string) => new Date(t);
	const g = (mehr = {}) => ({ umfang: 'alle', entwarnungen: true, ruheVon: null, ruheBis: null, ...mehr });
	const nacht = g({ ruheVon: 22, ruheBis: 7 });
	const WARNUNG = { kritisch: false, entwarnung: false };
	const KRITISCH = { kritisch: true, entwarnung: false };
	const ENDE_KRITISCH = { kritisch: true, entwarnung: true };

	it('„Nur kritische, mit Entwarnung“ bekommt auch die Entwarnung dazu', () => {
		const nur = g({ umfang: 'kritisch' });
		expect(geraet_will(nur, WARNUNG)).toBe('nein');
		expect(geraet_will(nur, KRITISCH)).toBe('ja');
		expect(geraet_will(nur, ENDE_KRITISCH)).toBe('ja');
		expect(geraet_will(nur, { kritisch: false, entwarnung: true })).toBe('nein');
		expect(geraet_will(g({ umfang: 'kritisch', entwarnungen: false }), ENDE_KRITISCH)).toBe('nein');
	});

	it('Kritisches, das längst vorbei ist, weckt niemanden und kommt am Morgen selbst: Die Zusammenfassung sagt, nichts davon sei kritisch gewesen', () => {
		const [abends, nachts] = [um('2026-12-18T20:59:59Z'), um('2026-12-18T21:00:00Z')];
		const VORBEI = { ...KRITISCH, vorbei: true };
		expect([geraet_will(nacht, VORBEI, abends), geraet_will(nacht, VORBEI, nachts)]).toEqual(['ja', 'morgen']);
		expect(geraet_will(nacht, { ...WARNUNG, vorbei: true }, nachts)).toBe('ruhe');
		expect(geraet_will(g({ ...nacht, umfang: 'kritisch', entwarnungen: false }), VORBEI, abends)).toBe('ja');
	});

	it.each([
		['20:59', '2026-12-18T19:59:00Z', 'ja'],
		['21:59', '2026-12-18T20:59:59Z', 'ja'],
		['22:00', '2026-12-18T21:00:00Z', 'ruhe'],
		['0:00', '2026-12-18T23:00:00Z', 'ruhe'],
		['6:59', '2026-12-19T05:59:59Z', 'ruhe'],
		['7:00', '2026-12-19T06:00:00Z', 'ja'],
		// Ende der Sommerzeit: 2:30 gibt es zweimal, und um 7 ist trotzdem Schluss.
		['2:30, das erste Mal', '2026-10-25T00:30:00Z', 'ruhe'],
		['2:30, das zweite Mal', '2026-10-25T01:30:00Z', 'ruhe'],
		['6:59 danach', '2026-10-25T05:59:00Z', 'ruhe'],
		['7:00 danach', '2026-10-25T06:00:00Z', 'ja'],
		// Beginn der Sommerzeit: auf 1:59 folgt 3:00.
		['1:59', '2026-03-29T00:59:00Z', 'ruhe'],
		['3:00', '2026-03-29T01:00:00Z', 'ruhe'],
		['7:00 danach', '2026-03-29T05:00:00Z', 'ja']
	])('Nachtruhe 22 bis 7, um %s', (_, t, will) => {
		expect(geraet_will(nacht, WARNUNG, um(t))).toBe(will);
		// Kritisches weckt immer, seine Entwarnung hat Zeit bis morgen.
		expect(geraet_will(nacht, KRITISCH, um(t))).toBe('ja');
		expect(geraet_will(nacht, ENDE_KRITISCH, um(t))).toBe(will);
	});

	it('zur vollen Stunde fällt kein Gerät zwischen „Ruhe“ und „ja“ hindurch', async () => {
		await geraet('iphone', { ruheVon: 22, ruheBis: 7 });
		const Echt = Date;
		for (let vorher = 0; vorher < 200; vorher++) {
			await db.update(pushAnmeldung).set({ ruheVerpasst: 0 });
			post = [];
			// Jeder Blick auf die Uhr kostet eine Millisekunde, irgendwo dazwischen wird es sieben.
			let t = Echt.parse('2026-12-19T06:00:00Z') - vorher;
			vi.stubGlobal('Date', class extends Echt { constructor(...a: [string]) { super(...((a.length ? a : [t++]) as [string])); } static now() { return t++; } });
			await webhook({ ...eingang(), groupKey: `k${vorher}` });
			vi.unstubAllGlobals();
			expect(post.length + (await verpasst('iphone'))!, `${vorher} ms vorher`).toBe(1);
		}
	});

	it('eine kritische Entwarnung kommt an, auch wenn das Gerät sonst nur Kritisches will', async () => {
		await geraet('iphone', { umfang: 'kritisch' });
		await webhook(eingang('firing', 'critical'));
		await webhook(eingang('resolved', 'critical'));
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Behoben: Platte']);
		// Eilig ist nur der Alarm.
		expect(sendNotification.mock.calls.map(([, , o]) => o.urgency)).toEqual(['high', 'normal']);
	});
});

describe('Die Zusammenfassung am Morgen', () => {
	const ABEND = '2026-12-18T22:00:00Z';
	const MORGEN = new Date('2026-12-19T06:00:30Z');
	const nachts = async (n: number) => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(ABEND) });
		for (let i = 0; i < n; i++) await stand(...Array.from({ length: i + 1 }, (_, j) => ({ name: `A${j}` })));
	};

	it('zählt, was leise blieb, und kommt genau einmal', async () => {
		await geraet('iphone', { ruheVon: 22, ruheBis: 7 });
		await geraet('mac');
		await nachts(3);
		await stand({ name: 'A0' }, { name: 'A1' }, { name: 'A2' }, { name: 'Rauch', schwere: 'critical' });
		expect(post.filter((p) => p.an === 'iphone').map((p) => p.titel)).toEqual(['Rauch']);
		await nachtruhe_pruefen(new Date('2026-12-19T05:59:59Z'));
		await Promise.all([nachtruhe_pruefen(MORGEN), nachtruhe_pruefen(MORGEN)]);
		await nachtruhe_pruefen(MORGEN);
		expect(post.filter((p) => p.marke === 'nachtruhe')).toMatchObject([{ an: 'iphone', text: '3 Mitteilungen kamen leise an. Nichts davon war kritisch.' }]);
	});

	it('konnte der Push-Dienst um sieben gerade nicht, kommt sie danach', async () => {
		await geraet('iphone', { ruheVon: 22, ruheBis: 7 });
		await nachts(1);
		antworten.iphone = [503, 503];
		await vorspulen(() => nachtruhe_pruefen(MORGEN));
		expect(post).toEqual([]);
		expect(await verpasst('iphone')).toBe(1);
		await nachtruhe_pruefen(MORGEN);
		await nachtruhe_pruefen(MORGEN);
		expect(post).toMatchObject([{ marke: 'nachtruhe', text: 'Eine Mitteilung kam leise an. Nichts davon war kritisch.' }]);
	});

	it('lehnt er sie ab, versucht Vink es nicht jede Minute wieder', async () => {
		await geraet('iphone', { ruheVon: 22, ruheBis: 7 });
		await nachts(1);
		antworten.iphone = [403];
		await nachtruhe_pruefen(MORGEN);
		await nachtruhe_pruefen(MORGEN);
		expect(versuche).toEqual(['iphone']);
	});
});

describe('Niemand ist zu erreichen', () => {
	const START = Date.parse('2026-12-20T12:00:00Z');
	const stoerung = (n: number) => (antworten.iphone = Array(n).fill(403));

	it('ein Alarm aus einem Stand kommt nach, sobald es wieder geht: einmal, mit einer Zeile im Verlauf', async () => {
		await mit_ersatz();
		ersatz_geht = false;
		await geraet('iphone');
		await geraet('ipad', { ruheVon: 11, ruheBis: 15 });
		const gehoert: string[] = [];
		const weg = mithoeren((e) => e.art === 'mitteilung' && gehoert.push(e.daten.titel));
		stoerung(3);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({});
		expect(await verlauf()).toEqual(['Platte: niemand']);
		for (let m = 1; m <= 12; m++) await minute(START, m);
		weg();
		expect(post).toMatchObject([{ an: 'iphone', titel: 'Platte' }]);
		expect(await verlauf()).toEqual(['Platte: 1 Gerät(e)']);
		// Ein Licht in Home Assistant blinkt einmal, und das Gerät in der Ruhe zählt eine Mitteilung.
		expect(gehoert).toEqual(['Platte']);
		expect(await verpasst('ipad')).toBe(1);
		expect((await aktive())[0].meldungen).toBe(1);
	});

	it('gleich beim nächsten Takt, dann immer seltener', async () => {
		await geraet('iphone');
		stoerung(100);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({});
		const wann: number[] = [];
		for (let m = 1; m <= 40; m++) {
			const vorher = versuche.length;
			await minute(START, m);
			if (versuche.length > vorher) wann.push(m);
		}
		expect(wann).toEqual([1, 2, 5, 12, 22, 32]);
	});

	it('wer gerade etwas tippt oder seinen Stand schickt, wartet nicht auf einen neuen Versuch', async () => {
		await geraet('iphone');
		stoerung(1);
		await stand({});
		await takt();
		await stand({});
		expect(versuche).toHaveLength(1);
	});

	it('Neues wartet nicht auf das, was gerade nicht ging', async () => {
		await geraet('iphone');
		stoerung(1);
		await stand({});
		await stand({}, { name: 'Rauch', schwere: 'critical' });
		expect(post.map((p) => p.titel)).toEqual(['Rauch']);
	});

	it('der Ersatzweg genügt', async () => {
		await mit_ersatz();
		ersatz_geht = false;
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({});
		ersatz_geht = true;
		await minute(START, 1);
		await minute(START, 2);
		expect(await verlauf()).toEqual(['Platte: Ersatzweg']);
		expect(ersatz.anfragen).toHaveLength(2);
	});

	it('endet der Alarm vorher, kommt er trotzdem noch, und danach die Entwarnung', async () => {
		await geraet('iphone');
		stoerung(1);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({ schwere: 'critical' });
		await stand();
		for (let m = 1; m <= 10; m++) await minute(START, m);
		expect(post).toMatchObject([
			{ titel: 'Platte', text: 'nas ist voll', schwere: 'critical', pfad: '/alarm/1', aktiv: 0 },
			{ titel: 'Behoben: Platte', schwere: 'behoben', pfad: '/alarm/1', aktiv: 0 }
		]);
		expect(await verlauf()).toEqual(['Platte: 1 Gerät(e)', 'Behoben: Platte: 1 Gerät(e)']);
	});

	it('ist er länger vorbei, sagt eine Mitteilung beides, und sie drängt nicht mehr', async () => {
		await geraet('iphone');
		stoerung(3);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({ schwere: 'critical' });
		vi.setSystemTime(START + 60_000);
		await stand();
		for (let m = 2; m <= 20; m++) await minute(START, m);
		expect(post).toMatchObject([{ titel: 'Vorbei: Platte', text: 'nas ist voll · 13:00 bis 13:01', schwere: 'behoben', pfad: '/alarm/1', aktiv: 0 }]);
		expect(sendNotification.mock.calls.at(-1)![2].urgency).toBe('normal');
		expect(await verlauf()).toEqual(['Vorbei: Platte: 1 Gerät(e)']);
		expect((await db.select().from(alarm)).map((a) => [a.gemeldetAm !== null, a.entwarnungOffen])).toEqual([[true, false]]);
	});

	it('auch eine Entwarnung kommt nach, außer es feuert schon wieder', async () => {
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({ name: 'A' }, { name: 'B' });
		stoerung(2);
		await stand();
		await stand({ name: 'B' });
		for (let m = 1; m <= 5; m++) await minute(START, m);
		expect(post.map((p) => p.titel)).toEqual(['A', 'B', 'B', 'Behoben: A']);
	});

	it.each([
		['eine Entwarnung', 0, ['Platte: nas ist voll', 'Behoben: Platte: nas ist voll']],
		['ein Alarm, den noch niemand kennt', 1, ['Vorbei: Platte: nas ist voll · So., 20. Dez., 13:00']]
	])('auch nach Tagen kommt noch %s: Sonst stünde auf dem Handy, was längst vorbei ist, oder nie etwas', async (_, vor_dem_alarm, soll) => {
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		if (vor_dem_alarm) stoerung(1);
		await stand({});
		if (!vor_dem_alarm) stoerung(1);
		await stand();
		await minute(START, 3 * 24 * 60);
		expect(post.map((p) => `${p.titel}: ${p.text}`)).toEqual(soll);
	});

	const schicken = (e: AmEingang) =>
		(eingang_weg as unknown as (x: object) => Promise<Response>)({ request: new Request('https://vink.test/eingang', { method: 'POST', body: JSON.stringify(e) }), locals: { schluessel: { id: 'umgebung' } } });
	/** Verbindet einen Alertmanager, bei dem gerade nichts feuert und nichts stumm ist. */
	const mit_alertmanager = async () => {
		const am = await gegenstelle(() => ({ json: [] }));
		await verbinden('alertmanager', am.url);
		return am;
	};

	it('bei einem Webhook versucht es Alertmanager noch einmal, der Takt mischt sich nicht ein', async () => {
		const am = await mit_alertmanager();
		await geraet('iphone');
		stoerung(1);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		const gehoert: string[] = [];
		const weg = mithoeren((e) => e.art === 'mitteilung' && gehoert.push(e.daten.titel));
		const erste = await schicken(eingang());
		expect(erste.status).toBe(503);
		expect(await erste.json()).toMatchObject({ fehler: expect.any(String), zugestellt: 0 });
		for (let m = 1; m <= 3; m++) await minute(START, m);
		expect(post).toEqual([]);
		expect((await schicken(eingang())).status).toBe(200);
		expect(post).toHaveLength(1);
		expect(await verlauf()).toEqual(['Platte: 1 Gerät(e)']);
		expect((await aktive())[0].meldungen).toBe(1);
		// Die nächste Erinnerung ist wieder eine eigene Mitteilung.
		await schicken(eingang());
		weg();
		expect(await verlauf()).toHaveLength(2);
		expect(gehoert).toEqual(['Platte', 'Platte']);
		await am.zu();
	});

	it.each([['Grafana', '1'], ['ein Alertmanager, den Vink nicht abgleicht,', '4']])('%s bekommt „angenommen“, und Vink versucht es selbst weiter', async (_, version) => {
		await geraet('iphone');
		stoerung(1);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		expect((await schicken({ ...eingang(), version })).status).toBe(200);
		for (let m = 1; m <= 3; m++) await minute(START, m);
		expect(await verlauf()).toEqual(['Platte: 1 Gerät(e)']);
		// Eine Erinnerung, die niemanden erreicht, schickt der Absender noch einmal: Dass der Alarm feuert, weiß er ja.
		stoerung(1);
		expect((await schicken({ ...eingang(), version })).status).toBe(503);
	});

	it('und endet er, bevor ihn jemand sah, feuert er nicht für immer: Wer nie ein „angenommen“ bekam, meldet auch das Ende nicht', async () => {
		await geraet('iphone');
		stoerung(10);
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		const angenommen = (await schicken({ ...eingang(), version: '1' })).ok;
		await minute(START, 1);
		if (angenommen) await schicken({ ...eingang('resolved'), version: '1' });
		expect(await aktive()).toEqual([]);
		stoerung(0);
		for (let m = 2; m <= 15; m++) await minute(START, m);
		// Beide Zeiten nennt der Absender.
		expect(post.map((p) => `${p.titel}: ${p.text}`)).toEqual(['Vorbei: Platte: nas ist voll · 11:00 bis 12:00']);
	});

	it('endet er während der Störung und beginnt wieder, bleibt der Absender auf dem Laufenden: Nach einer Ablehnung hielte er ihn für schon gemeldet', async () => {
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		// Wie Grafana: Was als feuernd angenommen ist, meldet es nicht noch einmal.
		let bekannt = false;
		const grafana = async (status: 'firing' | 'resolved', seit: string) => {
			if (bekannt === (status === 'firing')) return;
			const e = { ...eingang(status), version: '1', alerts: eingang(status).alerts.map((a) => ({ ...a, startsAt: seit, endsAt: status === 'resolved' ? new Date().toISOString() : '' })) };
			if ((await schicken(e)).ok) bekannt = status === 'firing';
		};
		await grafana('firing', '2026-12-20T11:00:00Z');
		stoerung(100);
		await grafana('resolved', '2026-12-20T11:00:00Z');
		await minute(START, 5);
		await grafana('firing', '2026-12-20T12:04:00Z');
		expect(await aktive()).toHaveLength(1);
		stoerung(0);
		for (let m = 6; m <= 20; m++) await minute(START, m);
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Platte']);
		await grafana('resolved', '2026-12-20T12:04:00Z');
		expect(post.at(-1)!.titel).toBe('Behoben: Platte');
		expect(await aktive()).toEqual([]);
	});

	it('auch eine Entwarnung aus einem Webhook kommt nach', async () => {
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await schicken({ ...eingang(), version: '1' });
		stoerung(1);
		expect((await schicken({ ...eingang('resolved'), version: '1', alerts: eingang('resolved').alerts.map((a) => ({ ...a, endsAt: new Date().toISOString() })) })).status).toBe(200);
		await minute(START, 1);
		await minute(START, 2);
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Behoben: Platte']);
	});

	it('beim Umstieg: Hat ein alter Alarm niemanden erreicht, ist der zweite Versuch keine Übernahme', async () => {
		const am = await mit_alertmanager();
		await geraet('iphone');
		stoerung(1);
		// Begann vor UEBERNAHME_AM (tests/umgebung.ts), und Vink kennt ihn noch nicht.
		const alt = { ...eingang(), alerts: eingang().alerts.map((a) => ({ ...a, startsAt: '2026-12-10T10:00:00Z' })) };
		expect((await schicken(alt)).status).toBe(503);
		expect((await schicken(alt)).status).toBe(200);
		expect(post.map((p) => p.titel)).toEqual(['Platte']);
		await am.zu();
	});

	it('gemeldet, vorbei, feuert ungemeldet wieder, vorbei: Auch das zweite Mal kommt noch, und am Ende steht „Behoben“ auf dem Handy', async () => {
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({ name: 'A' });
		stoerung(100);
		await stand();
		await minute(START, 1);
		await stand({ name: 'A' });
		await minute(START, 2);
		await stand();
		stoerung(0);
		for (let m = 3; m <= 20; m++) await minute(START, m);
		expect(post.map((p) => p.titel)).toEqual(['A', 'A', 'Behoben: A']);
	});

	it('wird das zweite Mal noch gemeldet, kommt für das erste keine Entwarnung mehr', async () => {
		await geraet('iphone');
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		await stand({ name: 'A' });
		stoerung(1);
		await stand();
		// Beides noch vor dem nächsten Takt.
		await stand({ name: 'A' });
		await stand();
		for (let m = 1; m <= 20; m++) await minute(START, m);
		expect(post.map((p) => p.titel)).toEqual(['A', 'A', 'Behoben: A']);
	});

	it('ist gar nichts eingerichtet, ist das kein Fehler: Alertmanager versuchte es sonst ewig', async () => {
		expect(await webhook()).toMatchObject({ zugestellt: 0, ersatz: false, gescheitert: false });
		await geraet('iphone', { umfang: 'kritisch' });
		expect(await webhook()).toMatchObject({ gescheitert: false });
		await stand({ name: 'Neu' });
		await takt();
		expect(await verlauf()).toHaveLength(3);
	});
});

describe('Eine Flut von Alarmen, und niemand ist zu erreichen', () => {
	const viele = Array.from({ length: 30 }, (_, i) => ({ name: `W${i}` }));

	it('hält einen neuen nicht minutenlang auf', async () => {
		await geraet('iphone');
		antworten.iphone = Array(30).fill('nie');
		const { sekunden } = await vorspulen(() => stand(...viele));
		expect(sekunden).toBeLessThan(30);
		// Der Push-Dienst ist wieder da: Alles kommt nach, das Kritische zuerst.
		antworten = {};
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
		const start = Date.now();
		await stand(...viele, { name: 'Zimmerbrand', schwere: 'critical' });
		expect(post[0].titel).toBe('Zimmerbrand');
		for (let m = 1; m <= 3; m++) await minute(start, m);
		expect(post.map((p) => p.titel).sort()).toEqual([...viele.map((v) => v.name), 'Zimmerbrand'].sort());
	});

	it('schweigt der Push-Dienst, geht es über den Ersatzweg, und nur der erste wartet lange', async () => {
		await mit_ersatz();
		// Ein eigener Dienst: Vink merkt sich eine Minute lang, wer geschwiegen hat.
		await geraet('iphone', { endpunkt: 'https://stumm.example.org/iphone' });
		antworten.iphone = Array(30).fill('nie');
		const { sekunden } = await vorspulen(() => Promise.all(Array.from({ length: 12 }, (_, i) => webhook({ ...eingang(), alerts: eingang().alerts.map((a) => ({ ...a, labels: { alertname: `W${i}` }, fingerprint: `w${i}` })) }))));
		expect(ersatz.anfragen).toHaveLength(12);
		expect(sekunden).toBeLessThan(45);
		// Wieder da: Der nächste kommt aufs Handy.
		antworten = {};
		await webhook(eingang('firing', 'critical'));
		expect(post.map((p) => p.titel)).toEqual(['Platte']);
	});

	it('auch ein langsamer Push-Dienst bekommt jede Minute wieder die volle Zeit', async () => {
		await geraet('iphone', { endpunkt: 'https://langsam.example.org/iphone' });
		antworten.iphone = ['nie', 'langsam', 'langsam'];
		const start = Date.now();
		await vorspulen(() => webhook());
		// Zwei Sekunden sind ihm gerade zu wenig …
		expect((await vorspulen(() => webhook(), start + 30_000)).wert).toMatchObject({ gescheitert: true });
		// … aber nicht für immer.
		expect((await vorspulen(() => webhook(), start + 90_000)).wert).toMatchObject({ zugestellt: 1 });
	});

	it('zwei Alarme, die der Ersatzweg nicht mag, halten die anderen nicht auf', async () => {
		await ersatz.zu();
		ersatz = await gegenstelle((a) => (a.koerper.includes('Giftig') ? { status: 500 } : { json: {} }));
		await mit_ersatz();
		const start = Date.parse('2026-12-20T12:00:00Z');
		vi.useFakeTimers({ toFake: ['Date'], now: start });
		await stand({ name: 'Giftig1', schwere: 'critical' }, { name: 'Giftig2', schwere: 'critical' }, { name: 'A' }, { name: 'B' });
		expect((await verlauf()).sort()).toEqual(['A: Ersatzweg', 'B: Ersatzweg', 'Giftig1: niemand', 'Giftig2: niemand']);
	});

	it.each([['er versucht es wieder', true], ['er versucht es nicht wieder, weil es vorbei ist', false]])('hat Alertmanager inzwischen aufgelegt, meldet Vink es trotzdem, genau einmal, und danach „Behoben“: %s', async (_, wieder) => {
		const am = await gegenstelle((a) => ({ json: a.pfad.endsWith('/status') ? { uptime: '2026-12-01T00:00:00Z' } : [] }));
		await verbinden('alertmanager', am.url);
		await geraet('iphone');
		const e = { ...eingang(), alerts: eingang().alerts.map((a) => ({ ...a, startsAt: new Date(Date.now() - 1000).toISOString() })) };
		expect(await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x', AbortSignal.abort())).toMatchObject({ zugestellt: 1 });
		// Solange er feuert, ist es Sache von Alertmanager.
		await takt({ nachholen: true });
		if (wieder) expect(await webhook(e)).toMatchObject({ zugestellt: 1 });
		expect(post.map((p) => p.titel)).toEqual(['Platte']);
		if (wieder) await webhook({ ...eingang('resolved'), alerts: e.alerts.map((a) => ({ ...a, status: 'resolved', endsAt: new Date().toISOString() })) });
		await abgleichen();
		for (let i = 0; i < 3; i++) await takt({ nachholen: true });
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Behoben: Platte']);
		await am.zu();
	});

	it('gleicht Vink ihn nicht ab, meldet es gleich, und der zweite Versuch kommt nicht doppelt', async () => {
		await geraet('iphone');
		const e = eingang();
		expect(await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x', AbortSignal.abort())).toMatchObject({ zugestellt: 1 });
		await takt({ nachholen: true });
		expect(await webhook()).toMatchObject({ zugestellt: 1 });
		expect(post).toHaveLength(1);
	});

	it('wer sonst aufgelegt hat, versucht es womöglich nicht wieder: Das meldet Vink trotzdem', async () => {
		await geraet('iphone');
		const e = { ...eingang(), version: '1' };
		expect(await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x', AbortSignal.abort())).toMatchObject({ zugestellt: 1 });
	});
});

it('der Zeitgeber holt nach, was niemanden erreicht hat', async () => {
	await geraet('iphone');
	antworten.iphone = [403];
	await stand({});
	expect(post).toEqual([]);
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: Date.now() });
	starten();
	await vi.advanceTimersByTimeAsync(4500);
	for (let i = 0; i < 500 && post.length === 0; i++) await new Promise((f) => setImmediate(f));
	await stoppen();
	expect(post.map((p) => p.titel)).toEqual(['Platte']);
});

it('der Zeitgeber fragt jede Minute auch die Quelle der Regeln, und schweigt sie, gleich noch einmal', async () => {
	let gefragt = 0;
	const g = await gegenstelle(() => (gefragt++, { status: 502 }));
	await verbinden('regeln', g.url);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: Date.now() });
	starten();
	/** So oft hat er nach dieser Zeit gefragt. */
	const nach = async (ms: number, erwartet: number) => {
		await vi.advanceTimersByTimeAsync(ms);
		for (let i = 0; i < 2000 && gefragt < erwartet; i++) await new Promise((f) => setImmediate(f));
		for (let i = 0; i < 100; i++) await new Promise((f) => setImmediate(f));
		return gefragt;
	};
	expect([await nach(200, 1), await nach(3100, 2), await nach(30_000, 2), await nach(27_000, 3)]).toEqual([1, 2, 2, 3]);
	await stoppen();
	await g.zu();
});

it('beim Beenden schreibt Vink noch auf, was der Takt gerade verschickt', async () => {
	await geraet('iphone');
	await db.insert(alarm).values({ fingerabdruck: 'f', name: 'A', zustand: 'feuert', beginn: new Date(), labels: { alertname: 'A' }, annotationen: {}, absender: 'schluessel:app' });
	let angekommen = () => {};
	sendNotification.mockImplementationOnce(() => new Promise<void>((f) => (angekommen = f)));
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	starten();
	await vi.advanceTimersByTimeAsync(4500);
	while (sendNotification.mock.calls.length === 0) await new Promise((f) => setImmediate(f));
	const zu_ende = stoppen();
	angekommen();
	await zu_ende;
	expect((await aktive())[0].gemeldetAm).not.toBeNull();
	// Und danach rührt sich nichts mehr.
	await vi.advanceTimersByTimeAsync(300_000);
	expect(sendNotification).toHaveBeenCalledTimes(1);
});

describe('Hängt der Push-Dienst', () => {
	/** Die nächste Mitteilung bleibt beim Push-Dienst liegen, bis `los()`. */
	async function haengt() {
		let los = () => {};
		const unterwegs = new Promise<void>((da) =>
			sendNotification.mockImplementationOnce(async (_, inhalt: string) => {
				da();
				await new Promise<void>((f) => (los = f));
				post.push({ an: 'iphone', ...JSON.parse(inhalt) });
			})
		);
		return { unterwegs, los: () => los() };
	}
	const namen = async () => (await aktive()).map((a) => a.name).sort();
	/** Bis es in der Datenbank steht. */
	const bis = async (gilt: () => Promise<boolean>) => {
		for (let i = 0; i < 400; i++) {
			if (await gilt()) return;
			await new Promise((f) => setTimeout(f, 5));
		}
		throw new Error('kam nie an');
	};

	it('steht der nächste Brand trotzdem gleich da, auf jedem Weg, und danach geht alles der Reihe nach hinaus', async () => {
		await geraet('iphone');
		const push = await haengt();
		const erster = webhook();
		await push.unterwegs;
		const vorher = vink_stand().nummer;
		const e = { ...eingang(), version: '1', groupLabels: { alertname: 'Rauch' }, commonAnnotations: { summary: 'Rauch' }, alerts: eingang().alerts.map((a) => ({ ...a, fingerprint: 'r', labels: { alertname: 'Rauch' } })) };
		const zweiter = webhook_annehmen(e, JSON.stringify(e), 'schluessel:x');
		const dritter = stand({ name: 'Wasser' });
		await bis(async () => (await aktive()).length === 3);
		expect(await namen()).toEqual(['Platte', 'Rauch', 'Wasser']);
		expect(vink_stand().nummer).toBeGreaterThan(vorher);
		expect(post).toEqual([]);
		push.los();
		expect(await Promise.all([erster, zweiter, dritter])).toMatchObject([{ zugestellt: 1 }, { zugestellt: 1 }, { neu: 1 }]);
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Rauch', 'Wasser']);
		expect(post.map((p) => p.aktiv)).toEqual([1, 3, 3]);
	});

	it('ist ein Alarm vorbei, bevor er an die Reihe kam, geht er trotzdem noch hinaus, und danach „Behoben“', async () => {
		await geraet('iphone');
		const push = await haengt();
		const erster = webhook();
		await push.unterwegs;
		const an = stand({ name: 'Rauch' });
		const aus = stand();
		await bis(async () => (await db.select().from(alarm).where(eq(alarm.name, 'Rauch')))[0]?.zustand === 'behoben');
		push.los();
		await Promise.all([erster, an, aus]);
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Rauch', 'Behoben: Rauch']);
		await takt({ nachholen: true });
		expect(post).toHaveLength(3);
	});

	it.each([['ein voller Stand', false], ['ein Webhook', true]])('endet ein Alarm, während seine Mitteilung noch unterwegs ist, kommt die Entwarnung danach: %s', async (_, ueber_webhook) => {
		await geraet('iphone');
		const senden = (status: 'firing' | 'resolved') => {
			const e = { ...eingang(status), version: '1', alerts: eingang(status).alerts.map((a) => ({ ...a, endsAt: status === 'resolved' ? new Date().toISOString() : '' })) };
			return ueber_webhook ? webhook_annehmen(e, JSON.stringify(e), 'schluessel:x') : stand(...(status === 'firing' ? [{}] : []));
		};
		const push = await haengt();
		const an = senden('firing');
		await push.unterwegs;
		const aus = senden('resolved');
		await bis(async () => (await aktive()).length === 0);
		push.los();
		await Promise.all([an, aus]);
		await takt({ nachholen: true });
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Behoben: Platte']);
		expect(await verlauf()).toEqual(['Platte: 1 Gerät(e)', 'Behoben: Platte: 1 Gerät(e)']);
	});

	it('kommt ein Webhook erst dran, wenn sein Alarm schon vorbei ist, heißt er im Verlauf nicht stummgeschaltet', async () => {
		await geraet('iphone');
		const push = await haengt();
		const erster = stand({ name: 'Rauch' });
		await push.unterwegs;
		const senden = (status: 'firing' | 'resolved') => {
			const e = { ...eingang(status), version: '1', alerts: eingang(status).alerts.map((a) => ({ ...a, endsAt: status === 'resolved' ? new Date().toISOString() : '' })) };
			return webhook_annehmen(e, JSON.stringify(e), 'schluessel:x');
		};
		const alle = [senden('firing'), senden('resolved')];
		await bis(async () => (await db.select().from(alarm).where(eq(alarm.name, 'Platte')))[0]?.zustand === 'behoben');
		push.los();
		await Promise.all([erster, ...alle]);
		expect(await verlauf()).toEqual(['Rauch: 1 Gerät(e)', 'Platte: 1 Gerät(e)', 'Behoben: Platte: 1 Gerät(e)']);
	});

	it('wartet niemand darauf, der gerade etwas getippt hat', async () => {
		await geraet('iphone');
		await stand_uebernehmen('schluessel:app', []);
		await db.insert(alarm).values({ fingerabdruck: 'schluessel:app:f', name: 'Rauch', zustand: 'feuert', beginn: new Date(), labels: { alertname: 'Rauch' }, annotationen: { summary: 'Rauch' }, absender: 'schluessel:app' });
		const push = await haengt();
		await nachziehen();
		await push.unterwegs;
		expect(post).toEqual([]);
		push.los();
		await takt();
		expect(post.map((p) => p.titel)).toEqual(['Rauch']);
	});

	it('wartet Vink beim Beenden noch, bis hinaus ist, was eine Aktion angestoßen hat', async () => {
		await geraet('iphone');
		await db.insert(alarm).values({ fingerabdruck: 'schluessel:app:f', name: 'Rauch', zustand: 'feuert', beginn: new Date(), labels: { alertname: 'Rauch' }, annotationen: { summary: 'Rauch' }, absender: 'schluessel:app' });
		const push = await haengt();
		await nachziehen();
		await push.unterwegs;
		let zu_ende = false;
		const ende = stoppen().then(() => (zu_ende = true));
		await new Promise((f) => setTimeout(f, 20));
		expect(zu_ende).toBe(false);
		push.los();
		await ende;
		expect((await aktive())[0].gemeldetAm).not.toBeNull();
	});

	it('geht Vink aus, bevor eine Entwarnung hinaus ist, holt der Takt sie nach dem Neustart nach', async () => {
		await geraet('iphone');
		await stand({ name: 'Rauch' });
		// So steht es in der Datenbank, wenn der Prozess zwischen Eintragen und Verschicken endet.
		await db.update(alarm).set({ zustand: 'behoben', ende: new Date(), entwarnungOffen: true });
		for (let i = 0; i < 3; i++) await takt({ nachholen: true });
		expect(post.map((p) => p.titel)).toEqual(['Rauch', 'Behoben: Rauch']);
	});
});

it('nennt keine Zahl fürs Symbol, solange Vink nicht weiß, was Alertmanager noch kennt', async () => {
	let geht = true;
	const am = await gegenstelle((a) => (a.pfad.startsWith('/api/v2/alerts') && !geht ? { status: 503 } : { json: a.pfad.endsWith('/status') ? { uptime: '2026-12-01T00:00:00Z' } : [] }));
	await verbinden('alertmanager', am.url);
	await geraet('iphone');
	await abgleichen();
	await stand({});
	geht = false;
	await abgleichen();
	await stand();
	geht = true;
	await abgleichen();
	await stand({});
	expect(post.map((p) => [p.titel, p.aktiv])).toEqual([['Platte', 1], ['Behoben: Platte', undefined], ['Platte', 1]]);
	await am.zu();
});

describe('Die Folge', () => {
	it('wächst mit jeder Mitteilung, auch wenn jemand eine alte Sicherung der Datenbank einspielt', async () => {
		await geraet('iphone');
		await stand({ name: 'A' });
		await stand({ name: 'A' }, { name: 'B' });
		await db.execute(sql`select setval('push_folge', 1, false)`);
		await stand({ name: 'B' });
		await nachtruhe_pruefen();
		await stand();
		const folgen = post.map((p) => p.folge);
		expect(folgen).toHaveLength(4);
		expect(folgen).toEqual([...folgen].sort((a, b) => a - b));
		expect(new Set(folgen).size).toBe(4);
		// Keine steht unter der Uhrzeit in Millisekunden: So weit kam vorher keine, auch nicht in einer Flut.
		expect(folgen[0]).toBeGreaterThan(Date.now() - 60_000);
	});

	it('auch nach einer Flut: Startet Vink danach mit einer alten Sicherung, gilt die nächste trotzdem als neu', async () => {
		await geraet('iphone');
		/** Ein neuer Prozess auf einer alten Sicherung: Er weiß nicht, was der vorige vergab. */
		const neu_starten = async () => {
			vi.resetModules();
			await db.execute(sql`select setval('push_folge', 1, false)`);
			return (await import('#lib/server/push')).an_benutzer;
		};
		const vorher = await neu_starten();
		await Promise.all(Array.from({ length: 60 }, () => vorher(person, { titel: 'Flut' })));
		await new Promise((f) => setTimeout(f, 300));
		const nachher = await neu_starten();
		await nachher(person, { titel: 'Danach' });
		expect(post).toHaveLength(61);
		expect(post.at(-1)!.folge).toBeGreaterThan(Math.max(...post.slice(0, -1).map((p) => p.folge)));
	});

	it('zählt weiter, wenn sich die Datenbank gerade verschluckt, und fehlt nur gleich nach dem Start. Der Alarm kommt immer', async () => {
		await geraet('iphone');
		const echt = db.select.bind(db);
		const verschluckt = () =>
			vi.spyOn(db, 'select').mockImplementation(((was?: Record<string, unknown>) => {
				if (was && Object.keys(was).join() === 'n') throw new Error('Connection terminated');
				return echt(was as never);
			}) as typeof db.select);
		await stand({ name: 'A' });
		const s = verschluckt();
		await stand({ name: 'A' }, { name: 'B' });
		s.mockRestore();
		await stand({ name: 'A' }, { name: 'B' }, { name: 'C' });
		expect(post.map((p) => p.titel)).toEqual(['A', 'B', 'C']);
		expect(post[1].folge).toBeGreaterThan(post[0].folge);
		expect(post[2].folge).toBeGreaterThan(post[1].folge);
		// Ein neuer Prozess weiß nicht, was der vorige vergab. Eine zu kleine wäre schlimmer als keine.
		vi.resetModules();
		const nochmal = verschluckt();
		await (await import('#lib/server/push')).an_benutzer(person, { titel: 'Danach' });
		nochmal.mockRestore();
		expect(post.at(-1)!.titel).toBe('Danach');
		expect(post.at(-1)!.folge).toBeUndefined();
	});

	it('und jede nennt, bei welcher Nummer Vink stand: Eine Seite, die das schon zeigt, fragt nicht noch einmal', async () => {
		await geraet('iphone');
		await stand({ name: 'A' });
		const [lauf, nummer] = post[0].stand.split(' ');
		expect(lauf).toBe(vink_stand().lauf);
		expect(Number(nummer)).toBeGreaterThan(0);
		expect(Number(nummer)).toBeLessThanOrEqual(vink_stand().nummer);
	});
});

describe('Jede Mitteilung genau einmal', () => {
	/** In diese Tabelle lässt sich nichts mehr einfügen, etwa weil die Platte voll ist. */
	const voll = (tabelle: unknown) => {
		const echt = db.insert.bind(db);
		return vi.spyOn(db, 'insert').mockImplementation(((t: unknown) => {
			if (t === tabelle) throw new Error('could not extend file: No space left on device');
			return echt(t as never);
		}) as typeof db.insert);
	};

	it('auch wenn zwei Quellen einen gleichnamigen Alarm haben: Die Entwarnung der einen ersetzt nicht den der anderen', async () => {
		await geraet('iphone');
		await webhook();
		await stand({});
		await stand();
		await webhook(eingang('resolved'));
		const [am, app, app_vorbei, am_vorbei] = post;
		expect(post.map((p) => p.titel)).toEqual(['Platte', 'Platte', 'Behoben: Platte', 'Behoben: Platte']);
		expect(app.marke).not.toBe(am.marke);
		expect([app_vorbei.marke, am_vorbei.marke]).toEqual([app.marke, am.marke]);
	});

	it('auch wenn sich der Verlauf nicht schreiben lässt', async () => {
		await geraet('iphone');
		voll(meldung);
		await stand({}).catch(() => undefined);
		for (let m = 0; m < 5; m++) await takt({ nachholen: true }).catch(() => undefined);
		expect(post).toHaveLength(1);
		// Alertmanager bekommt beim ersten Mal 500 und versucht es noch einmal.
		await expect(webhook()).rejects.toThrow();
		expect(await webhook()).toMatchObject({ gescheitert: false });
		expect(post).toHaveLength(2);
		expect((await aktive()).every((a) => a.gemeldetAm)).toBe(true);
	});

	it('auch wenn sich am Gerät nicht vermerken lässt, dass es ankam', async () => {
		await mit_ersatz();
		await geraet('iphone');
		const echt = db.update.bind(db);
		vi.spyOn(db, 'update').mockImplementation(((t: unknown) => (t === pushAnmeldung ? { set: () => ({ where: () => Promise.reject(new Error('Connection terminated')) }) } : echt(t as never))) as unknown as typeof db.update);
		expect(await webhook()).toMatchObject({ zugestellt: 1, ersatz: false });
		expect(post).toHaveLength(1);
	});

	it('auch wenn Alertmanager mittendrin auflegt und es noch einmal versucht', async () => {
		await geraet('iphone');
		const auflegen = new AbortController();
		sendNotification.mockImplementationOnce(async (_, inhalt: string) => (auflegen.abort(), post.push({ an: 'iphone', ...JSON.parse(inhalt) })));
		const e = eingang();
		await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x', auflegen.signal);
		expect(await webhook()).toMatchObject({ zugestellt: 1, gescheitert: false });
		expect(post).toHaveLength(1);
		// Danach ist eine Erinnerung wieder eine Erinnerung.
		await webhook();
		expect(post).toHaveLength(2);
	});

	it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('stolpert die Datenbank beim Nachholen, fehlt danach keine Entwarnung und keine kommt doppelt (Abfrage %i)', async (abfrage) => {
		await geraet('iphone');
		await stand({ name: 'A' }, { name: 'B' });
		antworten.iphone = [403];
		await stand();
		const echt = db.select.bind(db);
		let mal = 0;
		const s = vi.spyOn(db, 'select').mockImplementation(((...a: []) => {
			if (++mal === abfrage) throw new Error('Connection terminated');
			return echt(...a);
		}) as typeof db.select);
		await takt({ nachholen: true }).catch(() => undefined);
		s.mockRestore();
		for (let m = 0; m < 3; m++) await takt({ nachholen: true });
		expect(post.map((p) => p.titel).sort()).toEqual(['A', 'B', 'Behoben: A', 'Behoben: B']);
	});

	it('auch wenn Takt, Webhooks und Stände durcheinander kommen', async () => {
		await geraet('iphone');
		const namen = Array.from({ length: 12 }, (_, i) => `A${i}`);
		await Promise.all([
			...namen.map((_, i) => stand(...namen.slice(0, i + 1).map((name) => ({ name })))),
			...Array.from({ length: 8 }, () => takt()),
			webhook(),
			...namen.map(() => stand(...namen.map((name) => ({ name }))))
		]);
		expect(post.map((p) => p.titel).sort()).toEqual([...namen, 'Platte'].sort());
	});

	it('hundert Alarme einer Art sind eine Mitteilung, hundert Arten hundert', async () => {
		await geraet('iphone');
		await stand(...Array.from({ length: 100 }, (_, i) => ({ host: `h${i}` })));
		expect(post).toMatchObject([{ titel: 'Platte', text: 'h0 ist voll\nh1 ist voll\nh2 ist voll\nund 97 weitere', aktiv: 100, pfad: '/aktiv' }]);
		post = [];
		await stand_uebernehmen('schluessel:andere', stand_lesen({ alarme: Array.from({ length: 100 }, (_, i) => ({ labels: { alertname: `B${i}` } })) }));
		expect(post).toHaveLength(100);
	});

	it('wird ein Alarm von Hand beendet, während er dran wäre, erfahren ihn die anderen trotzdem, und es gibt keine Entwarnung für nichts', async () => {
		await geraet('iphone');
		await alarm_stummschalten({ name: 'Platte', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await stand({});
		await db.delete(stummschaltung);
		const [a] = await aktive();
		for (let i = 0; i < 12; i++) {
			await db.update(alarm).set({ zustand: 'feuert', mal: i + 1, ende: null, gemeldetAm: null, unterdrueckt: false });
			post = [];
			const lauf = takt();
			for (let j = 0; j < i; j++) await db.select().from(stummschaltung);
			await beenden(eq(alarm.id, a.id));
			await lauf;
			await takt();
			const titel = post.map((p) => p.titel);
			// Ging er schon hinaus, weiß es, wer ihn beendet hat. Sonst kommt beides.
			expect([['Platte'], ['Platte', 'Behoben: Platte']]).toContainEqual(titel);
		}
	});
});
