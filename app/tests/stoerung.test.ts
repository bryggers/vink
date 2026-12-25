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
import { abgleich_stand, abgleichen, aktive, ruhe, zahl_aktiv, zahl_gilt } from '#lib/server/alarme';
import { absender_kennung, schluessel_anlegen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { bereich_sichern, eigene_bereiche } from '#lib/server/bereiche';
import { db } from '#lib/server/db';
import { alarm, stummschaltung, verbindung } from '#lib/server/db/schema';
import { stand_lesen, stand_uebernehmen, takt, webhook_annehmen } from '#lib/server/eingang';
import { am_alarm_erledigen } from '#lib/server/erledigen';
import { batterie_zusaetze, batterien, batterien_bereithalten } from '#lib/server/pleje';
import { alarm_stummschalten, aufheben, stummschaltungen, verlaengern } from '#lib/server/stummschaltungen';
import { stand } from '#lib/server/live';
import { eingang_lesen, type AmEingang } from '#lib/server/text';
import { starten, stoppen } from '#lib/server/takt';
import { trennen, verbindungen_vergessen } from '#lib/server/verbindungen';
import { wartung_beginnen, zuruecknehmen } from '#lib/server/wartung';
import { pleje_verbinden } from '#lib/server/verbund';
import { load as rahmen_laden } from '../src/routes/+layout.server';
import { actions as aktiv_aktionen, load as aktiv_laden } from '../src/routes/aktiv/+page.server';
import { falsches_pleje, MELDER, SCHLUESSEL } from './falsches_pleje';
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
		/** Einmal: Die Verbindung reißt, bevor er etwas tut. */
		verpasst: null as 'POST' | 'DELETE' | null,
		/** Einmal: Er lehnt ab. */
		nein: false,
		/** Einmal: Er legt sie an und antwortet mit nichts. */
		ohne_antwort: false,
		/** Läuft, während er die Schaltungen aufzählt. */
		beim_zaehlen: null as (() => Promise<unknown>) | null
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
			// Wie das Original: Ändern beendet die alte und legt eine neue an.
			const neu = JSON.parse(koerper);
			const alte = am.stumm.find((x) => x.id === neu.id);
			if (alte) alte.endsAt = new Date().toISOString();
			am.stumm.push({ ...neu, id });
			if (am.ohne_antwort) return (am.ohne_antwort = false), void s.writeHead(200, { 'content-type': 'application/json' }).end();
			return json({ silenceID: id });
		}
		const f = am.beim_zaehlen;
		am.beim_zaehlen = null;
		await f?.();
		const jetzt = new Date().toISOString();
		const mit = (x: Record<string, unknown>) => ({ ...x, status: { state: (x.endsAt as string) <= jetzt ? 'expired' : 'active' } });
		const eine = am.stumm.find((x) => q.url!.endsWith(`/silence/${x.id}`));
		if (eine && q.method === 'DELETE') return (eine.endsAt = jetzt), json({});
		return json(eine ? mit(eine) : am.stumm.map(mit));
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
		am.seit = new Date(Date.now() - 11 * 60_000).toISOString();
		am.alarme = [];
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 1 });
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

	it('nach dem Start fragt Vink sofort, und bald noch einmal, wenn Alertmanager gerade erst mitstartet', async () => {
		const am = await alertmanager();
		am.aus = true;
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const bis = async (da: () => boolean) => {
			for (let i = 0; i < 5000 && !da(); i++) await new Promise((f) => setImmediate(f));
			return da();
		};
		starten();
		await vi.advanceTimersByTimeAsync(200);
		expect(await bis(() => abgleich_stand()?.ok === false)).toBe(true);
		am.aus = false;
		await vi.advanceTimersByTimeAsync(3000);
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
