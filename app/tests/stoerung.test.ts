/**
 * Störungen auf dem Weg eines Alarms: Webhook und Abgleich überholen sich, die
 * Quelle ändert den Beginn, Alertmanager antwortet halb oder gar nicht, jemand
 * widerruft einen Schlüssel, während damit noch etwas ankommt. Nie darf danach
 * ein laufender Alarm als behoben gelten, ein behobener weiterfeuern oder
 * etwas für immer stumm bleiben.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { alarm_stummschalten } from '#lib/server/alarm_stumm';
import { abgleich_stand, abgleichen, aktive, beenden, ruhe, zahl_aktiv, zahl_gilt } from '#lib/server/alarme';
import { absender_kennung, schluessel_anlegen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { bereich_sichern, eigene_bereiche } from '#lib/server/bereiche';
import { db } from '#lib/server/db';
import { alarm, benutzer, instanz, meldung, stummschaltung, verbindung, type Alarm } from '#lib/server/db/schema';
import { stand_lesen, stand_uebernehmen, takt, webhook_annehmen } from '#lib/server/eingang';
import { am_alarm_erledigen } from '#lib/server/erledigen';
import { batterie_zusaetze, batterien, batterien_bereithalten } from '#lib/server/pleje';
import { aufheben, nachsehen, passt, stummschalten, stummschaltungen, verlaengern } from '#lib/server/stummschaltungen';
import { stand } from '#lib/server/live';
import { eingang_lesen, type AmEingang } from '#lib/server/text';
import { starten, stoppen } from '#lib/server/takt';
import { trennen, verbindungen_vergessen } from '#lib/server/verbindungen';
import { nachziehen, umfeld_holen, wartung_beginnen, zuruecknehmen } from '#lib/server/wartung';
import { pleje_verbinden } from '#lib/server/verbund';
import { load as rahmen_laden } from '../src/routes/+layout.server';
import { GET as api_alarme } from '../src/routes/api/v1/alarme/+server';
import { actions as aktiv_aktionen, load as aktiv_laden } from '../src/routes/aktiv/+page.server';
import { actions as alarm_aktionen } from '../src/routes/alarm/[id]/+page.server';
import { actions as stumm_aktionen, load as stumm_laden } from '../src/routes/stumm/+page.server';
import { falsches_pleje, MELDER, SCHLUESSEL } from './falsches_pleje';
import { abgleicher_fuer, trifft_text } from '#lib/wartung';
import { gegenstelle, leeren, verbinden } from './hilfe';

type Gegenstelle = Awaited<ReturnType<typeof gegenstelle>>;
let ersatz: Gegenstelle;
let zu: (() => unknown)[] = [];

beforeEach(async () => {
	await leeren();
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
	ersatz = await gegenstelle(() => ({ json: {} }));
	zu = [ersatz.zu];
	await verbinden('ersatz', `${ersatz.url}/hook`);
});
afterEach(async () => {
	vi.restoreAllMocks();
	vi.useRealTimers();
	for (const f of zu) await f();
});

/** Was gemeldet wurde, kurz: Zustand der Gruppe, Name, dann je Alarm Zustand und Host. */
const gemeldet = () =>
	ersatz.anfragen.map((a) => {
		const e = JSON.parse(a.koerper) as AmEingang;
		return `${e.status} ${e.alerts[0].labels.alertname}: ${e.alerts.map((x) => `${x.status[0]}:${x.labels.host ?? '-'}`).join(' ')}`;
	});

type Teil = { host?: string; status?: 'firing' | 'resolved'; seit?: string; bis?: string; labels?: Record<string, unknown>; annotations?: Record<string, unknown> };
const roh = ({ host = 'nas', status = 'firing', seit = '2026-12-20T10:00:00Z', bis = status === 'resolved' ? '2026-12-20T11:00:00Z' : '0001-01-01T00:00:00Z', labels = {}, annotations = {} }: Teil = {}) => ({
	status,
	labels: { alertname: 'PlatteFastVoll', severity: 'warning', host, ...labels },
	annotations: { summary: 'Platte fast voll', description: `${host} ist voll.`, ...annotations },
	startsAt: seit,
	endsAt: bis,
	generatorURL: 'http://quelle:8880/x',
	fingerprint: `fp-${host}`
});

/** Schickt einen Webhook genau so, wie er über die Leitung kommt. */
async function webhook(alerts: object[], { version = '4', absender = 'schluessel:x' } = {}) {
	const text = JSON.stringify({
		version,
		groupKey: '{}:{alertname="PlatteFastVoll"}',
		status: (alerts as ({ status?: string } | null)[]).some((a) => a?.status === 'firing') ? 'firing' : 'resolved',
		groupLabels: { alertname: 'PlatteFastVoll' },
		commonLabels: {},
		commonAnnotations: { summary: 'Platte fast voll' },
		alerts
	});
	return webhook_annehmen(eingang_lesen(JSON.parse(text))!, text, absender);
}
const grafana = (...alerts: object[]) => webhook(alerts, { version: '1', absender: 'schluessel:grafana' });
const alarmmanager = (...alerts: object[]) => webhook(alerts);
const zustaende = async () => (await db.select().from(alarm).orderBy(asc(alarm.id))).map((a) => `${a.labels.host} ${a.zustand}`);

/** Alertmanager, bei dem man bestimmt, was passiert, während seine Antwort unterwegs ist. */
async function alertmanager() {
	const am = {
		alarme: [] as object[],
		stumm: [] as Record<string, unknown>[],
		/** Läuft einmal, wenn die Liste der Alarme feststeht, aber noch nicht angekommen ist. */
		unterwegs: null as (() => Promise<unknown>) | null,
		/** Seit wann er läuft. */
		seit: '2026-12-01T00:00:00.000Z' as string | null,
		/** Statt der Liste: genau das. */
		antwort: null as ((q: IncomingMessage, s: ServerResponse) => void) | null,
		aus: false,
		/** Einmal: führt es aus, und die Verbindung reißt vor der Antwort. `danach_aus`: Danach ist er ganz weg. */
		reisst: null as 'POST' | 'DELETE' | null,
		danach_aus: false,
		/** Beim nächsten Aufheben reißt die Verbindung nicht nur, es geschieht auch nichts. */
		vergisst: false,
		/** Einmal: Die Verbindung reißt, bevor er etwas tut. */
		verpasst: null as 'POST' | 'DELETE' | null,
		/** Einmal: Er lehnt ab. */
		nein: false,
		/** Einmal: Er legt sie an, aber ein Proxy davor hat die Geduld verloren. */
		zu_lange: false,
		/** Einmal: Die Verbindung reißt, und die Schaltung legt er erst mit `ankommen` an. */
		haengt: false,
		ankommen: () => {},
		/** Einmal: Er legt sie an und antwortet mit nichts. */
		ohne_antwort: false,
		/** Läuft, während er die Schaltungen aufzählt. */
		beim_zaehlen: null as (() => Promise<unknown>) | null,
		/** Läuft, wenn seine Aufzählung feststeht, aber noch nicht angekommen ist. */
		nach_dem_zaehlen: null as (() => Promise<unknown>) | null,
		/** Läuft, bevor er eine aufhebt. */
		vor_dem_aufheben: null as (() => Promise<unknown>) | null
	};
	const server = createServer(async (q, s) => {
		if (am.aus) return void q.socket.destroy();
		let koerper = '';
		for await (const t of q) koerper += t;
		if (q.method === am.verpasst) return (am.verpasst = null), void q.socket.destroy();
		const json = (x: unknown) => {
			if (q.method !== am.reisst) return s.writeHead(200, { 'content-type': 'application/json' }), s.end(JSON.stringify(x));
			am.reisst = null;
			am.aus = am.danach_aus;
			q.socket.destroy();
		};
		if (q.url!.startsWith('/api/v2/alerts')) {
			if (am.antwort) return am.antwort(q, s);
			const stand = JSON.stringify(am.alarme);
			const f = am.unterwegs;
			am.unterwegs = null;
			// Über eine echte Leitung vergeht dazwischen immer etwas Zeit.
			if (f) await new Promise((weiter) => setTimeout(weiter, 5));
			await f?.();
			s.writeHead(200, { 'content-type': 'application/json' });
			return void s.end(stand);
		}
		if (q.url === '/api/v2/status' && !am.seit) return void s.writeHead(503).end('{}');
		if (q.url === '/api/v2/status') return json({ uptime: am.seit, versionInfo: { version: '0.32.0' }, cluster: {} });
		if (q.url === '/api/v2/silences' && q.method === 'POST') {
			if (am.nein) return (am.nein = false), void s.writeHead(400, { 'content-type': 'application/json' }).end('"bad silence"');
			const id = randomUUID();
			const anlegen = () => {
				// Wie das Original: Ändern beendet die alte und legt eine neue an.
				const neu = JSON.parse(koerper);
				const alte = am.stumm.find((x) => x.id === neu.id);
				if (alte) alte.endsAt = new Date().toISOString();
				am.stumm.push({ ...neu, id });
			};
			if (am.haengt) return (am.haengt = false), (am.ankommen = anlegen), void q.socket.destroy();
			anlegen();
			if (am.zu_lange) return (am.zu_lange = false), void s.writeHead(408, { 'content-type': 'application/json' }).end('{"message":"request timeout"}');
			if (am.ohne_antwort) return (am.ohne_antwort = false), void s.writeHead(200, { 'content-type': 'application/json' }).end();
			return json({ silenceID: id });
		}
		const f = am.beim_zaehlen;
		am.beim_zaehlen = null;
		await f?.();
		const jetzt = new Date().toISOString();
		const mit = (x: Record<string, unknown>) => ({ ...x, status: { state: (x.endsAt as string) <= jetzt ? 'expired' : 'active' } });
		const eine = am.stumm.find((x) => q.url!.endsWith(`/silence/${x.id}`));
		if (eine && q.method === 'DELETE') return await am.vor_dem_aufheben?.(), am.vergisst || (eine.endsAt = jetzt), (am.vergisst = false), json({});
		const liste = am.stumm.map(mit);
		const g = eine ? null : am.nach_dem_zaehlen;
		if (g) am.nach_dem_zaehlen = null;
		await g?.();
		return json(eine ? mit(eine) : liste);
	});
	await new Promise<void>((f) => server.listen(0, '127.0.0.1', f));
	zu.push(() => new Promise<void>((f) => (server.closeAllConnections(), server.close(() => f()))));
	await verbinden('alertmanager', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
	return am;
}
const aktiv = (teil: Teil = {}, state: 'active' | 'suppressed' = 'active') => ({ ...roh(teil), status: { state, silencedBy: [], inhibitedBy: [] } });

describe('Webhook und Abgleich zugleich', () => {
	it('eine Entwarnung bleibt, auch wenn die Liste von davor erst danach ankommt', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv()];
		await abgleichen();
		am.unterwegs = () => alarmmanager(roh({ status: 'resolved' }));
		await abgleichen();
		expect(await zustaende()).toEqual(['nas behoben']);
	});

	it('ein neuer Alarm gilt nicht als behoben, nur weil die Liste älter ist als er', async () => {
		const am = await alertmanager();
		am.unterwegs = () => alarmmanager(roh());
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		expect(await zustaende()).toEqual(['nas feuert']);
		// Steht er beim nächsten Mal immer noch nicht dort, ist er wirklich vorbei.
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 1 });
	});

	it('von zwei Abgleichen zählt der, der später gefragt hat', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv()];
		am.unterwegs = async () => {
			await new Promise((f) => setTimeout(f, 5));
			am.alarme = [aktiv({}, 'suppressed')];
			await abgleichen();
		};
		await abgleichen();
		expect(await zahl_aktiv()).toMatchObject({ alle: 1, laut: 0 });
	});
});

describe('Alertmanager startet neu', () => {
	it('und sagt nicht, seit wann er läuft: Dann gilt auch noch nichts als behoben', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv()];
		await abgleichen();
		am.alarme = [];
		am.seit = null;
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		expect(await zustaende()).toEqual(['nas feuert']);
		am.seit = '2026-12-01T00:00:00.000Z';
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 1 });
	});

	const gilt = async () => [abgleich_stand()?.ok, abgleich_stand()?.anlauf, await zahl_gilt()];

	it('und Vink kennt selbst noch keinen Alarm: Auch dann entwarnt eine leere Liste nicht', async () => {
		const am = await alertmanager();
		am.seit = new Date(Date.now() - 10_000).toISOString();
		await abgleichen();
		expect(await gilt()).toEqual([true, true, false]);
		// Sobald er alles wissen muss, erfahren es offene Seiten.
		const vorher = stand().nummer;
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 });
		await abgleichen();
		expect(await gilt()).toEqual([true, false, true]);
		expect(stand().nummer).toBeGreaterThan(vorher);
	});

	it('während seine Liste unterwegs ist: Sie kam noch von davor, oder schon von danach', async () => {
		const am = await alertmanager();
		am.unterwegs = async () => (am.seit = new Date().toISOString());
		await abgleichen();
		expect(await gilt()).toEqual([true, true, false]);
	});

	it.each([['das Nulljahr', '0001-01-01T00:00:00Z'], ['eine Zeit in der Zukunft', '2027-06-01T00:00:00Z'], ['Unsinn', 'gestern'], ['nichts', null]])('und nennt als Beginn %s: Dann zählt, wie lange Vink ihn ohne Lücke sieht', async (_, seit) => {
		const am = await alertmanager();
		const um = (m: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-20T10:00:00Z') + m * 60_000 });
		am.seit = seit;
		am.alarme = [aktiv({ seit: '2026-12-20T09:00:00Z' })];
		um(0);
		await abgleichen();
		am.alarme = [];
		um(9);
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		expect(await gilt()).toEqual([true, true, false]);
		// War er zwischendurch weg, beginnt es von vorn.
		am.aus = true;
		await abgleichen();
		am.aus = false;
		um(12);
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		um(21);
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		um(22);
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 1 });
		expect(await gilt()).toEqual([true, false, true]);
	});

	it('und kennt noch keinen Alarm: Das heißt nicht, dass alles vorbei ist', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv({ host: 'a' }), aktiv({ host: 'b' })];
		await abgleichen();
		am.seit = new Date().toISOString();
		am.alarme = [];
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		// Die erste Quelle hat sich wieder gemeldet, die zweite noch nicht.
		am.alarme = [aktiv({ host: 'a' })];
		expect(await abgleichen()).toEqual({ aktiv: 1, behoben: 0 });
		expect(await zustaende()).toEqual(['a feuert', 'b feuert']);
		// Eine Entwarnung zählt trotzdem gleich.
		await alarmmanager(roh({ host: 'b', status: 'resolved' }));
		expect(await zustaende()).toEqual(['a feuert', 'b behoben']);
		// Nach zehn Minuten ist, was fehlt, wirklich vorbei.
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
		am.alarme = [];
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 1 });
	});

	describe('Vink zählt nach seiner eigenen Uhr', () => {
		const START = Date.parse('2026-12-20T10:00:00Z');
		const minute = (m: number) => vi.useFakeTimers({ toFake: ['Date'], now: START + m * 60_000 });
		const uptime = (m: number) => new Date(START + m * 60_000).toISOString();
		const entwarnt = async () => (await abgleichen()).behoben > 0;

		it.each([
			['elf Minuten nach', -11, 10],
			['um Jahre nach', -3 * 365 * 24 * 60, 10],
			['richtig', 0, 10],
			// Was er selbst sagt, kann den Anlauf nur verlängern.
			['vier Minuten vor', 4, 14],
			['um Tage vor', 3 * 24 * 60, 10]
		])('und die von Alertmanager geht %s', async (_, daneben, bis) => {
			const am = await alertmanager();
			am.alarme = [aktiv({ seit: '2026-12-20T09:00:00Z' })];
			minute(-5);
			await abgleichen();
			// Er startet neu und kennt noch nichts.
			am.alarme = [];
			am.seit = uptime(daneben);
			for (const m of [0, 1, 5, bis - 0.1]) {
				minute(m);
				expect(await entwarnt(), `nach ${m} Minuten`).toBe(false);
				expect(await gilt()).toEqual([true, true, false]);
			}
			minute(bis);
			expect(await entwarnt()).toBe(true);
			expect(await gilt()).toEqual([true, false, true]);
		});

		it('sagt er danach einmal nichts, geht der Anlauf trotzdem weiter', async () => {
			const am = await alertmanager();
			am.alarme = [aktiv({ seit: '2026-12-20T09:00:00Z' })];
			minute(-60);
			await abgleichen();
			am.alarme = [];
			am.seit = uptime(0);
			minute(0);
			await abgleichen();
			am.seit = null;
			minute(1);
			expect(await entwarnt()).toBe(false);
		});

		it('startet Vink selbst neu, glaubt es ihm beim ersten Mal: Sonst hieße es nach jedem Update zehn Minuten lang „Stand unbekannt“', async () => {
			const am = await alertmanager();
			minute(0);
			am.seit = uptime(-11);
			await abgleichen();
			expect(await gilt()).toEqual([true, false, true]);
		});

		it('stehen zwei hinter einer Adresse, antworten sie abwechselnd, und das ist kein Neustart', async () => {
			const am = await alertmanager();
			for (let m = 0; m < 30; m++) {
				minute(m);
				am.seit = m % 2 ? uptime(-7000) : uptime(-9000);
				await abgleichen();
			}
			expect(await gilt()).toEqual([true, false, true]);
		});
	});
});

it('geht die Uhr des Absenders vor, beendet ihn die Entwarnung trotzdem, und im Verlauf steht er einmal', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T12:00:00Z') });
	await grafana(roh({ seit: '2026-12-20T12:03:00Z' }));
	vi.setSystemTime(new Date('2026-12-20T12:01:00Z'));
	// Nennt er beim Entwarnen einen anderen Beginn, meint er trotzdem den, der läuft.
	await grafana(roh({ status: 'resolved', seit: '2026-12-20T12:03:00Z', bis: '2026-12-20T12:04:00Z' }));
	// Und noch einmal, weil die Antwort verloren ging.
	vi.setSystemTime(new Date('2026-12-20T12:01:30Z'));
	await grafana(roh({ status: 'resolved', seit: '2026-12-20T12:03:00Z', bis: '2026-12-20T12:04:00Z' }));
	expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:nas', 'resolved PlatteFastVoll: r:nas']);
	const [zeile, ...mehr] = await db.select().from(alarm);
	expect(mehr).toEqual([]);
	expect(zeile).toMatchObject({ zustand: 'behoben', beginn: new Date('2026-12-20T12:01:00Z'), ende: new Date('2026-12-20T12:01:00Z') });
});

describe('Ein zweiter Alertmanager', () => {
	/** Zwei mit eigenem Schlüssel: der verbundene, und der im Ferienhaus. */
	async function zwei() {
		const am = await alertmanager();
		const [hier, dort] = await Promise.all(['Alertmanager', 'Ferienhaus'].map(async (name) => absender_kennung((await schluessel_anlegen({ name, bereich: 'melden' })).id)));
		/** Der verbundene meldet, was auch in seiner Liste steht. */
		const verbunden = async (...alerts: ReturnType<typeof roh>[]) => {
			am.alarme = alerts.filter((a) => a.status === 'firing').map((a) => ({ ...a, status: { state: 'active', silencedBy: [], inhibitedBy: [] }, updatedAt: a.startsAt }));
			return webhook(alerts, { absender: hier });
		};
		return { am, hier, dort, verbunden, ferienhaus: (...alerts: object[]) => webhook(alerts, { absender: dort }) };
	}

	it('was dort feuert, räumt der Abgleich nicht weg, und die Entwarnung kommt an', async () => {
		const { verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'nas' }));
		await ferienhaus(roh({ host: 'pumpe' }));
		await abgleichen();
		await abgleichen();
		expect(await zustaende()).toEqual(['nas feuert', 'pumpe feuert']);
		await ferienhaus(roh({ host: 'pumpe', status: 'resolved' }));
		expect(await zustaende()).toEqual(['nas feuert', 'pumpe behoben']);
		expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:nas', 'firing PlatteFastVoll: f:pumpe', 'resolved PlatteFastVoll: r:pumpe']);
	});

	it('erklärt nicht für behoben, was der verbundene gemeldet hat', async () => {
		const { verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'nas' }));
		await ferienhaus(roh({ host: 'nas', status: 'resolved' }));
		expect(await db.select({ z: alarm.zustand }).from(alarm).where(eq(alarm.absender, 'alertmanager'))).toEqual([{ z: 'feuert' }]);
		expect(gemeldet().filter((g) => g.startsWith('resolved'))).toEqual([]);
	});

	it('Solange der verbundene sich noch nicht gemeldet hat, bleibt alles, wie es mit einem ist', async () => {
		const { ferienhaus } = await zwei();
		await ferienhaus(roh({ host: 'pumpe' }));
		expect(await db.select({ a: alarm.absender }).from(alarm)).toEqual([{ a: 'alertmanager' }]);
	});

	it('Bekommt der verbundene einen neuen Schlüssel, geht alles weiter: Der neue beweist sich mit dem nächsten Alarm, und Entwarnungen gelten gleich', async () => {
		const { am, hier, verbunden } = await zwei();
		await verbunden(roh({ host: 'nas' }), roh({ host: 'backup' }));
		const neu = absender_kennung((await schluessel_anlegen({ name: 'Alertmanager neu', bereich: 'melden' })).id);
		am.alarme = am.alarme.filter((a) => (a as { fingerprint: string }).fingerprint !== 'fp-nas');
		await webhook([roh({ host: 'nas', status: 'resolved' })], { absender: neu });
		expect(await zustaende()).toEqual(['nas behoben', 'backup feuert']);
		am.alarme.push({ ...roh({ host: 'router' }), status: { state: 'active', silencedBy: [], inhibitedBy: [] } });
		await webhook([roh({ host: 'router' })], { absender: neu });
		await schluessel_widerrufen(hier.split(':')[1]);
		await abgleichen();
		expect((await db.select().from(alarm).orderBy(asc(alarm.id))).map((a) => `${a.labels.host} ${a.absender} ${a.zustand}`)).toEqual(['nas alertmanager behoben', 'backup alertmanager feuert', 'router alertmanager feuert']);
	});

	it('antwortet der verbundene gerade nicht, gilt im Zweifel, dass er es war', async () => {
		const { am, verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'nas' }));
		am.aus = true;
		await ferienhaus(roh({ host: 'pumpe' }));
		expect((await db.select().from(alarm)).map((a) => a.absender)).toEqual(['alertmanager', 'alertmanager']);
	});

	it('ist er in Vink schon vorbei, klingelt seine Entwarnung nicht als neuer Alarm', async () => {
		const { verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'nas' }));
		await ferienhaus(roh({ host: 'pumpe' }));
		await beenden(eq(alarm.absender, (await aktive()).find((a) => a.labels.host === 'pumpe')!.absender));
		const vorher = gemeldet();
		// Und wenn die Antwort unterwegs verloren ging, kommt sie zweimal.
		for (let i = 0; i < 2; i++) await ferienhaus(roh({ host: 'pumpe', status: 'resolved' }));
		expect(await zustaende()).toEqual(['nas feuert', 'pumpe behoben']);
		expect(gemeldet().slice(vorher.length).filter((g) => g.startsWith('firing'))).toEqual([]);
	});

	it('haben beide einen Alarm mit denselben Labels, gilt der Schlüssel des zweiten deshalb nicht als der des verbundenen', async () => {
		const { am, verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'localhost:9100' }));
		await ferienhaus(roh({ host: 'localhost:9100', seit: '2026-12-20T10:30:00Z' }));
		await ferienhaus(roh({ host: 'pumpe' }));
		await abgleichen();
		expect(await zustaende()).toEqual(['localhost:9100 feuert', 'localhost:9100 feuert', 'pumpe feuert']);
		await ferienhaus(roh({ host: 'localhost:9100', status: 'resolved', seit: '2026-12-20T10:30:00Z' }));
		expect(am.alarme).toHaveLength(1);
		expect(await zustaende()).toEqual(['localhost:9100 feuert', 'localhost:9100 behoben', 'pumpe feuert']);
	});

	it('meldet sich der verbundene mit EINGANG_SCHLUESSEL, steht auch das in der Datenbank und gilt nach einem Neustart weiter', async () => {
		const { am, ferienhaus } = await zwei();
		const stand = () => db.select({ fest: instanz.festerIstAm }).from(instanz);
		am.alarme = [aktiv({ host: 'nas' })];
		await webhook([roh({ host: 'nas' })], { absender: 'schluessel:umgebung' });
		expect(await stand()).toEqual([{ fest: true }]);
		await ferienhaus(roh({ host: 'pumpe' }));
		await abgleichen();
		expect(await zustaende()).toEqual(['nas feuert', 'pumpe feuert']);
		// Bei einem anderen Alertmanager beginnt es von vorn.
		await trennen('alertmanager');
		await vi.waitFor(async () => expect(await stand()).toEqual([{ fest: false }]));
	});

	it('trennt jemand den verbundenen, endet trotzdem, was beim zweiten feuert', async () => {
		const { verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'nas' }));
		await ferienhaus(roh({ host: 'pumpe' }));
		await trennen('alertmanager');
		await ferienhaus(roh({ host: 'pumpe', status: 'resolved' }));
		expect(await zustaende()).toEqual(['nas feuert', 'pumpe behoben']);
		expect(gemeldet().filter((g) => g.includes('pumpe'))).toEqual(['firing PlatteFastVoll: f:pumpe', 'resolved PlatteFastVoll: r:pumpe']);
	});

	it('zieht Alertmanager um und meldet der neue schon, bevor er verbunden ist, steht danach jeder Alarm einmal da', async () => {
		const { verbunden, ferienhaus } = await zwei();
		await verbunden(roh({ host: 'nas' }));
		await verbunden(roh({ host: 'nas', status: 'resolved' }));
		await ferienhaus(roh({ host: 'router' }));
		// Grafana benutzt denselben Schlüssel. Seine Alarme gehen den Abgleich nichts an.
		await webhook([roh({ host: 'grafana' })], { version: '1', absender: (await aktive())[0].absender });
		await db.delete(verbindung).where(eq(verbindung.dienst, 'alertmanager'));
		(await alertmanager()).alarme = [aktiv({ host: 'router' })];
		await abgleichen();
		await ferienhaus(roh({ host: 'router' }));
		expect((await aktive()).map((a) => `${a.labels.host} ${a.absender === 'alertmanager'}`).sort()).toEqual(['grafana false', 'router true']);
	});
});

it('ging die Uhr einmal vor, gleicht Vink danach trotzdem ab', async () => {
	const am = await alertmanager();
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T14:00:00Z') });
	await alarmmanager(roh());
	vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
	am.alarme = [];
	expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 1 });
});

it('trennt jemand Alertmanager, meldet Vink nicht alles noch einmal, was dort schon lief', async () => {
	const am = await alertmanager();
	am.alarme = [aktiv({ host: 'a' }), aktiv({ host: 'b' }, 'suppressed')];
	await abgleichen();
	await trennen('alertmanager');
	await takt({ nachholen: true });
	expect(gemeldet()).toEqual([]);
	expect(await aktive()).toHaveLength(2);
});

it('was Alertmanager meldet, ist nicht mehr stumm, auch wenn der Abgleich das noch nicht weiß', async () => {
	const am = await alertmanager();
	am.alarme = [aktiv({}, 'suppressed')];
	await abgleichen();
	expect(await zahl_aktiv()).toMatchObject({ alle: 1, laut: 0 });
	await alarmmanager(roh());
	expect(await zahl_aktiv()).toMatchObject({ alle: 1, laut: 1 });
});

describe('Alertmanager antwortet nicht richtig', () => {
	const koepfe = { 'content-type': 'application/json' };
	it.each<[string, (q: IncomingMessage, s: ServerResponse) => void]>([
		['halbe Liste, dann Schluss', (_, s) => (s.writeHead(200, { ...koepfe, 'content-length': 500 }), s.write('[{"labels"'), setTimeout(() => s.destroy(), 5))],
		['abgeschnittenes JSON', (_, s) => s.writeHead(200, koepfe).end('[{"labels":')],
		['leere Antwort', (_, s) => s.writeHead(200, koepfe).end()],
		['null', (_, s) => s.writeHead(200, koepfe).end('null')],
		['ein Fehler als Objekt', (_, s) => s.writeHead(200, koepfe).end('{"code":500,"message":"x"}')],
		['eine Anmeldeseite', (_, s) => s.writeHead(200, { 'content-type': 'text/html' }).end('<html>Anmelden</html>')],
		['502', (_, s) => s.writeHead(502).end('Bad Gateway')]
	])('%s: Nichts gilt als behoben', async (_, antwort) => {
		const am = await alertmanager();
		am.alarme = [aktiv()];
		await abgleichen();
		am.antwort = antwort;
		expect(await abgleichen()).toEqual({ aktiv: -1, behoben: 0 });
		expect(await zustaende()).toEqual(['nas feuert']);
		expect(abgleich_stand()).toMatchObject({ ok: false });
	});

	it('verstummt er oder kommt er wieder, erfahren es offene Seiten, einmal: „Alles ruhig“ gilt nur, solange er antwortet', async () => {
		const am = await alertmanager();
		await abgleichen();
		const { nummer } = stand();
		am.antwort = (_, s) => s.writeHead(502).end();
		const zuletzt = abgleich_stand()!.stand;
		await abgleichen();
		await abgleichen();
		expect(stand().nummer).toBe(nummer + 1);
		// Von wann die Liste ist, sagt der letzte Abgleich, der gelang, nicht der letzte Versuch.
		expect(abgleich_stand()).toMatchObject({ ok: false, stand: zuletzt });
		am.antwort = null;
		await abgleichen();
		await abgleichen();
		expect(stand().nummer).toBe(nummer + 2);
	});

	it('sagt es auch Programmen: Ihre Zahlen gelten dann nicht, und seit wann, steht dabei', async () => {
		const zahlen = async () => ((await (await api_alarme({ url: new URL('https://vink.test/api/v1/alarme'), locals: {} } as never)).json()) as { zahlen: { alle: number; gilt: boolean; stand_um: string | null } }).zahlen;
		const am = await alertmanager();
		expect(await zahlen()).toMatchObject({ gilt: false, stand_um: null });
		await abgleichen();
		const gut = await zahlen();
		expect(gut).toMatchObject({ gilt: true, stand_um: expect.any(String) });
		am.aus = true;
		await abgleichen();
		expect(await zahlen()).toMatchObject({ gilt: false, stand_um: gut.stand_um });
		am.aus = false;
		am.seit = new Date().toISOString();
		await abgleichen();
		expect(await zahlen()).toMatchObject({ gilt: false, stand_um: gut.stand_um });
	});

	it('hat er seit dem Start noch nie geantwortet, gilt die Zahl nicht, und die erste Antwort erfahren offene Seiten auch, wenn sie nichts ändert', async () => {
		const am = await alertmanager();
		expect([abgleich_stand(), await zahl_gilt()]).toEqual([null, false]);
		am.antwort = (_, s) => s.writeHead(502).end();
		await abgleichen();
		expect(await zahl_gilt()).toBe(false);
		am.antwort = null;
		await verbinden('messwerte', 'http://127.0.0.1:9'); // vergisst, was war, wie ein Neustart
		const { nummer } = stand();
		await abgleichen();
		expect([await zahl_gilt(), stand().nummer]).toEqual([true, nummer + 1]);
	});

	const bis = async (da: () => boolean) => {
		for (let i = 0; i < 5000 && !da(); i++) await new Promise((f) => setImmediate(f));
		return da();
	};

	it('nach dem Start fragt Vink sofort, und bald noch einmal, wenn Alertmanager gerade erst mitstartet', async () => {
		const am = await alertmanager();
		am.aus = true;
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		starten();
		await vi.advanceTimersByTimeAsync(200);
		expect(await bis(() => abgleich_stand()?.ok === false)).toBe(true);
		am.aus = false;
		await vi.advanceTimersByTimeAsync(3000);
		expect(await bis(() => abgleich_stand()?.ok === true)).toBe(true);
		await stoppen();
	});

	it('scheitert der erste Versuch erst nach langem Warten, kommt der zweite trotzdem bald danach', async () => {
		const am = await alertmanager();
		let scheitern: (() => void) | null = null;
		am.antwort = (_, s) => void (scheitern = () => ((am.antwort = null), s.writeHead(503).end()));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		starten();
		await vi.advanceTimersByTimeAsync(8000);
		expect(await bis(() => scheitern !== null)).toBe(true);
		scheitern!();
		expect(await bis(() => abgleich_stand()?.ok === false)).toBe(true);
		await vi.advanceTimersByTimeAsync(2900);
		expect(abgleich_stand()?.ok).toBe(false);
		await vi.advanceTimersByTimeAsync(100);
		expect(await bis(() => abgleich_stand()?.ok === true)).toBe(true);
		await stoppen();
	});

	it('ändert jemand eine andere Verbindung, gilt der Abgleich weiter', async () => {
		await alertmanager();
		await abgleichen();
		verbindungen_vergessen('messwerte');
		expect(await zahl_gilt()).toBe(true);
		verbindungen_vergessen('alertmanager');
		expect(await zahl_gilt()).toBe(false);
	});

	it('ohne Alertmanager gilt sie immer', async () => {
		await abgleichen();
		expect(await zahl_gilt()).toBe(true);
	});

	it('kommt der erste Abgleich dazwischen, bestätigt er nicht, was die Seite schon davor aus der Datenbank las', async () => {
		const am = await alertmanager();
		am.beim_zaehlen = async () => {
			am.alarme = [aktiv()];
			await abgleichen();
		};
		const seite = (await aktiv_laden({ depends: () => {}, locals: {} } as never)) as { alarme: unknown[]; abgleich: unknown };
		expect(seite.alarme).toEqual([]);
		expect([seite.abgleich, abgleich_stand()?.ok]).toEqual([null, true]);
	});

	it('auch der Rahmen liest ihn vor der Zahl, nicht danach', async () => {
		await alertmanager();
		await abgleichen();
		const benutzer = { id: randomUUID(), anzeigename: 'Anna', benutzername: 'anna' };
		// Mitten im Laden weiß Vink nichts mehr.
		const locals = { get benutzer() { return verbindungen_vergessen('alertmanager'), benutzer; } };
		const rahmen = (await rahmen_laden({ depends: () => {}, cookies: { get: () => undefined }, locals } as never)) as { aktiv: unknown };
		expect([rahmen.aktiv, await zahl_gilt()]).toEqual([{ alle: 0, laut: 0, kritisch: 0, gilt: true }, false]);
	});

	it('eine leere Liste von vorhin entwarnt nicht, wenn der spätere Abgleich scheiterte', async () => {
		const am = await alertmanager();
		await abgleichen();
		am.unterwegs = async () => {
			am.antwort = (_, s) => s.writeHead(503).end();
			await abgleichen();
			expect(abgleich_stand()).toMatchObject({ ok: false });
		};
		const { nummer } = stand();
		expect(await abgleichen()).toEqual({ aktiv: -1, behoben: 0 });
		expect([abgleich_stand()?.ok, await zahl_gilt(), stand().nummer]).toEqual([false, false, nummer + 1]);
	});

	it('und sie holt auch keinen Alarm zurück, den der spätere schon als behoben kennt', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv()];
		await abgleichen();
		am.unterwegs = async () => {
			am.alarme = [];
			await abgleichen();
		};
		await abgleichen();
		expect(await zustaende()).toEqual(['nas behoben']);
	});

	it('was über den vorigen Alertmanager noch unterwegs ist, gilt für den neuen nicht', async () => {
		const am = await alertmanager();
		am.unterwegs = () => verbinden('messwerte', 'http://127.0.0.1:9');
		await abgleichen();
		expect(abgleich_stand()).toBeNull();
	});

	it('ein Alarm mit unmöglichen Zeichen hält den Abgleich der anderen nicht auf', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv({ host: 'a', labels: { ifAlias: 'Uplink\u0000' } }), aktiv({ host: 'b', annotations: { note: '\ud83d' } }), aktiv({ host: 'c' })];
		expect(await abgleichen()).toEqual({ aktiv: 3, behoben: 0 });
		expect(await zustaende()).toEqual(['a feuert', 'b feuert', 'c feuert']);
	});

	it('was `__proto__` heißt, kommt auch über den Abgleich nicht in die Datenbank', async () => {
		const am = await alertmanager();
		am.antwort = (_, s) => s.writeHead(200, koepfe).end(JSON.stringify([aktiv()]).replace('"severity"', '"__proto__":"boese","severity"'));
		await abgleichen();
		const [a] = await db.select().from(alarm);
		expect(Object.keys(a.labels).sort()).toEqual(['alertname', 'host', 'severity']);
	});
});

describe('Derselbe Alarm mit anderem Beginn', () => {
	it('endet er mit einem Beginn, den Vink nicht kennt, endet trotzdem der, der feuert', async () => {
		await grafana(roh({ seit: '2026-12-20T10:00:00Z' }));
		// Die Quelle ist zwischendurch neu gestartet und zählt von da an.
		await grafana(roh({ status: 'resolved', seit: '2026-12-20T10:30:00Z' }));
		expect(await aktive()).toHaveLength(0);
		expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:nas', 'resolved PlatteFastVoll: r:nas']);
		expect(await zustaende()).toEqual(['nas behoben']);
	});

	it('rückt der Beginn nach vorn, bleibt es ein Alarm, und sein Link stimmt weiter', async () => {
		// Zwei Prometheus nebeneinander: Der zweite hat es zwei Minuten früher bemerkt.
		await grafana(roh({ seit: '2026-12-20T10:05:00Z' }));
		const [erster] = await aktive();
		await grafana(roh({ seit: '2026-12-20T10:03:00Z' }));
		expect((await aktive()).map((a) => a.id)).toEqual([erster.id]);
		await grafana(roh({ status: 'resolved', seit: '2026-12-20T10:03:00Z' }));
		expect(await zustaende()).toEqual(['nas behoben']);
	});

	it('auch über den Abgleich: kein zweiter Eintrag, der erste wird nicht behoben', async () => {
		const am = await alertmanager();
		am.alarme = [aktiv({ seit: '2026-12-20T10:05:00Z' })];
		await abgleichen();
		am.alarme = [aktiv({ seit: '2026-12-20T10:03:00Z' })];
		for (let i = 0; i < 2; i++) expect(await abgleichen()).toEqual({ aktiv: 1, behoben: 0 });
		expect(await zustaende()).toEqual(['nas feuert']);
	});

	it('eine verspätete Entwarnung für das vorige Mal beendet das neue nicht', async () => {
		const frueher = { seit: '2026-12-20T10:00:00Z', bis: '2026-12-20T10:05:00Z' };
		await grafana(roh({ seit: frueher.seit }));
		await grafana(roh({ status: 'resolved', ...frueher }));
		await grafana(roh({ seit: '2026-12-20T10:06:00Z' }));
		await grafana(roh({ status: 'resolved', ...frueher }));
		expect((await aktive()).map((a) => a.beginn.toISOString())).toEqual(['2026-12-20T10:06:00.000Z']);
		// Und eine verspätete Meldung des vorigen Mals lässt es nicht doppelt feuern.
		await grafana(roh({ seit: frueher.seit }));
		expect(await aktive()).toHaveLength(1);
	});

	it.each([
		['fehlt', undefined],
		['ist das Jahr 1', '0001-01-01T00:00:00Z']
	])('auch nicht, wenn ihr Beginn %s: Es zählt, wann sie ihn enden lässt', async (_, seit) => {
		const um = (t: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`2026-12-20T${t}Z`) });
		const ohne = (teil: Teil) => ({ ...roh(teil), startsAt: seit });
		const ende = ohne({ status: 'resolved', bis: '2026-12-20T10:05:00Z' });
		um('10:00:00');
		await grafana(ohne({}));
		um('10:05:01');
		await grafana(ende);
		um('10:06:00');
		await grafana(roh({ seit: '2026-12-20T10:05:30Z' }));
		ersatz.anfragen.length = 0;
		const verlauf = async () => (await db.select().from(meldung)).length;
		const vorher = await verlauf();
		await grafana(ende);
		expect([await zustaende(), gemeldet(), await verlauf()]).toEqual([['nas behoben', 'nas feuert'], [], vorher]);
		// Das eigene Ende findet ihn.
		await grafana(ohne({ status: 'resolved', bis: '2026-12-20T10:05:50Z' }));
		expect(await zustaende()).toEqual(['nas behoben', 'nas behoben']);
	});

	it('und „Behoben“ geht nicht hinaus, solange derselbe schon wieder feuert, auch wenn Alertmanager es schickt', async () => {
		await alertmanager();
		const frueher = { seit: '2026-12-20T10:00:00Z', bis: '2026-12-20T10:05:00Z' };
		await alarmmanager(roh({ seit: frueher.seit }), roh({ host: 'web', seit: frueher.seit }));
		await alarmmanager(roh({ seit: '2026-12-20T10:06:00Z' }), roh({ host: 'web', seit: frueher.seit }));
		ersatz.anfragen.length = 0;
		const verlauf = async () => (await db.select().from(meldung)).length;
		const vorher = await verlauf();
		await alarmmanager(roh({ status: 'resolved', ...frueher }));
		expect([gemeldet(), await zustaende(), await verlauf()]).toEqual([[], ['nas behoben', 'web feuert', 'nas feuert'], vorher]);
		// Was wirklich vorbei ist, sagt es weiter.
		await alarmmanager(roh({ status: 'resolved', ...frueher }), roh({ host: 'web', status: 'resolved', ...frueher }));
		expect(gemeldet()).toEqual(['resolved PlatteFastVoll: r:web']);
	});

	it('ein späterer Beginn ist ein neues Mal, auch wenn das Ende davor nie ankam', async () => {
		await grafana(roh({ seit: '2026-12-20T10:00:00Z' }));
		await grafana(roh({ seit: '2026-12-20T10:30:00Z' }));
		expect(await zustaende()).toEqual(['nas behoben', 'nas feuert']);
	});

	it.each([
		['fehlt', undefined],
		['ist das Jahr 1', '0001-01-01T00:00:00Z'],
		['ist Unsinn', 'gestern'],
		['liegt weit in der Zukunft', '2099-01-01T00:00:00Z']
	])('der Beginn %s: eine Zeile, und die Entwarnung findet sie', async (_, seit) => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00Z') });
		const a = { ...roh(), startsAt: seit };
		await grafana(a);
		vi.setSystemTime(new Date('2026-12-20T14:00:00Z'));
		await grafana(a);
		expect((await aktive()).map((x) => x.beginn.toISOString())).toEqual(['2026-12-20T10:00:00.000Z']);
		vi.setSystemTime(new Date('2026-12-20T15:00:00Z'));
		await grafana({ ...a, status: 'resolved', endsAt: '2026-12-20T15:00:00Z' });
		expect(await zustaende()).toEqual(['nas behoben']);
		expect(gemeldet().at(-1)).toBe('resolved PlatteFastVoll: r:nas');
	});

	it('ein Ende in der Zukunft zählt als jetzt, sonst stünde „Ruhig seit“ still', async () => {
		await grafana(roh());
		await grafana(roh({ status: 'resolved', bis: '2099-01-01T00:00:00Z' }));
		expect((await ruhe()).ruhig_seit!.getTime()).toBeLessThanOrEqual(Date.now());
	});

	it.each([
		['es hat noch nie etwas gefeuert', [], '2026-12-19', null],
		['Vink kam dazu, als ein Alarm schon seit Wochen feuerte', ['2026-10-01T08:00:00Z'], '2026-12-19', '2026-12-19'],
		['der erste Alarm kam erst Tage später', ['2026-12-20T10:00:00Z'], '2026-12-15', '2026-12-20'],
		['es gibt noch kein Konto', ['2026-12-20T10:00:00Z'], null, '2026-12-20']
	] as [string, string[], string | null, string | null][])('„Noch nie, seit …“ reicht nicht weiter zurück als Vink selbst: %s', async (_, gefeuert, konto, seit) => {
		if (konto) await db.insert(benutzer).values({ benutzername: 'eva', anzeigename: 'Eva', angelegtAm: new Date(`${konto}T09:00:00Z`) });
		for (const g of gefeuert) await grafana(roh({ seit: g }));
		expect((await ruhe()).aufzeichnung_seit?.toISOString().slice(0, 10) ?? null).toBe(seit);
	});

	it('feuert, endet und feuert wieder in derselben Minute: zwei Einträge, drei Mitteilungen', async () => {
		const t = (s: number) => `2026-12-20T10:00:${String(s).padStart(2, '0')}Z`;
		await alarmmanager(roh({ seit: t(0) }));
		await alarmmanager(roh({ status: 'resolved', seit: t(0), bis: t(20) }));
		await alarmmanager(roh({ seit: t(40) }));
		expect(await zustaende()).toEqual(['nas behoben', 'nas feuert']);
		expect(gemeldet().map((x) => x.split(' ')[0])).toEqual(['firing', 'resolved', 'firing']);
	});
});

describe('Zeichen, die keine Datenbank nimmt', () => {
	it('im Webhook: Der Alarm kommt trotzdem an', async () => {
		await alarmmanager(roh({ labels: { ifAlias: 'Uplink\u0000\u0000', 'a\u0000b': 'x' }, annotations: { description: 'halbes \ud83d Zeichen' } }));
		expect(await zustaende()).toEqual(['nas feuert']);
		expect(gemeldet()).toHaveLength(1);
	});

	it('ein kaputter Eintrag im Webhook hält die anderen nicht auf: Nach 400 versucht es Alertmanager nicht wieder', async () => {
		for (const kaputt of [null, 'x', {}, { labels: {} }, { labels: null, status: 'firing' }]) {
			await leeren();
			await verbinden('ersatz', `${ersatz.url}/hook`);
			await alarmmanager(kaputt as object, roh({ host: 'gut' }));
			expect(await zustaende(), JSON.stringify(kaputt)).toEqual(['gut feuert']);
		}
		expect(eingang_lesen({ status: 'firing', alerts: [null, { labels: {} }] })).toBeNull();
	});

	it('im Stand einer App, auch wenn erst das Kürzen das Zeichen zerteilt', async () => {
		const lang = 'x'.repeat(3999) + '🔥';
		const r = await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A\u0000', host: 'nas' }, annotations: { description: lang, summary: 'a\u0000b' } }] }));
		expect(r).toEqual({ feuernd: 1, neu: 1, behoben: 0 });
		// Derselbe Stand noch einmal ist nichts Neues.
		expect(await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A\u0000', host: 'nas' }, annotations: { description: lang } }] }))).toEqual({ feuernd: 1, neu: 0, behoben: 0 });
	});

	it('ein riesiger Fingerabdruck passt in keinen Index', async () => {
		const a = { ...roh(), fingerprint: randomBytes(5000).toString('hex') };
		await grafana(a);
		await grafana({ ...a, status: 'resolved', endsAt: '2026-12-20T11:00:00Z' });
		expect(await zustaende()).toEqual(['nas behoben']);
	});
});

describe('Ein Schlüssel für zwei Zwecke', () => {
	it('der Stand einer App beendet nicht, was Grafana mit demselben Schlüssel schickt', async () => {
		await webhook([roh({ host: 'grafana' })], { version: '1', absender: 'schluessel:beides' });
		await stand_uebernehmen('schluessel:beides', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'app' } }] }));
		await stand_uebernehmen('schluessel:beides', []);
		expect(await zustaende()).toEqual(['grafana feuert', 'app behoben']);
		expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:grafana', 'firing A: f:app', 'resolved A: r:app']);
	});

	it.each([['ein Stand', false], ['ein Webhook', true]])('wird er widerrufen, während damit noch %s ankommt, feuert danach nichts für immer', async (_, mit_webhook) => {
		const { id } = await schluessel_anlegen({ name: 'App', bereich: 'melden' });
		const stand = stand_lesen({ alarme: ['a', 'b', 'c', 'd'].map((host) => ({ labels: { alertname: 'A', host } })) });
		const schicken = (wer: string) => (mit_webhook ? webhook(['a', 'b'].map((host) => roh({ host })), { version: '1', absender: wer }) : stand_uebernehmen(wer, stand));
		for (let spaeter = 0; spaeter < 25; spaeter++) {
			await leeren();
			const { id } = await schluessel_anlegen({ name: 'App', bereich: 'melden' });
			const lauf = schicken(absender_kennung(id));
			for (let i = 0; i < spaeter; i++) await db.select().from(stummschaltung);
			await Promise.all([lauf, schluessel_widerrufen(id)]);
			expect(await zahl_aktiv(), `nach ${spaeter} Abfragen`).toMatchObject({ alle: 0 });
		}
		expect(id).toBeTruthy();
	});
});

describe('Stumm', () => {
	const stand = (host = 'nas', severity = 'warning') => stand_lesen({ alarme: [{ labels: { alertname: 'A', host, severity } }] });

	it('endet, wann es enden soll, auch wenn Alertmanager bis dahin weg ist', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00Z') });
		const am = await alertmanager();
		await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date('2026-12-20T11:00:00Z'), 'anna');
		await stand_uebernehmen('schluessel:app', stand());
		await takt();
		expect(gemeldet()).toEqual([]);
		am.aus = true;
		for (let m = 1; m <= 61; m++) {
			vi.setSystemTime(new Date(Date.parse('2026-12-20T10:00:00Z') + m * 60_000));
			await takt();
			if (m === 59) expect(gemeldet()).toEqual([]);
		}
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});

	it('was jemand aufgehoben hat, gilt nicht aus dem Gedächtnis weiter, wenn Alertmanager danach ausfällt', async () => {
		const am = await alertmanager();
		const { id } = await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await stummschaltungen();
		await aufheben(id);
		am.aus = true;
		await stand_uebernehmen('schluessel:app', stand());
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});

	it.each([['mit', true], ['ohne', false]])('auch nicht, wenn eine Liste von davor erst danach ankommt, %s Ausfall', async (_, ausfall) => {
		const am = await alertmanager();
		const { id } = await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		am.nach_dem_zaehlen = () => aufheben(id);
		expect((await stummschaltungen()).filter((s) => s.status.state === 'active')).toEqual([]);
		am.aus = ausfall;
		await stand_uebernehmen('schluessel:app', stand());
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});

	it('auch keine, nach der jemand fragte, während das Aufheben noch lief', async () => {
		const am = await alertmanager();
		const { id } = await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		let aufgehoben = () => {};
		const danach = new Promise<void>((f) => (aufgehoben = f));
		let alte: ReturnType<typeof stummschaltungen>;
		am.vor_dem_aufheben = () =>
			new Promise<void>((steht_fest) => {
				am.nach_dem_zaehlen = () => (steht_fest(), danach);
				alte = stummschaltungen();
			});
		await aufheben(id);
		aufgehoben();
		expect((await alte!).filter((s) => s.status.state === 'active')).toEqual([]);
	});

	it('und was Vink vor Stunden zuletzt gelesen hat, auch nicht: lieber einmal zu viel', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00Z') });
		const am = await alertmanager();
		await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date('2026-12-21T10:00:00Z'), 'anna');
		await stummschaltungen();
		am.aus = true;
		vi.setSystemTime(new Date('2026-12-20T14:00:00Z'));
		await stand_uebernehmen('schluessel:app', stand());
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});

	it('startet Vink neu, während Alertmanager weg ist, schweigt danach nichts für immer', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00Z') });
		const am = await alertmanager();
		am.aus = true;
		// So stand er vor dem Neustart da. Wie lange die Schaltung gilt, weiß nur Alertmanager.
		await db.insert(alarm).values({ fingerabdruck: 'f', name: 'A', schwere: 'critical', zustand: 'feuert', unterdrueckt: true, beginn: new Date(), labels: { alertname: 'A', host: 'nas' }, annotationen: {}, absender: 'schluessel:app' });
		for (let m = 0; m <= 8; m++) {
			vi.setSystemTime(new Date(Date.parse('2026-12-20T10:00:00Z') + m * 60_000));
			await takt();
			// Kommen beide zugleich hoch, hat Alertmanager ein paar Minuten.
			if (m === 5) expect(gemeldet()).toEqual([]);
		}
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});

	it.each(['CRITICAL', 'Page', ' critical '])('eine Wartung „außer Kritischem“ lässt auch „%s“ laut, obwohl das bis dahin niemand schrieb', async (severity) => {
		await wartung_beginnen({ bis: new Date(Date.now() + 3600_000), von: 'anna' });
		// Alertmanager entscheidet nur nach den Abgleichern.
		expect((await stummschaltungen()).map((s) => passt(s.matchers, { alertname: 'A', severity }))).toEqual([false]);
		await stand_uebernehmen('schluessel:app', stand('leise'));
		await stand_uebernehmen('schluessel:andere', stand('laut', severity));
		expect(gemeldet()).toEqual(['firing A: f:laut']);
	});

	it.each([['Grafana', '1'], ['einen Alertmanager, den Vink nicht abgleicht', '4']])('Vinks eigene Schaltungen gelten auch für %s', async (_, version) => {
		const melden = (...a: object[]) => webhook(a, { version, absender: 'schluessel:x' });
		const { id } = await alarm_stummschalten({ name: 'PlatteFastVoll', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await melden(roh({ host: 'a' }));
		await melden(roh({ host: 'a', status: 'resolved' }));
		await melden(roh({ host: 'b' }));
		expect(gemeldet()).toEqual([]);
		await aufheben(id);
		await takt();
		// Und zu dem, was still kam und ging, kommt auch danach keine Entwarnung.
		await melden(roh({ host: 'a', status: 'resolved' }));
		expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:b']);
	});

	it('wird ein gemeldeter Alarm stummgeschaltet, bleibt auch sein Ende still', async () => {
		await stand_uebernehmen('schluessel:app', stand());
		await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await takt();
		await stand_uebernehmen('schluessel:app', []);
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});

	it('bleibt vom Eingang nur Behobenes übrig, geht es auch als behoben weiter', async () => {
		await grafana(roh({ host: 'a' }), roh({ host: 'b' }));
		const a = (await aktive()).find((x) => x.labels.host === 'a')!;
		await alarm_stummschalten(a, 'dieser', new Date(Date.now() + 3600_000), 'anna');
		await grafana(roh({ host: 'a' }), roh({ host: 'b', status: 'resolved' }));
		expect(gemeldet().at(-1)).toBe('resolved PlatteFastVoll: r:b');
	});

	it('„Aufheben“ meldet, was solange stumm war, genau einmal', async () => {
		const { id } = await alarm_stummschalten({ name: 'A', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await stand_uebernehmen('schluessel:app', stand());
		await aufheben(id);
		await Promise.all([takt(), takt(), stand_uebernehmen('schluessel:app', stand())]);
		expect(gemeldet()).toEqual(['firing A: f:nas']);
		expect(await db.select().from(alarm).where(eq(alarm.unterdrueckt, true))).toHaveLength(0);
	});
});

describe('Zweimal getippt, oder zwei zugleich', () => {
	const in_1h = () => new Date(Date.now() + 3600_000);

	const laufen = async () => (await stummschaltungen()).filter((s) => s.status.state === 'active');

	const a = { name: 'A', labels: { alertname: 'A', host: 'nas' } };
	const kurz = async () => (await laufen()).map((s) => [s.createdBy, s.endsAt]);
	const grund = (p: Promise<unknown>) => p.then(() => 'ging', (f: Error) => f.message);

	it.each([['ohne', false], ['mit', true]])('kommt „bis 15 Uhr“ zweimal an, ist es einmal verlängert, und eine aufgehobene lebt nicht wieder auf, %s Alertmanager', async (_, mit) => {
		if (mit) await alertmanager();
		const { id, bis } = await alarm_stummschalten(a, 'dieser', in_1h(), 'anna');
		const spaeter = new Date(bis.getTime() + 3600_000);
		const enden = await Promise.all([1, 2].map(() => verlaengern(id, spaeter)));
		expect(enden[0]).toEqual(spaeter);
		expect(await kurz()).toEqual([['anna', spaeter.toISOString()]]);
		// Kürzer wird sie dadurch auch nicht.
		const [{ id: jetzige }] = await laufen();
		expect(await verlaengern(jetzige, bis)).toEqual(spaeter);
		await aufheben(jetzige);
		expect(await verlaengern(jetzige, new Date(spaeter.getTime() + 3600_000))).toBeNull();
		expect(await laufen()).toEqual([]);
	});

	it.each([['ohne', false], ['mit', true]])('wischen zwei zugleich, hat nur einer etwas geändert, und nur der kann es zurücknehmen, %s Alertmanager', async (_, mit) => {
		if (mit) await alertmanager();
		await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'nas' } }] }));
		const [alarm] = await aktive();
		const [anna, ben] = await Promise.all(['anna', 'ben'].map((wer) => alarm_stummschalten(alarm, 'dieser', in_1h(), wer)));
		expect([anna.neu, ben.neu, ben.id === anna.id]).toEqual([true, false, true]);
		await takt();
		expect(await zahl_aktiv()).toMatchObject({ laut: 0 });
		expect(await aufheben(anna.id, anna.bis)).toBe(true);
		await takt();
		expect(await zahl_aktiv()).toMatchObject({ laut: 1 });
		// Alle seiner Art ist etwas anderes.
		expect([(await alarm_stummschalten(alarm, 'dieser', in_1h(), 'anna')).neu, (await alarm_stummschalten(alarm, 'alle', in_1h(), 'anna')).neu]).toEqual([true, true]);
	});

	it.each([['ohne', false], ['mit', true]])('hat Ben ihn schon für einen Tag stummgeschaltet, ändert Annas Stunde nichts, %s Alertmanager', async (_, mit) => {
		if (mit) await alertmanager();
		const tag = new Date(Date.now() + 86_400_000);
		const ben = await alarm_stummschalten(a, 'dieser', tag, 'ben');
		expect(await alarm_stummschalten(a, 'dieser', in_1h(), 'anna')).toEqual({ id: ben.id, bis: tag, neu: false });
		expect(await kurz()).toEqual([['ben', tag.toISOString()]]);
		// Länger geht: Bens bleibt daneben stehen.
		const woche = new Date(Date.now() + 7 * 86_400_000);
		expect(await alarm_stummschalten(a, 'dieser', woche, 'anna')).toMatchObject({ bis: woche, neu: true });
		expect(await laufen()).toHaveLength(2);
	});

	it('steht im Hinweis nur dann „Rückgängig“, wenn der Wisch etwas geändert hat', async () => {
		await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'nas' } }] }));
		const [alarm] = await aktive();
		const wischen = async () => {
			const body = new FormData();
			body.set('id', String(alarm.id));
			return aktiv_aktionen.stumm({ request: new Request('https://vink.test/', { method: 'POST', body }), locals: {} } as never);
		};
		expect(await wischen()).toMatchObject({ stumm_id: expect.any(String) });
		expect(await wischen()).toMatchObject({ stumm_id: null, bis: expect.any(String) });
	});

	it.each([['ohne', false], ['mit', true]])('„Rückgängig“ nimmt nur zurück, was noch so ist, wie man es selbst gesetzt hat, %s Alertmanager', async (_, mit) => {
		if (mit) await alertmanager();
		const { id, bis } = await alarm_stummschalten(a, 'dieser', in_1h(), 'anna');
		const spaeter = new Date(bis.getTime() + 3600_000);
		await verlaengern(id, spaeter); // Ben
		expect(await aufheben(id, bis)).toBe(false);
		expect(await kurz()).toEqual([['anna', spaeter.toISOString()]]);
		const form = new FormData();
		form.set('id', id);
		form.set('bis', bis.toISOString());
		expect(await grund(zuruecknehmen(form))).toBe('Das hat inzwischen jemand geändert.');
	});

	it('ein Wisch, der lange unterwegs war, schaltet nicht den nächsten Brand stumm', async () => {
		const brennt = () => stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'nas' } }] }));
		await brennt();
		const [voriger] = await aktive();
		await stand_uebernehmen('schluessel:app', []);
		await brennt();
		expect(await grund(alarm_stummschalten(voriger, 'dieser', in_1h(), 'anna'))).toBe('Dieser Alarm ist schon behoben.');
		expect(await grund(alarm_stummschalten({ ...voriger, id: 4711 }, 'dieser', in_1h(), 'anna'))).toBe('Dieser Alarm ist schon behoben.');
		expect([await laufen(), await zahl_aktiv()]).toEqual([[], { alle: 1, laut: 1, kritisch: 0 }]);
	});

	describe('trifft der Tipp nur das Mal, das jemand vor sich hatte', () => {
		const dieser = (z: Alarm) => alarm_stummschalten(z, 'dieser', in_1h(), 'anna');

		it('feuert es in Alertmanager schon ein neues Mal, weiß es Vink aber noch nicht', async () => {
			const am = await alertmanager();
			am.alarme = [aktiv()];
			await abgleichen();
			const [voriger] = await aktive();
			am.alarme = [aktiv({ seit: '2026-12-20T10:05:05Z' })];
			expect(await grund(dieser(voriger))).toBe('Dieser Alarm ist schon behoben.');
			expect(am.stumm).toEqual([]);
			// Und die Seite erfährt gleich, was jetzt gilt.
			await vi.waitFor(async () => expect(await zustaende()).toEqual(['nas behoben', 'nas feuert']));
			expect((await dieser((await aktive())[0])).neu).toBe(true);
		});

		it('nennt eine zweite Quelle einen früheren Beginn, ist es dasselbe', async () => {
			const am = await alertmanager();
			am.alarme = [aktiv()];
			await abgleichen();
			am.alarme = [aktiv({ seit: '2026-12-20T09:59:00Z' })];
			expect((await dieser((await aktive())[0])).neu).toBe(true);
		});

		it('ist unklar, ob er noch feuert, geschieht nichts', async () => {
			const am = await alertmanager();
			am.alarme = [aktiv()];
			await abgleichen();
			const [a] = await aktive();
			am.antwort = (_, s) => s.writeHead(503).end();
			expect(await grund(dieser(a))).toMatch(/503/);
			am.antwort = null;
			// Eben neu gestartet, kennt er ihn noch nicht wieder.
			am.alarme = [];
			am.seit = new Date().toISOString();
			await abgleichen();
			expect(await grund(dieser(a))).toBe('Alertmanager ist erst seit Kurzem da und kennt diesen Alarm noch nicht.');
			expect([am.stumm, await zustaende()]).toEqual([[], ['nas feuert']]);
		});

		it('meldet ein Absender ihn mit demselben Beginn wieder, ist es dieselbe Zeile, aber ein anderes Mal', async () => {
			const an = () => stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'nas' }, startsAt: '2026-12-20T10:00:00Z' }] }));
			await an();
			const [voriger] = await aktive();
			await stand_uebernehmen('schluessel:app', []);
			await an();
			const [jetzt] = await aktive();
			expect([jetzt.id, voriger.mal, jetzt.mal]).toEqual([voriger.id, 1, 2]);
			expect(await grund(dieser(voriger))).toBe('Dieser Alarm ist schon behoben.');

			const formular = (mehr: Record<string, string>) => {
				const body = new FormData();
				for (const [k, v] of Object.entries({ id: String(jetzt.id), dauer: '1h', ...mehr })) body.set(k, v);
				return { params: { id: String(jetzt.id) }, request: new Request('https://vink.test/', { method: 'POST', body }), locals: {} } as never;
			};
			// Eine Seite von vor dem Update nennt kein Mal, dann ist das erste gemeint.
			for (const mehr of [{}, { mal: '1' }] as Record<string, string>[]) {
				expect(await aktiv_aktionen.stumm(formular(mehr))).toMatchObject({ status: 409 });
				expect(await alarm_aktionen.stummschalten(formular(mehr))).toMatchObject({ status: 409 });
				expect(await alarm_aktionen.beenden(formular(mehr))).toMatchObject({ status: 404 });
			}
			expect([await laufen(), await zahl_aktiv()]).toEqual([[], { alle: 1, laut: 1, kritisch: 0 }]);
			expect(await aktiv_aktionen.stumm(formular({ mal: '2' }))).toMatchObject({ stumm_id: expect.any(String) });
			expect(await alarm_aktionen.beenden(formular({ mal: '2' }))).toMatchObject({ erledigt: 'beendet' });
		});
	});

	describe('Reißt die Verbindung zu Alertmanager', () => {
		const UNKLAR = 'Alertmanager antwortet nicht. Ob es geklappt hat, ist unklar.';

		it('nachdem er es getan hat, gilt es: stumm, verlängert, aufgehoben', async () => {
			const am = await alertmanager();
			am.reisst = 'POST';
			const { id, bis } = await alarm_stummschalten(a, 'dieser', in_1h(), 'anna');
			expect((await laufen()).map((s) => s.id)).toEqual([id]);
			am.reisst = 'POST';
			const spaeter = new Date(bis.getTime() + 3600_000);
			expect(await verlaengern(id, spaeter)).toEqual(spaeter);
			const [{ id: jetzige, endsAt }] = await laufen();
			expect(endsAt).toBe(spaeter.toISOString());
			am.reisst = 'DELETE';
			expect(await aufheben(jetzige)).toBe(true);
			expect(await laufen()).toEqual([]);
		});

		it('bestätigt er ohne Kennung, steht sie in seiner Liste', async () => {
			const am = await alertmanager();
			am.ohne_antwort = true;
			const { id } = await alarm_stummschalten(a, 'dieser', in_1h(), 'anna');
			expect((await laufen()).map((s) => s.id)).toEqual([id]);
		});

		it('ist er danach ganz weg oder steht es noch nicht in der Liste, ist es unklar, nie „nicht angenommen“', async () => {
			const am = await alertmanager();
			[am.reisst, am.danach_aus] = ['POST', true];
			expect(await grund(alarm_stummschalten(a, 'dieser', in_1h(), 'anna'))).toBe(UNKLAR);
			[am.aus, am.danach_aus] = [false, false];
			const [{ id }] = await laufen();
			am.verpasst = 'DELETE';
			expect(await grund(aufheben(id))).toBe(UNKLAR);
			am.verpasst = 'POST';
			expect(await grund(alarm_stummschalten({ ...a, name: 'B' }, 'alle', in_1h(), 'anna'))).toBe(UNKLAR);
		});

		it('verliert ein Proxy dazwischen die Geduld, ist das kein Nein', async () => {
			const am = await alertmanager();
			am.zu_lange = true;
			const { id } = await alarm_stummschalten(a, 'dieser', in_1h(), 'anna');
			expect((await laufen()).map((s) => s.id)).toEqual([id]);
		});

		describe('und die Schaltung taucht erst später auf', () => {
			/** Ein Brand, den Anna wegwischt, ohne dass Alertmanager antwortet. `in_s` geht so viele Sekunden weiter und tut, was der Takt täte. */
			async function unklar() {
				vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T12:00:00Z') });
				const am = await alertmanager();
				am.alarme = [aktiv()];
				await abgleichen();
				const [brand] = await aktive();
				const wischen = (dauer_h = 1) => alarm_stummschalten(brand, 'dieser', new Date(Date.now() + dauer_h * 3600_000), 'anna');
				am.haengt = true;
				expect(await grund(wischen())).toBe(UNKLAR);
				const in_s = async (s: number) => {
					vi.setSystemTime(Date.now() + s * 1000);
					// Alertmanager sagt an jedem Alarm, ob er stumm ist.
					am.alarme = [aktiv({}, (await laufen()).length ? 'suppressed' : 'active')];
					const dran = await nachsehen();
					if (dran) await nachziehen();
					return dran;
				};
				return { am, wischen, in_s };
			}

			it('antwortet Alertmanager auch beim Nachsehen nicht, geht es beim nächsten Mal weiter', async () => {
				const { am, wischen, in_s } = await unklar();
				vi.setSystemTime(Date.now() + 12_000);
				const zweite = await wischen();
				am.ankommen();
				am.aus = true;
				vi.setSystemTime(Date.now() + 1000);
				expect(await nachsehen()).toBe(true);
				am.aus = false;
				await in_s(1);
				expect((await laufen()).map((s) => s.id)).toEqual([zweite.id]);
			});

			it('sieht Vink nach etwa 1, 3, 10 und 30 Sekunden nach, dann nicht mehr', async () => {
				const { in_s } = await unklar();
				const dran = [];
				for (let s = 1; s <= 60; s++) if (await in_s(1)) dran.push(s);
				expect(dran).toEqual([1, 3, 10, 30]);
			});

			it('steht der Alarm dann stumm da, und die offenen Seiten erfahren es', async () => {
				const { am, in_s } = await unklar();
				await in_s(1);
				expect(await zahl_aktiv()).toMatchObject({ laut: 1 });
				const vorher = stand().nummer;
				am.ankommen();
				await in_s(2);
				expect([await zahl_aktiv(), stand().nummer > vorher]).toEqual([{ alle: 1, laut: 0, kritisch: 0 }, true]);
				expect(await laufen()).toHaveLength(1);
			});

			it.each([['vor', true, 12], ['gleich vor', true, 4], ['nach', false, 12]])('wischt Anna noch einmal, bleibt eine übrig, auch wenn die erste %s dem zweiten Wisch auftaucht, und „Rückgängig“ nimmt alles zurück', async (_, davor, nach_s) => {
				const { am, wischen, in_s } = await unklar();
				await in_s(1);
				if (davor) am.ankommen();
				vi.setSystemTime(Date.now() + nach_s * 1000);
				const zweite = await wischen(davor ? 1 : 4);
				expect(zweite.neu).toBe(true);
				// Sofort, nicht erst beim nächsten Nachsehen: „Rückgängig“ steht schon da.
				expect(await laufen()).toHaveLength(1);
				if (!davor) am.ankommen();
				await in_s(1);
				expect((await laufen()).map((s) => [s.id, s.endsAt])).toEqual([[zweite.id, zweite.bis.toISOString()]]);
				expect(await aufheben(zweite.id, zweite.bis)).toBe(true);
				await in_s(20);
				expect([await laufen(), await zahl_aktiv()]).toEqual([[], { alle: 1, laut: 1, kritisch: 0 }]);
			});

			it('und das geschieht von selbst', async () => {
				const { am, in_s } = await unklar();
				await in_s(1);
				am.ankommen();
				am.alarme = [aktiv({}, 'suppressed')];
				vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: Date.now() + 1000 });
				starten();
				const laut = async () => (await zahl_aktiv()).laut;
				// Der erste Abgleich nach dem Start zählt nicht, um den geht es nicht.
				await vi.advanceTimersByTimeAsync(100);
				for (let i = 0; i < 300 && (await laut()); i++) await new Promise((f) => setImmediate(f));
				await db.update(alarm).set({ unterdrueckt: false });
				await vi.advanceTimersByTimeAsync(1000);
				for (let i = 0; i < 300 && (await laut()); i++) await new Promise((f) => setImmediate(f));
				expect(await laut()).toBe(0);
				await stoppen();
			});

			it('und ist eine Planung daran gescheitert, bleibt davon kein halber Rest', async () => {
				vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T12:00:00Z') });
				const am = await alertmanager();
				await bereich_sichern(null, { name: 'Keller', gruppen: [], label: { name: 'raum', wert: 'keller' } });
				await bereich_sichern(null, { name: 'Dach', gruppen: [], label: { name: 'raum', wert: 'dach' } });
				const bereiche = (await umfeld_holen()).bereiche.map((b) => b.schluessel);
				const body = new FormData();
				const felder = { anlass: 'Umbau', ab: new Date(Date.now() + 1000).toISOString(), bis: new Date(Date.now() + 7200_000).toISOString(), bereiche: bereiche.join(','), kritisch: '1' };
				for (const [k, v] of Object.entries(felder)) body.set(k, v);
				// Der erste Teil gelingt, der zweite bleibt unklar.
				am.beim_zaehlen = async () => void (am.beim_zaehlen = async () => void (am.haengt = true));
				expect(await stumm_aktionen.planen({ request: new Request('https://vink.test/', { method: 'POST', body }), locals: {} } as never)).toMatchObject({ status: 503, data: { fehler: UNKLAR } });
				expect(am.stumm).toHaveLength(1);
				am.ankommen();
				expect(am.stumm).toHaveLength(2);
				vi.setSystemTime(Date.now() + 1000);
				await nachsehen();
				expect(await laufen()).toEqual([]);
			});
		});

		it('nimmt er gar keine an, wurde auch nichts geschickt, und lehnt er ab, ist es ein Nein', async () => {
			const am = await alertmanager();
			const { id } = await alarm_stummschalten(a, 'dieser', in_1h(), 'anna');
			am.nein = true;
			expect(await grund(verlaengern(id, new Date(Date.now() + 7200_000)))).toMatch(/400/);
			const geschlossen = await gegenstelle(() => undefined);
			await geschlossen.zu();
			// Die Liste liest Vink noch, dann ist er weg.
			am.beim_zaehlen = async () => {
				await db.update(verbindung).set({ url: geschlossen.url });
				verbindungen_vergessen('alertmanager');
			};
			expect(await grund(aufheben(id))).toMatch(/ECONNREFUSED/);
		});
	});

	describe('Auf der Seite „Stumm“', () => {
		const schicken = async (was: keyof typeof stumm_aktionen, felder: Record<string, string>) => {
			const body = new FormData();
			for (const [k, v] of Object.entries(felder)) body.set(k, v);
			return (await stumm_aktionen[was]({ request: new Request('https://vink.test/', { method: 'POST', body }), locals: {} } as never)) as { ids: string; bis: string; noch_stumm?: boolean; status?: number; data?: { fehler: string } };
		};
		const seite = async () => ((await stumm_laden({ depends: () => {}, locals: {} } as never)) as { schaltungen: { ids: string[]; titel: string; bis: string; beginn: string }[] }).schaltungen;
		const in_h = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
		const raeume = async (n: number) => {
			for (let i = 1; i <= n; i++) await bereich_sichern(null, { name: `Haus ${i}`, gruppen: [], label: { name: 'raum', wert: `h${i}` } });
			return (await umfeld_holen()).bereiche.map((b) => b.schluessel).join(',');
		};
		const offene = async () => (await stummschaltungen()).filter((s) => s.status.state !== 'expired');

		it.each([['ohne', false], ['mit', true]])('ist eine geplante Wartung aus zehn Teilen ganz abgesagt, ganz wieder da und ganz verlängert, auch wenn die Seite nur einen Teil kennt, %s Alertmanager', async (_, mit) => {
			if (mit) await alertmanager();
			const plan = { anlass: 'Stromausfall', ab: in_h(1), bis: in_h(2), bereiche: await raeume(10), kritisch: '1' };
			await schicken('planen', plan);
			const [zeile] = await seite();
			expect([zeile.ids.length, (await offene()).length]).toEqual([10, 10]);
			const { ids } = await schicken('aufheben', { id: zeile.ids[3] });
			expect([ids.split(',').length, await offene()]).toEqual([10, []]);
			await schicken('wiederherstellen', { id: ids, bis: zeile.bis, ab: zeile.beginn });
			const [wieder] = await seite();
			expect([wieder.titel, wieder.ids.length, wieder.beginn]).toEqual(['Stromausfall', 10, zeile.beginn]);
			await schicken('verlaengern', { id: wieder.ids[9], bis: in_h(5) });
			expect(new Set((await offene()).map((s) => Math.round((Date.parse(s.endsAt) - Date.now()) / 60_000)))).toEqual(new Set([300]));
		});

		it('lässt sich eine Wartung auch aufheben, wenn beim Verlängern nicht jeder Teil mitkam', async () => {
			await schicken('planen', { anlass: 'Umbau', ab: in_h(1), bis: in_h(2), bereiche: await raeume(3), kritisch: '1' });
			const teil = (await offene())[1];
			await verlaengern(teil.id, new Date(in_h(5)));
			const [zeile] = await seite();
			expect((await schicken('aufheben', { id: zeile.ids.join(','), erwartet: zeile.bis })).ids.split(',')).toHaveLength(3);
			expect(await offene()).toEqual([]);
		});

		it('scheitert beim Absagen ein Teil, sind die anderen trotzdem weg, und die Absage gilt nicht als gelungen', async () => {
			const am = await alertmanager();
			await schicken('planen', { anlass: 'Umbau', ab: in_h(1), bis: in_h(2), bereiche: await raeume(3), kritisch: '1' });
			const [zeile] = await seite();
			let mal = 0;
			am.vor_dem_aufheben = async () => void (++mal === 2 && (am.reisst = 'DELETE'), (am.vergisst = mal === 2));
			expect(await schicken('aufheben', { id: zeile.ids.join(',') })).toMatchObject({ status: 503 });
			expect(await offene()).toHaveLength(1);
			// Die Zeile steht noch da, und noch einmal geht.
			expect((await schicken('aufheben', { id: (await seite())[0].ids.join(',') })).ids).toMatch(/^[0-9a-f-]{36}$/);
		});

		it('gilt für eine Planung nur der Umfang, der im Blatt stand', async () => {
			const [garage] = (await raeume(1), await eigene_bereiche());
			const umfeld = await umfeld_holen();
			const umfang = { alle: false, bereiche: umfeld.bereiche.map((b) => b.schluessel), kritisch: true };
			const plan = { anlass: 'Kabel', ab: in_h(1), bis: in_h(2), bereiche: umfang.bereiche.join(','), kritisch: '1', trifft: trifft_text(abgleicher_fuer(umfang, umfeld)) };
			await bereich_sichern(Number(garage.schluessel), { name: 'Wohnhaus', gruppen: [], label: { name: 'raum', wert: 'wohnhaus' } });
			expect(await schicken('planen', plan)).toMatchObject({ status: 409, data: { fehler: 'Die Bereiche haben sich inzwischen geändert. Bitte noch einmal ansehen.' } });
			expect(await offene()).toEqual([]);
			// Mit dem, was jetzt gilt, geht es, und eine ältere Seite nennt keinen Umfang.
			expect((await schicken('planen', { ...plan, trifft: trifft_text(abgleicher_fuer(umfang, await umfeld_holen())) })).ids).toBeTruthy();
			expect((await schicken('planen', { ...plan, trifft: '' })).status).toBe(409);
			const { trifft: _, ...aeltere } = plan;
			expect((await schicken('planen', aeltere)).ids).toBeTruthy();
		});

		describe('heißt es nur dann „meldet sich wieder“, wenn nichts anderes mehr greift', () => {
			const brand = { alertname: 'Brand', raum: 'keller' };
			const an = (labels: Record<string, string>, von: string, h: number, kommentar = 'Vink: Brand') =>
				stummschalten({ abgleicher: Object.entries(labels).map(([name, value]) => ({ name, value, isRegex: false })), bis: new Date(in_h(h)), von, kommentar });
			const feuern = (...l: Record<string, string>[]) => stand_uebernehmen('schluessel:app', stand_lesen({ alarme: l.map((labels) => ({ labels })) }));
			const heben = async (id: string) => (await schicken('aufheben', { id })).noch_stumm;

			it.each([['feuert er', true], ['feuert gerade nichts', false]])('hat Ben ihn auch stummgeschaltet, erst nach dessen Schaltung: %s', async (_, feuert) => {
				if (feuert) await feuern(brand);
				const anna = await an(brand, 'anna', 1);
				const ben = await an({ alertname: 'Brand' }, 'ben', 24, 'Vink: alle Brand');
				expect(await heben(anna.id)).toBe(true);
				expect(await heben(ben.id)).toBe(false);
			});

			it('nach einer Wartung, solange etwas davon noch eigens stumm ist', async () => {
				await feuern(brand, { alertname: 'Pumpe' });
				await an(brand, 'ben', 24);
				const { id } = await wartung_beginnen({ bis: new Date(in_h(1)), von: 'anna', dazu: true });
				expect(await heben(id)).toBe(true);
			});

			it('zählt keine, die ihn nicht trifft oder noch nicht begonnen hat', async () => {
				await feuern(brand, { alertname: 'Pumpe' });
				const anna = await an(brand, 'anna', 1);
				await an({ alertname: 'Pumpe' }, 'ben', 24, 'Vink: Pumpe');
				await schicken('planen', { anlass: 'Morgen', ab: in_h(20), bis: in_h(22), alle: '1', kritisch: '1' });
				expect(await heben(anna.id)).toBe(false);
			});

			it('hält Alertmanager ihn aus einem anderen Grund zurück, auch nicht', async () => {
				const am = await alertmanager();
				am.alarme = [aktiv({}, 'suppressed')];
				await abgleichen();
				const anna = await an({ alertname: 'PlatteFastVoll' }, 'anna', 1);
				expect(await heben(anna.id)).toBe(true);
			});
		});
	});

	it('„Wartung jetzt“ zweimal ist eine Wartung', async () => {
		await Promise.all([1, 2].map(() => wartung_beginnen({ bis: in_1h(), von: 'anna', dazu: true })));
		expect((await stummschaltungen()).filter((s) => s.status.state === 'active')).toHaveLength(1);
	});

	it.each([['nacheinander', false], ['zugleich', true]])('schickt Home Assistant „Wartung“ zweimal, %s, läuft danach genau eine', async (_, zugleich) => {
		const beginnen = () => wartung_beginnen({ bis: in_1h(), von: 'Home Assistant' });
		if (zugleich) await Promise.all([beginnen(), beginnen()]);
		else for (let i = 0; i < 2; i++) await beginnen();
		expect((await stummschaltungen()).filter((s) => s.status.state === 'active')).toHaveLength(1);
		// Eine kürzere löst sie ab.
		await wartung_beginnen({ bis: new Date(Date.now() + 600_000), von: 'Home Assistant' });
		expect((await stummschaltungen()).filter((s) => s.status.state === 'active').map((s) => Date.parse(s.endsAt) < Date.now() + 700_000)).toEqual([true]);
	});

	it('zweimal „Sichern“ legt einen Bereich an, keinen zweiten, leeren', async () => {
		await Promise.all([1, 2].map(() => bereich_sichern(null, { name: 'Technik', gruppen: ['server'], label: null })));
		expect((await eigene_bereiche()).map((b) => [b.name, b.gruppen])).toEqual([['Technik', ['server']]]);
	});

	it('„Batterie gewechselt“ auf zwei Handys zugleich trägt einen Wechsel ein', async () => {
		const p = await falsches_pleje();
		zu.push(p.zu);
		await pleje_verbinden({ url: p.url, schluessel: SCHLUESSEL, melden: false }, 'https://vink.example.net');
		await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'BatterieSchwach', instanz: MELDER } }] }));
		const [a] = await aktive();
		// Wie das echte Pleje: Nach dem Eintragen steht der Tag an der Batterie.
		const echt = p.welt.batterien;
		Object.defineProperty(p.welt, 'batterien', {
			get: () => (p.anfragen.some((x) => x.pfad.endsWith('/gewechselt')) ? echt.map((b) => ({ ...b, gewechselt_am: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date()) })) : echt)
		});
		const e = await Promise.allSettled([1, 2].map(() => am_alarm_erledigen(a, 'gewechselt', 'anna')));
		expect(e.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
		expect((e.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
		expect(p.anfragen.filter((x) => x.pfad.endsWith('/gewechselt'))).toHaveLength(1);
	});
});

it('fällt die Datenbank aus, während Vink nebenbei die Batterien auffrischt, läuft es weiter', async () => {
	const p = await falsches_pleje();
	zu.push(p.zu);
	await pleje_verbinden({ url: p.url, schluessel: SCHLUESSEL, melden: false }, 'https://vink.example.net');
	await batterien_bereithalten();
	expect(await batterien()).toBeTruthy();
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
	const unbehandelt: unknown[] = [];
	const fangen = (f: unknown) => void unbehandelt.push(f);
	process.on('unhandledRejection', fangen);
	// Die erste Frage nach der Verbindung gelingt noch, die zweite nicht mehr.
	const echt = db.select.bind(db);
	let mal = 0;
	const s = vi.spyOn(db, 'select').mockImplementation(((...a: []) => {
		if (++mal > 1) throw new Error('Connection terminated');
		return echt(...a);
	}) as typeof db.select);
	expect(await batterie_zusaetze([{ labels: { alertname: 'BatterieSchwach', instanz: MELDER } }], 1500)).toEqual(['AAA × 2, keine im Vorrat']);
	await new Promise((f) => setTimeout(f, 30));
	s.mockRestore();
	process.off('unhandledRejection', fangen);
	expect(unbehandelt).toEqual([]);
});
