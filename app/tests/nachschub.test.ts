/** Eine lange Liste, die beim Rollen nachkommt: wie die Stücke zusammenpassen (lib/nachschub.ts) und wann welches geholt wird (lib/nachschub.svelte.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anhaengen, zeigen, type Geladen, type Stueck } from '#lib/nachschub';
import type { Nachschub as Liste } from '#lib/nachschub.svelte';

const navigating = vi.hoisted(() => ({ type: null as string | null }));
vi.mock('$app/state', () => ({ navigating }));

type Z = { am: string; id: number };
const art = { stelle: (z: Z) => z.am, schluessel: (z: Z) => z.id };
const z = (am: string, id: number): Z => ({ am, id });
const nummern = (s: Stueck<Z>) => s.zeilen.map((x) => x.id);

const erstes: Stueck<Z> = { zeilen: [z('2026-12-20', 9), z('2026-11-03', 8)], weiter: '2026-11-01' };
const zweites: Stueck<Z> = { zeilen: [z('2026-10-30', 7), z('2026-09-01', 6)], weiter: '2026-09-01' };
const geladen: Geladen<Z> = { ...anhaengen(erstes, zweites, art), zu: 'a', hinter: erstes.zeilen };

describe('Wie die Stücke zusammenpassen', () => {
	it('beginnt mit dem ersten Stück und wächst unten', () => {
		expect(zeigen(erstes, null, art)).toBe(erstes);
		expect(zeigen(erstes, geladen, art)).toBe(geladen);
		expect([nummern(geladen), geladen.weiter]).toEqual([[9, 8, 7, 6], '2026-09-01']);
	});
	it('kommt vorn etwas dazu und das erste Stück endet früher, bleibt dazwischen keine Lücke', () => {
		const frisch: Stueck<Z> = { zeilen: [z('2026-12-26', 10), z('2026-12-20', 9)], weiter: '2026-12-01' };
		const s = zeigen(frisch, geladen, art);
		expect([nummern(s), s.weiter]).toEqual([[10, 9, 8, 7, 6], '2026-09-01']);
	});
	it('was vorn wegfiel, steht nicht noch von vorhin da', () => {
		const s = zeigen({ zeilen: [z('2026-11-03', 8)], weiter: '2026-11-01' }, geladen, art);
		expect(nummern(s)).toEqual([8, 7, 6]);
	});
	it('reicht das erste Stück weiter als alles Geladene, gilt es allein', () => {
		for (const weiter of ['2026-09-01', '2026-07-01', null]) {
			const frisch: Stueck<Z> = { zeilen: [z('2026-12-20', 9)], weiter };
			expect(zeigen(frisch, geladen, art)).toBe(frisch);
		}
		// Bis zum Ende geladen: Dahinter kommt nichts mehr, davor schon.
		const s = zeigen({ zeilen: [z('2026-12-20', 9)], weiter: '2026-12-01' }, { ...geladen, weiter: null }, art);
		expect([nummern(s), s.weiter]).toEqual([[9, 8, 7, 6], null]);
	});
	it('rückt eine Zeile an eine andere Stelle, steht sie trotzdem nur einmal da', () => {
		const s = zeigen({ zeilen: [z('2026-12-26', 7), z('2026-12-20', 9), z('2026-11-03', 8)], weiter: '2026-11-01' }, geladen, art);
		expect(nummern(s)).toEqual([7, 9, 8, 6]);
		expect(nummern(anhaengen(erstes, { zeilen: [z('2026-10-30', 8), z('2026-10-01', 5)], weiter: null }, art))).toEqual([9, 8, 5]);
	});
});

describe('Wann welches Stück geholt wird', () => {
	let Nachschub: typeof Liste;
	let wo_war: typeof import('#lib/wo_war');
	/** Der ganze Bestand: ein Eintrag am Tag, neueste zuerst. `id` ist der Tag. */
	let bestand: number[];
	let fragen: string[];
	let netz: boolean;
	let je_stueck: number;
	/** Svelte ruft einen Effekt nach jeder Änderung wieder auf und räumt davor auf. Hier geschieht beides von Hand. */
	let effekte: { f: () => void | (() => void); weg: void | (() => void) }[];
	const dann = () => effekte.forEach((e) => (e.weg?.(), (e.weg = e.f())));
	const seite_weg = () => effekte.splice(0).forEach((e) => e.weg?.());

	const tag = (n: number) => String(n).padStart(4, '0');
	/** Wie der Server: höchstens ein Stück, mit `bis` alles bis dorthin. */
	function lesen(vor?: string, bis?: string | null): Stueck<Z> {
		const alle = bestand.filter((n) => (vor === undefined || tag(n) < vor) && (!bis || tag(n) >= bis)).map((n) => z(tag(n), n));
		if (bis !== undefined) return { zeilen: alle, weiter: bis };
		return { zeilen: alle.slice(0, je_stueck), weiter: alle.length > je_stueck ? tag(alle[je_stueck - 1].id) : null };
	}
	let vorn: Stueck<Z>;
	let zu: string;
	const seite = () =>
		new Nachschub<Z>({
			...art,
			zu: () => zu,
			erstes: () => vorn,
			holen: async (vor, bis) => {
				fragen.push(bis === undefined ? vor : `${vor} bis ${bis}`);
				await new Promise((r) => setTimeout(r, 100));
				if (!netz) throw new TypeError('Failed to fetch');
				return lesen(vor, bis);
			}
		});
	/** Frische Daten vom Server, danach laufen die Effekte. */
	const frisch = () => ((vorn = lesen()), dann());
	const da = (l: { zeilen: Z[] }) => l.zeilen.map((x) => x.id);
	const warten = (ms: number) => vi.advanceTimersByTimeAsync(ms);
	async function rollen(l: Liste<Z>, mal = 1) {
		for (let i = 0; i < mal; i++) {
			void l.nachladen();
			await warten(150);
			dann();
		}
	}

	beforeEach(async () => {
		vi.useFakeTimers();
		vi.resetModules();
		effekte = [];
		vi.stubGlobal('$state', Object.assign(<T>(w: T) => w, { raw: <T>(w: T) => w }));
		vi.stubGlobal('$effect', (f: () => void | (() => void)) => void effekte.push({ f, weg: f() }));
		({ Nachschub } = await import('#lib/nachschub.svelte'));
		wo_war = await import('#lib/wo_war');
		bestand = [20, 19, 18, 17, 16, 15, 14, 13, 12, 11];
		[fragen, netz, zu, je_stueck, navigating.type] = [[], true, 'a', 3, null];
		vorn = lesen();
	});
	afterEach(() => {
		seite_weg();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('Stück für Stück bis zum Ende, und zwei Mal Rollen fragt nicht zweimal', async () => {
		const l = seite();
		expect([da(l), l.mehr, fragen]).toEqual([[20, 19, 18], true, []]);
		void l.nachladen();
		void l.nachladen();
		expect([l.laedt, fragen]).toEqual([true, ['0018']]);
		await warten(150);
		expect([da(l), l.laedt]).toEqual([[20, 19, 18, 17, 16, 15], false]);
		await rollen(l, 5);
		expect([da(l), l.mehr]).toEqual([bestand, false]);
		expect(fragen).toEqual(['0018', '0015', '0012']);
	});

	it('kommt etwas Neues, holt sie den Rest in einem Zug und genau so weit wie vorher', async () => {
		const l = seite();
		await rollen(l, 2);
		fragen.length = 0;
		// Einer kam dazu, ein alter ging.
		bestand = [21, 20, 19, 18, 17, 15, 14, 13, 12, 11];
		frisch();
		// Solange sie holt, bleibt das Alte stehen und keine Lücke.
		expect(da(l)).toEqual([21, 20, 19, 18, 17, 16, 15, 14, 13, 12]);
		await warten(150);
		expect([da(l), l.mehr]).toEqual([[21, 20, 19, 18, 17, 15, 14, 13, 12], true]);
		expect(fragen).toEqual(['0019 bis 0012']);
	});

	it('ein Sturm: Sie kommt trotzdem voran, und den Rest holt sie nicht bei jedem', async () => {
		bestand = Array.from({ length: 100 }, (_, i) => 100 - i);
		je_stueck = 10;
		vorn = lesen();
		const l = seite();
		await rollen(l);
		fragen.length = 0;
		void l.nachladen();
		// Zehn Sekunden lang fünf in der Sekunde.
		for (let n = 101; n <= 150; n++) {
			bestand.unshift(n);
			frisch();
			await warten(200);
		}
		expect(da(l)).toEqual(bestand.slice(0, 80));
		expect(fragen.filter((f) => f.includes('bis')).length).toBeLessThanOrEqual(8);
	});

	it('hundert auf einmal: Dazwischen fehlt nichts', async () => {
		const l = seite();
		await rollen(l);
		frisch();
		await warten(150);
		dann();
		bestand = [...Array.from({ length: 100 }, (_, i) => 120 - i), ...bestand];
		frisch();
		await warten(150);
		expect(da(l)).toEqual(bestand.slice(0, 106));
	});

	it('ohne Netz bleibt stehen, was da ist, und sie versucht es wieder, ohne zu hetzen', async () => {
		const l = seite();
		await rollen(l);
		netz = false;
		frisch();
		void l.nachladen();
		await warten(150);
		const runde = l.runde;
		expect([da(l), l.mehr, l.laedt]).toEqual([[20, 19, 18, 17, 16, 15], true, false]);
		await warten(3000);
		expect(l.runde).toBe(runde);
		await warten(1000);
		expect(l.runde).toBe(runde + 1);
		netz = true;
		await rollen(l);
		expect(da(l)).toEqual(bestand.slice(0, 9));
	});

	it('wer zurückkommt, findet sie so lang wie vorher, egal auf welchem Weg', async () => {
		const wege: [string, () => void][] = [
			['mit dem Finger vom Rand', () => void (navigating.type = 'popstate')],
			['mit „‹ …“ oder über die Leiste', () => wo_war.zurueck_zur_liste('/a')]
		];
		for (const [weg, kommen] of wege) {
			navigating.type = null;
			const l = seite();
			expect(da(l), weg).toHaveLength(3);
			await rollen(l, 2);
			seite_weg();
			kommen();
			vorn = lesen();
			fragen.length = 0;
			const wieder = seite();
			expect(da(wieder), weg).toHaveLength(9);
			await warten(150);
			expect(fragen, weg).toEqual(['0018 bis 0012']);
			seite_weg();
			wo_war.wieder_da('/a');
		}
	});

	it('kommt ein Stück erst an, wenn die Seite schon weg ist, geschieht nichts mehr', async () => {
		const l = seite();
		void l.nachladen();
		seite_weg();
		const runde = l.runde;
		await warten(150);
		expect([da(l).length, l.runde]).toEqual([3, runde]);
		netz = false;
		void l.nachladen();
		await warten(10_000);
		expect(l.runde).toBe(runde);
	});

	it('die eines anderen Geräts beginnt von vorn', async () => {
		const l = seite();
		await rollen(l, 2);
		zu = 'b';
		vorn = { zeilen: [z('0500', 500)], weiter: '0500' };
		dann();
		expect(da(l)).toEqual([500]);
		zu = 'a';
		frisch();
		expect(da(l)).toHaveLength(9);
	});

	it('für die Suche kommt alles auf einmal', async () => {
		const l = seite();
		void l.nachladen(null);
		await warten(150);
		expect([da(l), l.mehr, fragen]).toEqual([bestand, false, ['0018 bis null']]);
	});
});
