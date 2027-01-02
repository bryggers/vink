/** Was die Alarmseite und „Regeln“ zu sehen bekommen (`load` der Seiten). */
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db';
import { alarm, benutzer, stummschaltung } from '#lib/server/db/schema';
import type { Kritischer } from '#lib/lage_ansage.svelte';
import { wartung_beginnen } from '#lib/server/wartung';
import { load as rahmen_laden } from '../src/routes/+layout.server';
import { load as aktiv_laden } from '../src/routes/aktiv/+page.server';
import { actions as alarm_aktionen, load as alarm_laden } from '../src/routes/alarm/[id]/+page.server';
import { load as regeln_laden } from '../src/routes/regeln/+page.server';
import { load as regel_laden } from '../src/routes/regeln/regel/[gruppe]/[name]/+page.server';
import { load as stumm_laden } from '../src/routes/stumm/+page.server';
import { rules_antwort } from '../werkzeuge/probewelt/regeln.mjs';
import { fangen, gegenstelle, leeren, verbinden } from './hilfe';

const in_h = (h: number) => new Date(Date.now() + h * 3_600_000);
let nr = 0;
const feuern = async (name: string, labels: Record<string, string> = {}, ende: Date | null = null) =>
	(
		await db
			.insert(alarm)
			.values({ fingerabdruck: `f${++nr}`, name, schwere: 'warning', absender: 'probe', labels: { alertname: name, ...labels }, annotationen: {}, beginn: in_h(-nr / 60), ende, zustand: ende ? 'behoben' : 'feuert' })
			.returning()
	)[0].id;
const ereignis = (params: object = {}) => ({ params, depends: () => {}, url: new URL('https://vink.example.org/'), locals: {} }) as never;

beforeEach(async () => {
	await leeren();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('Der Rahmen', () => {
	const kritische = async (angemeldet = true) => {
		const locals = { benutzer: angemeldet ? { id: '00000000-0000-4000-8000-000000000001', anzeigename: 'Anna', benutzername: 'anna' } : null };
		return ((await rahmen_laden({ depends: () => {}, cookies: { get: () => undefined }, locals } as never)) as unknown as { kritische: Kritischer[] }).kritische;
	};
	const brennt = (name: string, werte: Partial<typeof alarm.$inferInsert> = {}) =>
		db.insert(alarm).values({ fingerabdruck: `k${++nr}`, name, schwere: 'critical', absender: 'probe', labels: { alertname: name }, annotationen: {}, beginn: in_h(-nr / 60), zustand: 'feuert', ...werte });

	it('nennt auf jeder Seite, was kritisch ist, damit es zu hören ist, wenn etwas dazukommt oder wieder laut wird', async () => {
		await brennt('InternetWeg', { mal: 3, annotationen: { summary: 'Internet weg', description: 'Kein Ziel antwortet.\nSeit 3 Minuten.' } });
		await brennt('Rauch');
		await brennt('Stumm', { unterdrueckt: true });
		await brennt('Vorbei', { zustand: 'behoben', ende: in_h(0) });
		await feuern('NurEineWarnung');
		expect(await kritische()).toEqual([
			{ id: 1, mal: 3, stumm: false, titel: 'Internet weg', text: 'Kein Ziel antwortet.' },
			{ id: 2, mal: 1, stumm: false, titel: 'Rauch', text: '' },
			{ id: 3, mal: 1, stumm: true, titel: 'Stumm', text: '' }
		]);
		expect(await kritische(false)).toEqual([]);
	});

	it('kürzt, was niemand vorgelesen haben will', async () => {
		await brennt('Roman', { annotationen: { description: `${'Wort '.repeat(39)}Ende😀 und so weiter`.padEnd(5000, '.') } });
		const [{ text }] = await kritische();
		expect(text.length).toBeLessThanOrEqual(200);
		expect(text.isWellFormed()).toBe(true);
	});
});

describe('Läuft eine Wartung', () => {
	const aktiv = async () => ((await aktiv_laden(ereignis())) as unknown as { wartung: { bis: string; stumm: string | null } | null }).wartung;
	const stumm = async () => ((await stumm_laden(ereignis())) as unknown as { schaltungen: { umfang: string | null; auch_kritisches: boolean }[] }).schaltungen;

	it('heißt es „Nur Kritisches meldet sich“, solange das stimmt', async () => {
		expect(await aktiv()).toBeNull();
		await wartung_beginnen({ bis: in_h(2), von: 'anna' });
		expect(await aktiv()).toMatchObject({ stumm: null });
		expect(await stumm()).toMatchObject([{ umfang: null, auch_kritisches: false }]);
	});

	it('schweigt darin auch Kritisches, steht das da, auch wenn daneben eine gewöhnliche läuft', async () => {
		const bis = in_h(1);
		await wartung_beginnen({ bis, von: 'haus', kritisch: true });
		expect(await aktiv()).toEqual({ bis: bis.toISOString(), stumm: 'Alle Bereiche\u00a0· auch Kritisches' });
		await wartung_beginnen({ bis: in_h(3), von: 'anna', dazu: true });
		expect(await aktiv()).toEqual({ bis: bis.toISOString(), stumm: 'Alle Bereiche\u00a0· auch Kritisches' });
		expect(await stumm()).toMatchObject([{ umfang: 'Alle Bereiche\u00a0· auch Kritisches', auch_kritisches: true }, { umfang: null, auch_kritisches: false }]);
	});

	it('und auch, wenn es eine geplante ist, in der es schweigt', async () => {
		await wartung_beginnen({ bis: in_h(1), von: 'haus', kritisch: true, anlass: 'Stromausfall' });
		await wartung_beginnen({ bis: in_h(3), von: 'anna', dazu: true });
		expect(await aktiv()).toMatchObject({ stumm: 'Alle Bereiche\u00a0· außer Kritischem' });
		expect(await stumm()).toMatchObject([{ auch_kritisches: true }, { auch_kritisches: false }]);
	});
});

describe('Die Alarmseite', () => {
	const laden = (id: number | string) => fangen(() => alarm_laden(ereignis({ id: String(id) })) as Promise<{ stumm: { kommentar: string }[] | null }>);

	it('nennt nur, was gerade stummschaltet, keine erst geplante Wartung und nichts Abgelaufenes', async () => {
		const id = await feuern('PlatteVoll', { host: 'nas' });
		const abgleicher = [{ name: 'host', value: 'nas', isRegex: false, isEqual: true }];
		await db.insert(stummschaltung).values([
			{ abgleicher, beginn: in_h(-1), ende: in_h(1), von: 'anna', kommentar: 'jetzt' },
			{ abgleicher, beginn: in_h(24), ende: in_h(26), von: 'anna', kommentar: 'morgen' },
			{ abgleicher, beginn: in_h(-9), ende: in_h(-8), von: 'anna', kommentar: 'vorbei' }
		]);
		expect((await laden(id)).wert?.stumm?.map((s) => s.kommentar)).toEqual(['jetzt']);
	});

	const am_alarm = (id: number, felder: Record<string, string>) => {
		const body = new FormData();
		for (const [k, v] of Object.entries(felder)) body.set(k, v);
		return { params: { id: String(id) }, request: new Request('https://vink.test/', { method: 'POST', body }), locals: {} } as never;
	};

	it('stellt nach dem Aufheben am Alarm dieselbe Schaltung bis zum alten Ende wieder her, auch wenn der Alarm vorbei ist', async () => {
		const id = await feuern('PlatteVoll', { host: 'nas' });
		await alarm_aktionen.stummschalten(am_alarm(id, { dauer: '1h' }));
		const [alt] = await db.select().from(stummschaltung);
		const r = (await alarm_aktionen.aufheben(am_alarm(id, { id: alt.id, erwartet: alt.ende.toISOString() }))) as { ids: string };
		expect(r.ids).toBe(alt.id);
		expect((await laden(id)).wert?.stumm).toEqual([]);
		await db.update(alarm).set({ zustand: 'behoben', ende: in_h(0) }).where(eq(alarm.id, id));
		await alarm_aktionen.wiederherstellen(am_alarm(id, { id: r.ids, bis: alt.ende.toISOString() }));
		const laufend = (await db.select().from(stummschaltung)).filter((s) => s.ende > new Date());
		expect(laufend).toMatchObject([{ abgleicher: alt.abgleicher, kommentar: alt.kommentar, von: alt.von, ende: alt.ende }]);
	});

	it('stellt in der letzten Minute nur die verbleibende Zeit wieder her', async () => {
		const id = await feuern('PlatteVoll');
		const ende = new Date(Date.now() + 30_000);
		const abgleicher = [{ name: 'alertname', value: 'PlatteVoll', isRegex: false, isEqual: true }];
		const [alt] = await db.insert(stummschaltung).values({ abgleicher, beginn: in_h(-1), ende, von: 'anna', kommentar: 'Platte' }).returning();
		await alarm_aktionen.aufheben(am_alarm(id, { id: alt.id, erwartet: ende.toISOString() }));
		expect((await laden(id)).wert?.stumm).toEqual([]);
		await alarm_aktionen.wiederherstellen(am_alarm(id, { id: alt.id, bis: ende.toISOString() }));
		expect((await laden(id)).wert?.stumm).toMatchObject([{ bis: ende.toISOString() }]);
	});

	it('bietet beim zweiten Aufheben derselben Schaltung am Alarm kein Rückgängig an', async () => {
		const id = await feuern('PlatteVoll');
		await alarm_aktionen.stummschalten(am_alarm(id, { dauer: '1h' }));
		const [alt] = await db.select().from(stummschaltung);
		const aufheben = () => alarm_aktionen.aufheben(am_alarm(id, { id: alt.id, erwartet: alt.ende.toISOString() }));
		expect(await aufheben()).toMatchObject({ ids: alt.id });
		expect(await aufheben()).toMatchObject({ status: 409 });
	});

	it('lässt eine inzwischen verlängerte Schaltung am Alarm stehen und bietet kein Rückgängig an', async () => {
		const id = await feuern('PlatteVoll');
		await alarm_aktionen.stummschalten(am_alarm(id, { dauer: '1h' }));
		const [alt] = await db.select().from(stummschaltung);
		const ende = in_h(2);
		await db.update(stummschaltung).set({ ende }).where(eq(stummschaltung.id, alt.id));
		expect(await alarm_aktionen.aufheben(am_alarm(id, { id: alt.id, erwartet: alt.ende.toISOString() }))).toMatchObject({ status: 409 });
		expect(await db.select().from(stummschaltung)).toMatchObject([{ id: alt.id, ende }]);
	});

	it('sagt nach dem Stummschalten, bis wann es gilt: Zu sehen ist es an der Zeile, zu hören nur so', async () => {
		const id = await feuern('PlatteVoll', { host: 'nas' });
		const formular = new FormData();
		formular.set('dauer', '1h');
		const r = (await alarm_aktionen.stummschalten({ params: { id: String(id) }, request: { formData: async () => formular }, locals: {} } as never)) as unknown as { bis: string };
		const { wert } = await laden(id);
		expect(r.bis).toBe((wert!.stumm as unknown as { bis: string }[])[0].bis);
		expect(Math.abs(Date.parse(r.bis) - in_h(1).getTime())).toBeLessThan(5000);
	});

	it('sagt gleich, ob es eine Kurve geben kann: Nur dann hält die Seite ihr den Platz frei', async () => {
		const messwerte = [{ metric: { app: 'nextcloud' }, values: [[1, '0']] }];
		const g = await gegenstelle((a) => (a.pfad.startsWith('/api/v1/rules') ? { json: rules_antwort('vmalert', {}) } : { json: { status: 'success', data: { result: messwerte } } }));
		const von_regel = await feuern('AnwendungNichtErreichbar', { alertgroup: 'anwendungen', app: 'nextcloud' });
		const von_app = await feuern('WaescheFertig');
		type Seite = { kurve: Promise<unknown> | null; mit_schwelle: boolean };
		const seite = async (id: number) => (await laden(id)).wert as unknown as Seite;

		await verbinden('regeln', g.url);
		expect((await seite(von_regel)).kurve).toBeNull(); // Regeln ja, Messwerte nein: vmalert hat keine
		await verbinden('messwerte', g.url);
		expect(await seite(von_app)).toMatchObject({ kurve: null, mit_schwelle: false });
		const s = await seite(von_regel);
		expect(s.mit_schwelle).toBe(true);
		expect(s.kurve).toBeInstanceOf(Promise);
		// Dieselbe Angabe, die später die Kurve selbst macht: Sonst wechselte der Fußtext unter dem Finger.
		expect(await s.kurve).toMatchObject({ schwelle: expect.any(Number) });
		await g.zu();
	});

	it.each(['abc', '0', '-1', '1.5', '999999999999', '99999'])('gibt es nicht: %s', async (id) => {
		expect((await laden(id)).wurf).toMatchObject({ status: 404 });
	});
});

describe('Einer von mehreren heißt wie sein Gerät, sonst läse es sich, als wären alle gemeint', () => {
	const summary = 'Funkgerät meldet sich nicht';
	const zeile = (device: string) => `${device} ist seit 3 Stunden stumm.`;
	const funk = async (device: string, labels: Record<string, string> = { device }, mehr: Partial<typeof alarm.$inferInsert> = {}) =>
		(
			await db
				.insert(alarm)
				.values({ fingerabdruck: `g${++nr}`, name: 'FunkStumm', schwere: 'warning', absender: 'probe', labels: { alertname: 'FunkStumm', alertgroup: 'funk', ...labels }, annotationen: { summary, description: zeile(device) }, beginn: in_h(-nr / 60), zustand: 'feuert', ...mehr })
				.returning()
		)[0].id;
	const vorbei = (id: number) => db.update(alarm).set({ zustand: 'behoben', ende: in_h(0) }).where(eq(alarm.id, id));
	const schalten = async (id: number, umfang: 'dieser' | 'alle') => {
		const formular = new FormData();
		formular.set('dauer', '1h');
		formular.set('umfang', umfang);
		await alarm_aktionen.stummschalten({ params: { id: String(id) }, request: { formData: async () => formular }, locals: {} } as never);
	};
	const am_alarm = async (id: number) => ((await alarm_laden(ereignis({ id: String(id) }))) as unknown as { alarm: { heisst: string } }).alarm.heisst;
	/** Je Schaltung: Überschrift, was darunter steht, und wie sie im Hinweis heißt. */
	const unter_stumm = async () => ((await stumm_laden(ereignis())) as unknown as { schaltungen: { titel: string; zeile: string | null; heisst: string }[] }).schaltungen.map((s) => [s.titel, s.zeile, s.heisst]);

	it('am Alarm, solange daneben noch einer aktiv ist, ob laut oder stumm', async () => {
		const bad = await funk('Fensterkontakt Bad');
		expect(await am_alarm(bad)).toBe(summary);
		const flur = await funk('Bewegungsmelder Flur');
		expect([await am_alarm(bad), await am_alarm(flur)]).toEqual(['Fensterkontakt Bad', 'Bewegungsmelder Flur']);
		await db.update(alarm).set({ unterdrueckt: true }).where(eq(alarm.id, flur));
		expect(await am_alarm(bad)).toBe('Fensterkontakt Bad');
		await vorbei(flur);
		expect(await am_alarm(bad)).toBe(summary);
	});

	it('unter „Stumm“, wenn die Schaltung nur ihn meint', async () => {
		const bad = await funk('Fensterkontakt Bad');
		await schalten(bad, 'dieser');
		expect(await unter_stumm()).toEqual([[summary, zeile('Fensterkontakt Bad'), summary]]);
		await funk('Bewegungsmelder Flur');
		expect(await unter_stumm()).toEqual([[summary, zeile('Fensterkontakt Bad'), 'Fensterkontakt Bad']]);
	});

	it('auch noch, wenn er vorbei ist und die Schaltung weiter gilt: so, wie er zuletzt hieß', async () => {
		const labels = { device: 'Fensterkontakt Bad' };
		await funk('Alt', labels, { fingerabdruck: 'bad', beginn: in_h(-90), zustand: 'behoben', ende: in_h(-80) });
		const bad = await funk('Fensterkontakt Bad', labels, { fingerabdruck: 'bad', beginn: in_h(-5) });
		await funk('Uralt', labels, { fingerabdruck: 'bad', beginn: in_h(-900), zustand: 'behoben', ende: in_h(-800) });
		const flur = await funk('Bewegungsmelder Flur');
		await schalten(bad, 'dieser');
		expect(await unter_stumm()).toEqual([[summary, zeile('Fensterkontakt Bad'), 'Fensterkontakt Bad']]);
		await vorbei(bad);
		expect(await unter_stumm()).toEqual([[summary, `Zuletzt: ${zeile('Fensterkontakt Bad')}`, 'Fensterkontakt Bad']]);
		await vorbei(flur);
		expect(await unter_stumm()).toEqual([[summary, `Zuletzt: ${zeile('Fensterkontakt Bad')}`, summary]]);
		// Fängt er wieder an, stimmt der Satz wieder.
		await db.update(alarm).set({ zustand: 'feuert', ende: null }).where(eq(alarm.id, bad));
		expect(await unter_stumm()).toEqual([[summary, zeile('Fensterkontakt Bad'), summary]]);
	});

	it('auch wenn ihn inzwischen ein anderer Schlüssel meldet', async () => {
		const labels = { device: 'Fensterkontakt Bad' };
		await funk('Fensterkontakt Bad', labels, { absender: 'schluessel:1', fingerabdruck: 'schluessel:1:a', beginn: in_h(-90), zustand: 'behoben', ende: in_h(-80) });
		const bad = await funk('Fensterkontakt Bad', labels, { absender: 'schluessel:2', fingerabdruck: 'schluessel:2:a' });
		await schalten(bad, 'dieser');
		await vorbei(bad);
		expect(await unter_stumm()).toEqual([[summary, `Zuletzt: ${zeile('Fensterkontakt Bad')}`, summary]]);
	});

	it.each([zeile('Fensterkontakt Bad'), 'Fensterkontakt Bad antwortet gar nicht mehr.'])('auch wenn dasselbe Gerät schon einmal kritisch war: „%s“', async (description) => {
		const labels = { instanz: '9f574e065cef1589' };
		await funk('Fensterkontakt Bad', { ...labels, severity: 'critical' }, { schwere: 'critical', annotationen: { summary, description }, zustand: 'behoben', beginn: in_h(-90), ende: in_h(-80) });
		const bad = await funk('Fensterkontakt Bad', { ...labels, severity: 'warning' });
		await schalten(bad, 'dieser');
		await vorbei(bad);
		expect(await unter_stumm()).toEqual([[summary, `Zuletzt: ${zeile('Fensterkontakt Bad')}`, summary]]);
	});

	it('ohne „Zuletzt“, wenn die Warnung nur endet, weil es kritisch wurde: Vorbei ist es dann nicht', async () => {
		const labels = { instanz: '9f574e065cef1589', quelle: 'nord' };
		const bad = await funk('Fensterkontakt Bad', { ...labels, severity: 'warning' });
		await schalten(bad, 'dieser');
		await vorbei(bad);
		// Dasselbe aus einer anderen Quelle ist nicht dasselbe.
		await funk('Fensterkontakt Bad', { ...labels, severity: 'warning', quelle: 'sued' });
		expect((await unter_stumm()).map(([, z]) => z)).toEqual([`Zuletzt: ${zeile('Fensterkontakt Bad')}`]);
		// Mit den Worten von jetzt: Der Messwert von vorhin stimmt nicht mehr.
		const ernst = await funk('Fensterkontakt Bad', { ...labels, severity: 'critical' }, { schwere: 'critical', annotationen: { summary, description: 'Noch 2 % Batterie.' } });
		expect((await unter_stumm()).map(([, z]) => z)).toEqual(['Noch 2 % Batterie.']);
		await vorbei(ernst);
		expect((await unter_stumm()).map(([, z]) => z)).toEqual([`Zuletzt: ${zeile('Fensterkontakt Bad')}`]);
	});

	it('sind zwei stumm und beide vorbei, heißt jeder weiter wie sein Gerät', async () => {
		for (const d of ['Fensterkontakt Bad', 'Bewegungsmelder Flur']) {
			const id = await funk(d);
			await schalten(id, 'dieser');
			await vorbei(id);
		}
		expect((await unter_stumm()).map(([, , heisst]) => heisst).sort()).toEqual(['Bewegungsmelder Flur', 'Fensterkontakt Bad']);
	});

	it('sagen zwei dasselbe, unterscheiden sie die Labels', async () => {
		const neustarts = { annotationen: { summary: 'Container startet ständig neu', description: 'Mehr als fünf Neustarts in einer Stunde.' } };
		const [web, dbs] = [await funk('', { name: 'web' }, neustarts), await funk('', { name: 'db' }, neustarts)];
		await schalten(web, 'dieser');
		// Sagt es nur eine andere Regel, ist die Überschrift schon verschieden.
		await funk('', { host: 'nas' }, { name: 'Neustarts', annotationen: { ...neustarts.annotationen, summary: 'Server startet ständig neu' } });
		await db.update(alarm).set({ zustand: 'behoben', ende: in_h(0) }).where(eq(alarm.id, dbs));
		expect((await unter_stumm())[0][1]).toBe('Mehr als fünf Neustarts in einer Stunde.');
		await db.update(alarm).set({ zustand: 'feuert', ende: null }).where(eq(alarm.id, dbs));
		await schalten(dbs, 'dieser');
		const ohne_zeile = ['Container startet ständig neu', null, 'Container startet ständig neu'];
		expect(await unter_stumm()).toEqual([ohne_zeile, ohne_zeile]);
		await vorbei(web);
		await vorbei(dbs);
		expect(await unter_stumm()).toEqual([ohne_zeile, ohne_zeile]);
	});

	it('trägt der Alarm nur seinen Namen, meint die Schaltung alle seiner Art', async () => {
		const id = await funk('Etwas', {}, { labels: { alertname: 'FunkStumm' } });
		await schalten(id, 'dieser');
		expect(await unter_stumm()).toEqual([[summary, null, summary]]);
	});

	it('ohne Beschreibung bleiben die Labels stehen', async () => {
		const bad = await funk('Fensterkontakt Bad', undefined, { annotationen: { summary } });
		await schalten(bad, 'dieser');
		expect(await unter_stumm()).toEqual([[summary, null, summary]]);
		await vorbei(bad);
		expect(await unter_stumm()).toEqual([[summary, null, summary]]);
	});

	it('ist von zweien einer vorbei, zählt der andere nicht doppelt', async () => {
		const [bad, flur] = [await funk('Fensterkontakt Bad'), await funk('Bewegungsmelder Flur')];
		await schalten(bad, 'dieser');
		await schalten(flur, 'dieser');
		await vorbei(bad);
		expect((await unter_stumm()).map(([, z]) => z).sort()).toEqual([zeile('Bewegungsmelder Flur'), `Zuletzt: ${zeile('Fensterkontakt Bad')}`]);
	});

	it('nicht, wenn sie alle seiner Art meint oder mehr treffen könnte als ihn', async () => {
		const ohne_label = await funk('Etwas', {});
		const bad = await funk('Fensterkontakt Bad');
		await funk('Etwas anderes', {});
		await schalten(bad, 'alle');
		expect(await unter_stumm()).toEqual([[summary, null, summary]]);
		await db.delete(stummschaltung);
		const gleich = (name: string, value: string) => ({ name, value, isRegex: false });
		// Hat ein Alarm kein eigenes Label, sind mit ihm alle stumm.
		await schalten(ohne_label, 'dieser');
		expect(await unter_stumm()).toEqual([[summary, null, summary]]);
		await db.delete(stummschaltung);
		// Diese trifft gerade nur einen und träfe doch mehr.
		await db.insert(stummschaltung).values({ abgleicher: [gleich('alertname', 'FunkStumm'), gleich('device', 'Fensterkontakt Bad')], beginn: in_h(-1), ende: in_h(1), von: 'ben', kommentar: 'Fenster wird gestrichen' });
		expect(await unter_stumm()).toEqual([[summary, null, summary]]);
	});

	it('und feuert keiner mehr, bleibt wenigstens die Überschrift. Wer keinen Alarm beim Namen nennt, hat auch dann keine', async () => {
		const bad = await funk('Fensterkontakt Bad', { device: 'Fensterkontakt Bad', room: 'Bad' });
		await schalten(bad, 'dieser');
		await schalten(bad, 'alle');
		await db.insert(stummschaltung).values({ abgleicher: [{ name: 'room', value: 'Bad', isRegex: false }], beginn: in_h(-1), ende: in_h(5), von: 'ben', kommentar: 'Bad wird gestrichen' });
		await vorbei(bad);
		// Diese endet zuletzt und steht deshalb unten.
		const [mehrere, ...beide] = (await unter_stumm()).reverse();
		expect(mehrere).toEqual(['Mehrere Alarme', null, 'Mehrere Alarme']);
		expect(beide.map(([, z]) => z).sort()).toEqual([`Zuletzt: ${zeile('Fensterkontakt Bad')}`, null]);
		expect(beide.map(([titel]) => titel)).toEqual([summary, summary]);
		await db.delete(alarm);
		expect((await unter_stumm()).map(([titel]) => titel)).toEqual(['FunkStumm', 'FunkStumm', 'Mehrere Alarme']);
	});

	it('nennt die Regel das Gerät schon in der Überschrift, gilt keine davon für alle', async () => {
		const weg = (host: string, mehr: Partial<typeof alarm.$inferInsert> = {}) => funk('', { host }, { annotationen: { summary: `Server ${host} ist weg` }, ...mehr });
		const nas = await weg('nas');
		await schalten(nas, 'alle');
		expect(await unter_stumm()).toEqual([['Server nas ist weg', null, 'Server nas ist weg']]);
		await vorbei(nas);
		expect(await unter_stumm()).toEqual([['Server nas ist weg', null, 'Server nas ist weg']]);
		// Einer von vor einem halben Jahr zählt nicht mehr, einer von neulich schon.
		await weg('alt', { zustand: 'behoben', beginn: in_h(-4400), ende: in_h(-4390) });
		expect((await unter_stumm())[0][0]).toBe('Server nas ist weg');
		await weg('web', { zustand: 'behoben', beginn: in_h(-440), ende: in_h(-430) });
		expect(await unter_stumm()).toEqual([['FunkStumm', null, 'FunkStumm']]);
		// Ist nur einer aktiv, seine. Bei zweien wieder keine.
		const backup = await weg('backup');
		expect((await unter_stumm())[0][0]).toBe('Server backup ist weg');
		await weg('drucker');
		expect((await unter_stumm())[0][0]).toBe('FunkStumm');
		await vorbei(backup);
		expect((await unter_stumm())[0][0]).toBe('Server drucker ist weg');
	});
});

describe('Wer stummgeschaltet hat', () => {
	const EIN_JAHR = 8760;
	const abgleicher = [{ name: 'alertname', value: 'LastHoch', isRegex: false, isEqual: true }];
	const von = (seite: unknown, feld: 'stumm' | 'schaltungen') => (seite as Record<string, { von: string }[]>)[feld].map((s) => s.von).sort();

	it('steht auf jeder Seite mit dem Namen da. Ein Programm bleibt, wie es sich nennt, und wo zwei denselben Benutzernamen haben, rät niemand', async () => {
		await db.insert(benutzer).values([
			{ benutzername: 'anna', anzeigename: 'Anna Muster', oidcSub: 'a' },
			{ benutzername: 'ben', anzeigename: 'Ben Muster', oidcSub: 'b', entferntAm: in_h(-1) },
			{ benutzername: 'ida', anzeigename: 'Ida Muster', oidcSub: 'c' },
			{ benutzername: 'ida', anzeigename: 'Ida Beispiel', passwortHash: 'x' }
		]);
		const id = await feuern('LastHoch', { alertgroup: 'server' });
		await db.insert(stummschaltung).values(['anna', 'ben', 'ida', 'Home Assistant'].map((wer, i) => ({ abgleicher, beginn: in_h(-1), ende: in_h(EIN_JAHR + i), von: wer, kommentar: `${i}` })));
		const g = await gegenstelle(() => ({ json: rules_antwort('vmalert', {}) }));
		await verbinden('regeln', g.url);

		const erwartet = ['Anna Muster', 'Ben Muster', 'Home Assistant', 'ida'];
		expect(von(await stumm_laden(ereignis()), 'schaltungen')).toEqual(erwartet);
		expect(von(await alarm_laden(ereignis({ id: String(id) })), 'stumm')).toEqual(erwartet);
		expect(von(await regel_laden(ereignis({ gruppe: 'server', name: 'LastHoch' })), 'stumm')).toEqual(erwartet);
		await g.zu();
	});
});

describe('„Am lautesten“ unter Regeln', () => {
	it('zählt eine Regel zusammen, deren Alarme mal mit und mal ohne Gruppe kamen, und kürzt erst danach', async () => {
		const g = await gegenstelle(() => ({ json: rules_antwort('vmalert', {}) }));
		await verbinden('regeln', g.url);
		for (let i = 0; i < 3; i++) await feuern('LastHoch', { alertgroup: 'server' }, in_h(-0.001));
		for (let i = 0; i < 4; i++) await feuern('LastHoch', {}, in_h(-0.001));
		for (const name of ['A', 'B', 'C', 'D', 'E']) for (let i = 0; i < 5; i++) await feuern(name, { alertgroup: 'alt' }, in_h(-0.001));
		const { lautest } = (await regeln_laden(ereignis())) as { lautest: { name: string; gruppe: string; n: number; gibt_es: boolean }[] };
		expect(lautest.map((l) => `${l.name} ${l.n}`)).toEqual(['LastHoch 7', 'A 5', 'B 5', 'C 5', 'D 5']);
		expect(lautest[0]).toMatchObject({ gruppe: 'server', gibt_es: true });
		await g.zu();
	});
});
