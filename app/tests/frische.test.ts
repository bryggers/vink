/**
 * Woran eine Seite erkennt, ob sie zeigt, was Vink weiß (lib/frische.ts): Die
 * Nummer des Servers an Strom, Antworten und Aktionen, und die Zahl des
 * Browsers, die unverändert zurückkommt.
 */
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enthaelt, gefragt_lesen, stand_lesen, stand_schreiben, type Frische } from '#lib/frische';
import { db } from '#lib/server/db';
import { alarm } from '#lib/server/db/schema';
import { ereignisstrom, melden, stand } from '#lib/server/live';
import { handle } from '../src/hooks.server';
import { actions as aktiv_aktionen, load as aktiv_laden } from '../src/routes/aktiv/+page.server';
import { GET as strom_seite } from '../src/routes/live/+server';
import { leeren } from './hilfe';

beforeEach(async () => {
	await leeren();
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** Eine Anfrage durch `handle`, wie SvelteKit sie schickt. `tun` ist die Seite oder die Aktion dahinter. */
async function anfrage(kopf: Record<string, string>, tun: (locals: App.Locals) => unknown) {
	const url = new URL('https://vink.test/abgemeldet');
	const event = { url, request: new Request(url, { method: 'POST', headers: kopf }), cookies: { get: () => undefined, set: () => {}, delete: () => {} }, locals: {} as App.Locals };
	return (await handle({ event, resolve: async () => (await tun(event.locals), new Response('')) } as never)) as Response;
}

describe('Die Nummer', () => {
	it('steigt mit jeder Änderung, eine bloße Mitteilung ändert nichts', () => {
		const vorher = stand();
		melden();
		melden({ art: 'mitteilung', daten: { art: 'alarm', name: 'A', titel: 'A', text: '', schwere: 'warning', feuernd: 1, behoben: 0, alarm_ids: [1] } });
		expect(stand()).toEqual({ lauf: vorher.lauf, nummer: vorher.nummer + 1 });
	});

	it('sagt, ob eine Meldung schon enthalten ist, auch über einen Neustart hinweg', () => {
		const da = { lauf: 'a', nummer: 7 };
		expect([6, 7, 8].map((nummer) => enthaelt(da, { lauf: 'a', nummer }))).toEqual([true, true, false]);
		expect(enthaelt(da, { lauf: 'b', nummer: 0 })).toBe(false);
	});

	it('übersteht den Weg durch die Kopfzeile, und Unsinn zählt nicht', () => {
		expect(stand_lesen(stand_schreiben({ lauf: 'a1', nummer: 12 }))).toEqual({ lauf: 'a1', nummer: 12 });
		for (const x of [null, undefined, '', 'a1', 'a1 x', ' 3', {}, { lauf: 'a' }, { lauf: 'a', nummer: 1.5 }, 7]) expect(stand_lesen(x), JSON.stringify(x)).toBeNull();
		expect([null, '', '-1', 'x', '1.5', '1e99', '17'].map(gefragt_lesen)).toEqual([0, 0, 0, 0, 0, 0, 17]);
	});
});

describe('Der Strom', () => {
	async function lesen(antwort: Response, zeilen: number) {
		const leser = antwort.body!.getReader();
		let text = '';
		while ((text.match(/\n\n/g)?.length ?? 0) < zeilen) text += new TextDecoder().decode((await leser.read()).value);
		await leser.cancel();
		return text;
	}
	const ereignisse = (t: string) => [...t.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map(([, name, daten]) => [name, JSON.parse(daten)]);

	it('sagt einer Seite gleich, wo Vink steht, und mit jeder Änderung die neue Nummer', async () => {
		const ab = stand();
		const halt = new AbortController();
		const r = (await strom_seite({ request: new Request('https://vink.test/live', { signal: halt.signal }), locals: {} } as never)) as Response;
		melden();
		expect(ereignisse(await lesen(r, 3))).toEqual([
			['stand', ab],
			['aenderung', { ...ab, nummer: ab.nummer + 1 }]
		]);
	});

	it('lässt keine Lücke: Was gleich nach der ersten Zeile geschieht, kommt noch an', async () => {
		const halt = new AbortController();
		const gesehen: number[] = [];
		const r = ereignisstrom(halt.signal, { wem: null, gilt: async () => true }, () => ({ name: 'aenderung', daten: stand() }), () => {
			gesehen.push(stand().nummer);
			// Genau dazwischen.
			melden();
			return { name: 'stand', daten: { nummer: gesehen[0] } };
		});
		const text = await lesen(r, 3);
		expect(ereignisse(text).map(([, d]) => (d as { nummer: number }).nummer).sort()).toEqual([gesehen[0], gesehen[0] + 1].sort());
	});
});

describe('Eine Antwort', () => {
	it('trägt die Nummer von vor dem Laden: Was währenddessen geschieht, steckt vielleicht nicht darin', async () => {
		const ab = stand();
		let frische: Frische | undefined;
		await anfrage({ 'x-vink-gefragt': '12' }, (locals) => (melden(), (frische = locals.frische)));
		expect(frische).toEqual({ ...ab, gefragt: 12 });
	});

	it('nennt nach einer Aktion die Nummer danach, sonst keine', async () => {
		const ab = stand();
		const r = await anfrage({ 'x-sveltekit-action': 'true' }, () => melden());
		expect(stand_lesen(r.headers.get('x-vink-stand'))).toEqual({ ...ab, nummer: ab.nummer + 1 });
		expect((await anfrage({}, () => {})).headers.has('x-vink-stand')).toBe(false);
	});

	it('zeigt nach „Eine Stunde stumm“ genau das, was die Aktion meldet', async () => {
		const [a] = await db
			.insert(alarm)
			.values({ fingerabdruck: 'x', name: 'Tor', schwere: 'warning', absender: 'probe', labels: { alertname: 'Tor' }, annotationen: {}, beginn: new Date(), zustand: 'feuert' })
			.returning();
		const formular = new FormData();
		formular.set('id', String(a.id));
		const r = await anfrage({ 'x-sveltekit-action': 'true' }, async (locals) => {
			await aktiv_aktionen.stumm({ request: { formData: async () => formular }, locals } as never);
		});
		const gemeldet = stand_lesen(r.headers.get('x-vink-stand'))!;
		let seite!: { frische: Frische; alarme: { unterdrueckt: boolean }[] };
		await anfrage({ 'x-vink-gefragt': '3' }, async (locals) => (seite = (await aktiv_laden({ depends: () => {}, locals } as never)) as never));
		expect(enthaelt(seite.frische, gemeldet)).toBe(true);
		expect(seite.frische.gefragt).toBe(3);
		expect(seite.alarme.map((x) => x.unterdrueckt)).toEqual([true]);
	});
});

/** Was `load` auf jedem seiner Wege zurückgibt, ohne die Rückgaben der Funktionen darin. */
function rueckgaben(quelltext: string): string[] {
	const gefunden: string[] = [];
	const sehen = (n: ts.Node, in_load: boolean): void => {
		if (ts.isVariableDeclaration(n) && n.name.getText() === 'load' && n.initializer) return ts.forEachChild(n.initializer, (k) => sehen(k, true));
		if (in_load && ts.isReturnStatement(n)) gefunden.push(n.getText());
		if (!in_load || !ts.isFunctionLike(n)) ts.forEachChild(n, (k) => sehen(k, in_load));
	};
	sehen(ts.createSourceFile('load.ts', quelltext, ts.ScriptTarget.Latest, true), false);
	return gefunden;
}

it('Jede Seite, die bei einem Alarm neu lädt, sagt auf jedem Weg auch, wie frisch sie ist', () => {
	const ordner = 'src/routes';
	const laden = readdirSync(ordner, { recursive: true, encoding: 'utf8' }).filter((f) => /\+(page|layout)\.server\.ts$/.test(f));
	const mit_alarmen = laden.map((f) => ({ f, text: readFileSync(`${ordner}/${f}`, 'utf8') })).filter((x) => x.text.includes("depends('app:alarme')"));
	expect(mit_alarmen.length).toBeGreaterThan(5);
	for (const { f, text } of mit_alarmen) {
		const wege = rueckgaben(text);
		expect(wege, f).not.toHaveLength(0);
		// Regeln legt es einmal in `leer` und reicht das weiter.
		for (const weg of wege) expect(/\.\.\.leer\b/.test(weg) ? text.match(/const leer = .*/)?.[0] : weg, f).toMatch(/\bfrische\b/);
	}
});
