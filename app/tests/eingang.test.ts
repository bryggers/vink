/**
 * Der Weg eines Alarms: Webhook von Alertmanager und Grafana, voller
 * Stand einer App, Stummschalten mit und ohne Alertmanager, Ersatzweg.
 * Zugestellt wird hier immer über den Ersatzweg (kein Gerät angemeldet);
 * was dort ankommt, ist, was gemeldet wurde.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { abgleichen, aktive, aufraeumen, eintragen, zahl_aktiv } from '#lib/server/alarme';
import { db } from '#lib/server/db';
import { alarm, meldung } from '#lib/server/db/schema';
import { stand_lesen, stand_uebernehmen, takt, webhook_annehmen } from '#lib/server/eingang';
import { alarm_stummschalten } from '#lib/server/alarm_stumm';
import { aufheben, stummschaltungen, verlaengern, wiederherstellen } from '#lib/server/stummschaltungen';
import { eingang_lesen, type AmEingang } from '#lib/server/text';
import { gegenstelle, leeren, verbinden } from './hilfe';

type Gegenstelle = Awaited<ReturnType<typeof gegenstelle>>;
let ersatz: Gegenstelle;
let offen: Gegenstelle[] = [];

beforeEach(async () => {
	await leeren();
	ersatz = await gegenstelle(() => ({ json: {} }));
	offen = [ersatz];
	await verbinden('ersatz', `${ersatz.url}/hook`);
});
afterEach(async () => {
	for (const g of offen) await g.zu();
});

/** Was über den Ersatzweg gemeldet wurde, kurz. */
const gemeldet = () =>
	ersatz.anfragen.map((a) => {
		const e = JSON.parse(a.koerper) as AmEingang;
		return `${e.status} ${e.groupLabels.alertname ?? '-'}: ${e.alerts.map((x) => `${x.status[0]}:${x.labels.host ?? '-'}`).join(' ')}`;
	});

const am_alarm = (host: string, status: 'firing' | 'resolved' = 'firing', mehr: Record<string, string> = {}, seit = '2026-12-20T10:00:00.123456789Z') => ({
	status,
	labels: { alertname: 'PlatteFastVoll', severity: 'warning', host, ...mehr },
	annotations: { summary: 'Platte fast voll', description: `${host} ist voll.` },
	startsAt: seit,
	endsAt: status === 'resolved' ? '2026-12-20T11:00:00Z' : '0001-01-01T00:00:00Z',
	generatorURL: 'http://vmalert:8880/vmalert/alert?group_id=1',
	fingerprint: `fp-${host}`
});

const webhook = (alerts: ReturnType<typeof am_alarm>[], mehr: Partial<AmEingang> = {}, absender = 'schluessel:x') => {
	const e: AmEingang = {
		version: '4',
		groupKey: '{}:{alertname="PlatteFastVoll"}',
		status: alerts.some((a) => a.status === 'firing') ? 'firing' : 'resolved',
		groupLabels: { alertname: alerts[0].labels.alertname },
		commonLabels: {},
		commonAnnotations: { summary: 'Platte fast voll' },
		alerts,
		...mehr
	};
	return webhook_annehmen(e, JSON.stringify(e), absender);
};

/** Alertmanager mit fester Liste und Stummschaltungen im Speicher. */
async function alertmanager(alarme: () => object[] = () => []) {
	const stumm = new Map<string, any>();
	const g = await gegenstelle((a) => {
		if (a.pfad.startsWith('/api/v2/alerts')) return { json: alarme() };
		if (a.pfad === '/api/v2/status') return { json: { uptime: '2026-12-01T00:00:00Z' } };
		if (a.pfad === '/api/v2/silences' && a.methode === 'GET') return { json: [...stumm.values()] };
		if (a.pfad === '/api/v2/silences') {
			const s = JSON.parse(a.koerper);
			const id = '00000000-0000-4000-8000-00000000000' + (stumm.size + 1);
			stumm.set(id, { ...s, id, status: { state: 'active' } });
			return { json: { silenceID: id } };
		}
		const id = a.pfad.split('/').at(-1)!;
		if (a.methode === 'DELETE') stumm.get(id).status.state = 'expired';
		return { json: stumm.get(id) };
	});
	offen.push(g);
	await verbinden('alertmanager', g.url);
	return { ...g, stumm };
}

describe('Webhook von Alertmanager', () => {
	it('trägt ein, meldet jeden Aufruf und beendet bei der Entwarnung', async () => {
		expect(await webhook([am_alarm('nas')])).toMatchObject({ ersatz: true, alarme: 1 });
		expect(await zahl_aktiv()).toMatchObject({ alle: 1, laut: 1 });
		await webhook([am_alarm('nas')]); // Erinnerung
		await webhook([am_alarm('nas', 'resolved')]);
		expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:nas', 'firing PlatteFastVoll: f:nas', 'resolved PlatteFastVoll: r:nas']);
		const [a] = await db.select().from(alarm);
		expect(a).toMatchObject({ zustand: 'behoben', absender: 'alertmanager', meldungen: 3, fingerabdruck: 'fp-nas' });
	});

	it('gibt den Körper unverändert an den Ersatzweg', async () => {
		const e = { version: '4', groupKey: 'k', status: 'firing', eigenes: 'bleibt', groupLabels: {}, commonLabels: {}, commonAnnotations: {}, alerts: [am_alarm('nas')] };
		await webhook_annehmen(e as unknown as AmEingang, JSON.stringify(e), 'x');
		expect(JSON.parse(ersatz.anfragen[0].koerper).eigenes).toBe('bleibt');
	});

	it('lässt Hilfsalarme wie Watchdog ganz weg', async () => {
		expect(await webhook([am_alarm('nas', 'firing', { alertname: 'Watchdog' })])).toMatchObject({ alarme: 0 });
		expect(await db.select().from(alarm)).toHaveLength(0);
		expect(gemeldet()).toEqual([]);
	});

	it('übernimmt still, was vor dem Umstieg lief und schon aus dem Abgleich bekannt war', async () => {
		const alt = am_alarm('nas', 'firing', {}, '2026-12-17T10:00:00Z');
		await alertmanager(() => [{ ...alt, status: { state: 'active' } }]);
		await abgleichen();
		expect(await webhook([alt])).toMatchObject({ still: true });
		expect(gemeldet()).toEqual([]);
		// Die nächste Erinnerung kommt normal.
		expect(await webhook([alt])).toMatchObject({ still: false, ersatz: true });
	});

	it('schreibt auf, wenn nichts zugestellt wurde', async () => {
		await leeren();
		expect(await webhook([am_alarm('nas')])).toMatchObject({ zugestellt: 0, ersatz: false });
		expect(await db.select().from(meldung)).toHaveLength(1);
	});
});

describe('Abgleich mit Alertmanager', () => {
	it('kennt Laufendes ohne Webhook und beendet, was dort fehlt', async () => {
		let liste = [{ ...am_alarm('nas'), status: { state: 'suppressed' } }, { ...am_alarm('usb'), status: { state: 'active' } }];
		await alertmanager(() => liste);
		expect(await abgleichen()).toEqual({ aktiv: 2, behoben: 0 });
		expect((await aktive()).map((a) => [a.labels.host, a.unterdrueckt])).toEqual([['usb', false], ['nas', true]]);
		liste = [liste[0]];
		expect(await abgleichen()).toEqual({ aktiv: 1, behoben: 1 });
		// Gemeldet hat Vink davon nichts, das macht Alertmanager über den Webhook.
		await takt();
		expect(gemeldet()).toEqual([]);
	});

	it('rührt Alarme anderer Absender nicht an', async () => {
		await stand_uebernehmen('schluessel:a', stand_lesen({ alarme: [{ labels: { alertname: 'BackupAlt', host: 'nas' } }] }));
		await alertmanager(() => []);
		expect(await abgleichen()).toEqual({ aktiv: 0, behoben: 0 });
		expect(await zahl_aktiv()).toMatchObject({ alle: 1 });
	});
});

describe('Grafana', () => {
	const grafana = (a: ReturnType<typeof am_alarm>[]) => webhook(a, { version: '1' }, 'schluessel:grafana');

	it('wird nicht mit Alertmanager abgeglichen', async () => {
		await alertmanager(() => []);
		await grafana([am_alarm('nas')]);
		await abgleichen();
		expect((await aktive())[0]).toMatchObject({ absender: 'schluessel:grafana', fingerabdruck: 'schluessel:grafana:fp-nas' });
		await grafana([am_alarm('nas', 'resolved')]);
		expect(await zahl_aktiv()).toMatchObject({ alle: 0 });
	});

	it('beachtet Stummschaltungen, die Grafana nicht kennt', async () => {
		await grafana([am_alarm('nas')]);
		const [a] = await aktive();
		await alarm_stummschalten(a, 'dieser', new Date(Date.now() + 3600_000), 'anna');
		expect(await grafana([am_alarm('nas')])).toMatchObject({ stumm: true });
		// Ein zweiter, lauter Alarm in derselben Gruppe meldet sich, der stumme steht nicht dabei.
		await grafana([am_alarm('nas'), am_alarm('usb')]);
		expect(gemeldet()).toEqual(['firing PlatteFastVoll: f:nas', 'firing PlatteFastVoll: f:usb']);
		expect((await db.select({ stumm: meldung.stumm }).from(meldung).orderBy(asc(meldung.id))).map((m) => m.stumm)).toEqual([false, true, false]);
	});

	it('entwarnt nicht, was nie gemeldet wurde', async () => {
		await alarm_stummschalten({ name: 'PlatteFastVoll', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await grafana([am_alarm('nas')]);
		await grafana([am_alarm('nas', 'resolved')]);
		expect(gemeldet()).toEqual([]);
	});
});

describe('Voller Stand einer App', () => {
	const melden = (...hosts: string[]) =>
		stand_uebernehmen('schluessel:app', stand_lesen({ alarme: hosts.map((h) => ({ labels: { alertname: 'BackupAlt', severity: 'warning', host: h }, annotations: { summary: 'Sicherung ist alt', description: `${h}: seit ${Math.random()} Tagen` } })) }));

	it('meldet Neues einmal, wiederholt nichts und entwarnt, wenn alles vorbei ist', async () => {
		expect(await melden('nas')).toEqual({ feuernd: 1, neu: 1, behoben: 0 });
		expect(await melden('nas')).toEqual({ feuernd: 1, neu: 0, behoben: 0 });
		expect(await melden('nas', 'usb')).toEqual({ feuernd: 2, neu: 1, behoben: 0 });
		expect(await melden('usb')).toEqual({ feuernd: 1, neu: 0, behoben: 1 });
		expect(await melden()).toEqual({ feuernd: 0, neu: 0, behoben: 1 });
		expect(gemeldet()).toEqual(['firing BackupAlt: f:nas', 'firing BackupAlt: f:nas f:usb', 'resolved BackupAlt: r:usb']);
	});

	it('behält den Beginn, übernimmt aber neue Texte', async () => {
		const stand = (text: string) => stand_lesen({ alarme: [{ labels: { alertname: 'A' }, annotations: { description: text }, startsAt: '2026-12-01T00:00:00Z' }] });
		await stand_uebernehmen('schluessel:app', stand('seit 1 Tag'));
		await stand_uebernehmen('schluessel:app', stand('seit 2 Tagen'));
		const [a] = await db.select().from(alarm);
		expect(a.beginn.toISOString()).toBe('2026-12-01T00:00:00.000Z');
		expect(a.annotationen.description).toBe('seit 2 Tagen');
	});

	it('meldet einen behobenen Alarm wieder, auch mit demselben Beginn', async () => {
		const einer = stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'x' }, startsAt: '2026-12-01T00:00:00Z' }] });
		await stand_uebernehmen('schluessel:app', einer);
		await stand_uebernehmen('schluessel:app', []);
		await stand_uebernehmen('schluessel:app', einer);
		expect(gemeldet()).toEqual(['firing A: f:x', 'resolved A: r:x', 'firing A: f:x']);
		expect(await db.select().from(alarm)).toHaveLength(1);
	});

	it('trennt Absender: derselbe Alarm von zweien', async () => {
		await melden('nas');
		await stand_uebernehmen('schluessel:andere', stand_lesen({ alarme: [{ labels: { alertname: 'BackupAlt', severity: 'warning', host: 'nas' } }] }));
		expect(await zahl_aktiv()).toMatchObject({ alle: 2 });
		await melden();
		expect(await zahl_aktiv()).toMatchObject({ alle: 1 });
	});

	it('verschickt nichts doppelt, auch wenn alles gleichzeitig kommt', async () => {
		await Promise.all([melden('nas'), melden('nas'), takt(), melden('nas')]);
		expect(gemeldet()).toEqual(['firing BackupAlt: f:nas']);
	});

	it('meldet, was stumm war, sobald es wieder laut ist', async () => {
		const { id } = await alarm_stummschalten({ name: 'BackupAlt', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');
		await melden('nas');
		await takt();
		expect(gemeldet()).toEqual([]);
		expect(await zahl_aktiv()).toEqual({ alle: 1, laut: 0, kritisch: 0 });
		await aufheben(id);
		await takt();
		await takt();
		expect(gemeldet()).toEqual(['firing BackupAlt: f:nas']);
	});

	it('nimmt nichts Unbrauchbares an', () => {
		expect(() => stand_lesen(null)).toThrow(/alarme/);
		expect(() => stand_lesen({ alarme: [{ labels: { host: 'nas' } }] })).toThrow(/alertname/);
		expect(() => stand_lesen({ alarme: [{ labels: { alertname: 'A', x: {} } }] })).toThrow(/labels\.x/);
		expect(() => stand_lesen({ alarme: [{ labels: { alertname: 'A' }, startsAt: 'gestern' }] })).toThrow(/startsAt/);
		expect(() => stand_lesen({ alarme: Array(501).fill({ labels: { alertname: 'A' } }) })).toThrow(/500/);
		expect(stand_lesen({ alarme: [{ labels: { alertname: 'A', n: 1 } }, { labels: { n: '1', alertname: 'A' } }] })).toHaveLength(1);
	});
});

describe('Stummschalten', () => {
	const in_1h = () => new Date(Date.now() + 3600_000);
	const einer = { name: 'A', labels: { alertname: 'A', host: 'nas' } };

	it('ohne Alertmanager in Vink selbst: anlegen, verlängern, aufheben, zurückholen', async () => {
		const { id } = await alarm_stummschalten(einer, 'dieser', in_1h(), 'anna');
		const bis = (await verlaengern(id, new Date(Date.now() + 7200_000)))!;
		expect(bis.getTime() - Date.now()).toBeGreaterThan(7000_000);
		await aufheben(id);
		expect((await stummschaltungen())[0].status.state).toBe('expired');
		const { id: neu } = await wiederherstellen(id, bis);
		expect((await stummschaltungen()).find((s) => s.id === neu)).toMatchObject({ status: { state: 'active' }, createdBy: 'anna', matchers: [{ name: 'alertname', value: 'A' }, { name: 'host', value: 'nas' }] });
	});

	it('mit Alertmanager dort, und Vink wendet sie auf andere Absender an', async () => {
		const am = await alertmanager();
		await alarm_stummschalten(einer, 'alle', in_1h(), 'anna');
		expect([...am.stumm.values()][0]).toMatchObject({ createdBy: 'anna', comment: 'Vink: alle A', matchers: [{ name: 'alertname', value: 'A', isRegex: false, isEqual: true }] });
		await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'nas' } }] }));
		expect(await zahl_aktiv()).toMatchObject({ alle: 1, laut: 0 });
		expect(gemeldet()).toEqual([]);
	});

	it('meldet trotzdem, wenn Alertmanager gerade nicht antwortet', async () => {
		await verbinden('alertmanager', 'http://127.0.0.1:9');
		await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'A', host: 'nas' } }] }));
		expect(gemeldet()).toEqual(['firing A: f:nas']);
	});
});

describe('aufraeumen', () => {
	it('löscht nach einem Jahr, Laufendes nie', async () => {
		await eintragen({ ...am_alarm('alt', 'resolved'), endsAt: '2025-01-01T00:00:00Z', startsAt: '2024-12-31T00:00:00Z' });
		await eintragen({ ...am_alarm('laeuft'), startsAt: '2024-12-31T00:00:00Z' });
		await db.insert(meldung).values({ status: 'firing', gruppe: 'g', name: 'A', schwere: 'warning', titel: 'A', text: '', anzahl: 1, empfangenAm: new Date('2025-01-01') });
		await aufraeumen();
		expect((await db.select().from(alarm)).map((a) => a.labels.host)).toEqual(['laeuft']);
		expect(await db.select().from(meldung).where(eq(meldung.name, 'A'))).toHaveLength(0);
	});
});

describe('Ein Label namens __proto__', () => {
	it('kommt nicht in die Datenbank, sonst ließe sich keine Seite mehr laden', async () => {
		const roh = JSON.parse(
			'{"version":"4","status":"firing","groupLabels":{"alertname":"X"},"alerts":[{"status":"firing","labels":{"alertname":"X","__proto__":"boese"},"annotations":{"__proto__":"boese","summary":"s"},"startsAt":"2026-12-20T10:00:00Z","endsAt":"","fingerprint":"p"}]}'
		);
		await webhook_annehmen(eingang_lesen(roh)!, JSON.stringify(roh), 'schluessel:x');
		// Aus dem Abgleich mit Alertmanager kommt der Alarm an eingang_lesen() vorbei.
		await eintragen({ ...roh.alerts[0], fingerprint: 'q' });
		const zeilen = await db.select().from(alarm);
		expect(zeilen).toHaveLength(2);
		for (const z of zeilen) {
			expect(Object.keys(z.labels)).toEqual(['alertname']);
			expect(Object.keys(z.annotationen)).toEqual(['summary']);
		}
	});
});
