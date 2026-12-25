/** Regeln: wie frisch ihr Zustand ist (lib/server/regeln.ts), denn „Alle 82 Regeln ruhig“ ist auch eine Entwarnung, und welche ein Auftrag meint. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { melden } from '#lib/server/live';
import { regelwerk, regelwerk_wenn_da } from '#lib/server/regeln';
import { stummschaltungen } from '#lib/server/stummschaltungen';
import { load } from '../src/routes/regeln/+page.server';
import { actions } from '../src/routes/regeln/regel/[gruppe]/[name]/+page.server';
import { rules_antwort } from '../werkzeuge/probewelt/regeln.mjs';
import { gegenstelle, leeren, verbinden } from './hilfe';

let g: Awaited<ReturnType<typeof gegenstelle>>;
let lage: Parameters<typeof rules_antwort>[1];
/** Läuft, während die Quelle antwortet. */
let waehrenddessen: (() => void) | undefined;
/** So lange hält die Quelle ihre Antwort zurück. */
let halten: Promise<void> | null;
/** Jemand hat in der Quelle die Zeilen verschoben. */
let umgestellt: boolean;
beforeEach(async () => {
	await leeren();
	[lage, waehrenddessen, halten, umgestellt] = [{}, undefined, null, false];
	g = await gegenstelle(async (a) => {
		waehrenddessen?.();
		const json = rules_antwort('vmalert', lage) as { data: { groups: { name: string; rules: unknown[] }[] } };
		if (umgestellt) json.data.groups.forEach((x) => x.rules.reverse());
		await halten;
		return a.pfad.startsWith('/api/v1/rules') ? { json } : undefined;
	});
	await verbinden('regeln', g.url);
	vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(async () => {
	vi.useRealTimers();
	await g.zu();
});
const gefragt = () => g.anfragen.length;
const feuert = async (zweifel?: boolean) => (await regelwerk(zweifel)).regeln.some((r) => r.zustand === 'feuert');
const brennen = () => (lage = { 'PlatteFastVoll/warning': [{ zustand: 'firing', labels: { host: 'nas' }, wert: 91, seit: new Date().toISOString() }] });

describe('Der Zustand der Regeln', () => {
	it('wird beim Durchtippen einmal geholt, nach zehn Sekunden neu', async () => {
		for (let i = 0; i < 3; i++) await regelwerk();
		expect(gefragt()).toBe(1);
		vi.advanceTimersByTime(10_001);
		await regelwerk();
		expect(gefragt()).toBe(2);
	});

	it('gilt nicht mehr, sobald sich an den Alarmen etwas getan hat', async () => {
		expect(await feuert()).toBe(false);
		brennen();
		melden();
		expect(await feuert()).toBe(true);
	});

	it('auch nicht für eine Seite, die gerade aufwacht: Was sich anbahnt, meldet niemand', async () => {
		expect(await feuert()).toBe(false);
		brennen();
		expect(await feuert()).toBe(false);
		expect(await feuert(true)).toBe(true);
		// Die Seite reicht es durch.
		lage = {};
		const seite = (await load({ depends: () => {}, locals: { frische: { lauf: 'a', nummer: 1, gefragt: 1 }, zweifel: true } } as never)) as { regeln: { zustand: string }[] };
		expect(seite.regeln.every((r) => r.zustand === 'ruhig')).toBe(true);
	});

	it('was während der Frage geschah, steckt vielleicht nicht darin', async () => {
		waehrenddessen = melden;
		await regelwerk();
		waehrenddessen = undefined;
		await regelwerk();
		expect(gefragt()).toBe(2);
	});

	it('eine Antwort, die ein späterer Abruf überholt hat, gilt nicht mehr, auch nicht für den, der darauf wartete', async () => {
		let frei!: () => void;
		halten = new Promise((f) => (frei = f));
		const alt = feuert(true); // gefragt, solange alles ruhig war
		await vi.waitFor(() => expect(gefragt()).toBe(1));
		halten = null;
		brennen();
		expect(await feuert(true)).toBe(true);
		frei();
		expect(await alt).toBe(true);
		expect(await feuert()).toBe(true);
		expect(gefragt()).toBe(2);
	});

	it('wo Regeln nur helfen, genügt der Stand von vorhin', async () => {
		await regelwerk_wenn_da();
		melden();
		vi.advanceTimersByTime(30_000);
		await regelwerk_wenn_da();
		expect(gefragt()).toBe(1);
	});
});

describe('„Regel stummschalten“', () => {
	/** Wie die Seite: Die Adresse nennt die Stelle in der Quelle, das Formular die Schwere. */
	async function schalten(name: string, schwere?: string) {
		const body = new FormData();
		body.set('dauer', '1h');
		if (schwere) body.set('schwere', schwere);
		const request = new Request('https://vink.test/', { method: 'POST', body });
		return (await actions.stummschalten({ params: { gruppe: 'speicher', name }, request, locals: {} } as never)) as { id?: string | null; status?: number; data?: { fehler: string } };
	}
	const trifft = async () => (await stummschaltungen()).map((s) => s.matchers.find((m) => m.name === 'severity')?.value);

	it('meint Gruppe, Name und Schwere, auch wenn an dieser Stelle der Quelle inzwischen eine andere steht', async () => {
		umgestellt = true;
		expect((await schalten('PlatteFastVoll', 'warning')).id).toEqual(expect.any(String));
		// Dieselbe noch einmal: Geändert hat sich nichts, also gibt es nichts zurückzunehmen.
		expect((await schalten('PlatteFastVoll~1', 'warning')).id).toBeNull();
		expect(await trifft()).toEqual(['warning']);
		await schalten('PlatteFastVoll', 'critical');
		expect((await trifft()).sort()).toEqual(['critical', 'warning']);
	});

	it('schreibt nichts, wenn es sie so nicht gibt oder die Quelle schweigt', async () => {
		expect(await schalten('PlatteFastVoll', 'info')).toMatchObject({ status: 404 });
		expect(await schalten('PlatteFastVoll')).toMatchObject({ status: 404 });
		await g.zu();
		vi.advanceTimersByTime(60_000);
		expect(await schalten('PlatteFastVoll', 'warning')).toMatchObject({ status: 503 });
		expect(await trifft()).toEqual([]);
	});
});
