/** Was die Alarmseite und „Regeln“ zu sehen bekommen (`load` der Seiten). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db';
import { alarm, benutzer, stummschaltung } from '#lib/server/db/schema';
import { load as alarm_laden } from '../src/routes/alarm/[id]/+page.server';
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
