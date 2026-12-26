/** Regeln: wie frisch ihr Zustand ist (lib/server/regeln.ts), denn „Alle 82 Regeln ruhig“ ist auch eine Entwarnung, und welche ein Auftrag meint. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gesichert_um, zahl_gilt } from '#lib/server/alarme';
import { melden, stand } from '#lib/server/live';
import { regeln_pruefen, regelwerk, regelwerk_wenn_da } from '#lib/server/regeln';
import { passt, stummschaltungen } from '#lib/server/stummschaltungen';
import { load as aktiv_laden } from '../src/routes/aktiv/+page.server';
import { load } from '../src/routes/regeln/+page.server';
import { load as bereich_laden } from '../src/routes/regeln/bereich/[schluessel]/+page.server';
import { actions, load as regel_laden } from '../src/routes/regeln/regel/[gruppe]/[name]/+page.server';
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
/** Und so heißen dort die Schweren von PlatteFastVoll, je Stufe. `null`: kein Label. */
let schweren: (string | null)[] | null;
let art: 'vmalert' | 'prometheus';
let nie_ausgewertet: boolean;
let tot: boolean;
beforeEach(async () => {
	await leeren();
	tot = false;
	[lage, waehrenddessen, halten, umgestellt, schweren, art, nie_ausgewertet] = [{}, undefined, null, false, null, 'vmalert', false];
	g = await gegenstelle(async (a) => {
		waehrenddessen?.();
		if (tot) return await halten, { status: 502 };
		const json = structuredClone(rules_antwort(art, lage)) as { data: { groups: { name: string; rules: { name: string; labels: Record<string, string> }[] }[] } };
		if (schweren) {
			for (const [i, r] of json.data.groups.flatMap((x) => x.rules).filter((x) => x.name === 'PlatteFastVoll').entries()) {
				if (schweren[i] === null) delete r.labels.severity;
				else r.labels.severity = schweren[i]!;
			}
		}
		if (umgestellt) json.data.groups.forEach((x) => x.rules.reverse());
		if (nie_ausgewertet) for (const r of json.data.groups.flatMap((x) => x.rules)) Object.assign(r, { lastEvaluation: '0001-01-01T00:00:00Z' });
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

describe('Antwortet die Quelle nicht, prüft vielleicht niemand mehr', () => {
	const ungeprueft = async () => ((await aktiv_laden({ depends: () => {}, locals: {} } as never)) as { ungeprueft: boolean }).ungeprueft;

	it('Vink merkt es von selbst, sagt es offenen Seiten und entwarnt nicht, bis sie wieder antwortet', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await regeln_pruefen();
		expect([await zahl_gilt(), await ungeprueft()]).toEqual([true, false]);
		const zuletzt = Date.now();
		tot = true;
		vi.advanceTimersByTime(60_000);
		const vorher = stand().nummer;
		await regeln_pruefen();
		expect(stand().nummer).toBe(vorher + 1);
		expect([await zahl_gilt(), await ungeprueft()]).toEqual([false, true]);
		expect((await gesichert_um())!.getTime()).toBe(zuletzt);
		// Einmal gesagt genügt, sonst lüde jede offene Seite jede Minute neu.
		await regeln_pruefen();
		expect(stand().nummer).toBe(vorher + 1);
		tot = false;
		await regeln_pruefen();
		expect(stand().nummer).toBe(vorher + 2);
		expect([await zahl_gilt(), await ungeprueft()]).toEqual([true, false]);
		expect((await gesichert_um())!.getTime()).toBe(Date.now());
	});

	it('es zählt, wer später fragte: Eine alte Absage überholt keine neue Antwort', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await regeln_pruefen();
		let frei!: () => void;
		[halten, tot] = [new Promise((f) => (frei = f)), true];
		const alt = regeln_pruefen();
		await vi.waitFor(() => expect(gefragt()).toBe(2));
		[halten, tot] = [null, false];
		await regeln_pruefen();
		frei();
		await alt;
		expect(await zahl_gilt()).toBe(true);
	});

	it('auch gleich nach dem Start: Eine alte Antwort hebt keine neue Absage auf', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		let frei!: () => void;
		halten = new Promise((f) => (frei = f));
		const alt = regeln_pruefen();
		await vi.waitFor(() => expect(gefragt()).toBe(1));
		[halten, tot] = [null, true];
		await regeln_pruefen();
		frei();
		await alt;
		expect(await zahl_gilt()).toBe(false);
	});

	it.each([['nur Messwerte verbunden, und dort gab es nie Regeln', true, true], ['nur Messwerte verbunden, aber dort lagen auch die Regeln', false, false]])('%s: „Alles ruhig“ gilt: %s', async (_, von_anfang_an, gilt) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await leeren();
		await verbinden('messwerte', g.url);
		tot = von_anfang_an;
		await regeln_pruefen();
		tot = true;
		await regeln_pruefen();
		expect(await zahl_gilt()).toBe(gilt);
	});

	it('ohne Quelle für Regeln fragt Vink nirgends', async () => {
		await leeren();
		await regeln_pruefen();
		expect(gefragt()).toBe(0);
		expect(await zahl_gilt()).toBe(true);
	});
});

describe('Frisch gestartet hat die Quelle noch keine Regel ausgewertet', () => {
	type Zeile = { zustand: string; ungeprueft: boolean };
	const seiten = async () => {
		const o = { depends: () => {}, locals: { frische: { lauf: 'a', nummer: 1, gefragt: 1 } } };
		const alle = (await load(o as never)) as { regeln: Zeile[]; bereiche: { regeln: number; ungeprueft: number }[] };
		const b = (await bereich_laden({ ...o, params: { schluessel: 'gruppe-speicher' } } as never)) as { gruppen: { regeln: Zeile[] }[] };
		const eine = (await regel_laden({ ...o, params: { gruppe: 'speicher', name: 'PlatteFastVoll' } } as never)) as { regel: Zeile };
		return { alle, zeilen: [...alle.regeln, ...b.gruppen.flatMap((x) => x.regeln), eine.regel] };
	};

	it('steht auf keiner Seite „ruhig“', async () => {
		nie_ausgewertet = true;
		const { alle, zeilen } = await seiten();
		expect(zeilen.every((r) => r.zustand === 'ruhig' && r.ungeprueft)).toBe(true);
		expect(alle.bereiche.every((b) => b.ungeprueft === b.regeln)).toBe(true);
	});

	it('nach der ersten Auswertung schon', async () => {
		const { alle, zeilen } = await seiten();
		expect(zeilen.some((r) => r.ungeprueft)).toBe(false);
		expect(alle.bereiche.every((b) => b.ungeprueft === 0)).toBe(true);
	});
});

describe('„Regel stummschalten“', () => {
	/** Wie die Seite: Die Adresse nennt die Stelle in der Quelle, das Formular die Schwere. */
	async function schalten(name: string, schwere?: string, mehr: Record<string, string> = {}) {
		const body = new FormData();
		body.set('dauer', '1h');
		for (const [k, v] of Object.entries(mehr)) body.set(k, v);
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

	const ansehen = async (name: string) =>
		(await regel_laden({ params: { gruppe: 'speicher', name }, depends: () => {}, locals: { frische: { lauf: 'a', nummer: 1, gefragt: 1 }, zweifel: true } } as never)) as { trifft_auch: { titel: string; schwere: string; gruppe: string }[]; kritisch_moeglich: boolean };
	/** Welche Alarme dieser Regel danach stumm wären, je Label `severity`. */
	const stumm = async () => {
		const alle = await stummschaltungen();
		return ['', 'warning', 'critical', 'CRITICAL'].filter((severity) => alle.some((s) => passt(s.matchers, { alertname: 'PlatteFastVoll', alertgroup: 'speicher', ...(severity ? { severity } : {}) })));
	};

	it.each([['gar keine', null], ['nur eine Vorlage', '{{ $labels.stufe }}']])('nennt eine Stufe %s als Schwere, bleibt Kritisches laut, und das steht vorher da', async (_, erste) => {
		schweren = [erste, 'critical'];
		expect(await ansehen('PlatteFastVoll')).toMatchObject({ kritisch_moeglich: true, trifft_auch: [{ titel: 'Platte fast voll', schwere: 'critical', gruppe: 'speicher' }] });
		await schalten('PlatteFastVoll', 'warning');
		expect(await stumm()).toEqual(['', 'warning']);
	});

	it('außer jemand will es ausdrücklich', async () => {
		schweren = [null, 'critical'];
		await schalten('PlatteFastVoll', 'warning', { kritisch: '1' });
		expect(await stumm()).toEqual(['', 'warning', 'critical', 'CRITICAL']);
	});

	it('haben die Stufen feste Schweren, trifft es nur die eine', async () => {
		expect(await ansehen('PlatteFastVoll')).toMatchObject({ kritisch_moeglich: false, trifft_auch: [] });
		await schalten('PlatteFastVoll', 'warning');
		expect(await stumm()).toEqual(['warning']);
	});

	it('nennt auch gleichnamige Regeln derselben Schwere: Die lassen sich nicht auseinanderhalten', async () => {
		schweren = ['warning', 'warning'];
		expect(await ansehen('PlatteFastVoll')).toMatchObject({ kritisch_moeglich: false, trifft_auch: [{ titel: 'Platte fast voll', schwere: 'warning' }] });
	});

	it('steht die Schwere der anderen erst am Alarm fest, zählt sie im Zweifel dazu', async () => {
		schweren = ['warning', '{{ $labels.stufe }}'];
		expect(await ansehen('PlatteFastVoll')).toMatchObject({ kritisch_moeglich: false, trifft_auch: [{ titel: 'Platte fast voll' }] });
		schweren = [null, '{{ $labels.stufe }}'];
		expect(await ansehen('PlatteFastVoll')).toMatchObject({ kritisch_moeglich: true });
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
