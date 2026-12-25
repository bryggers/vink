/** Wer auf wen wartet (lib/server/reihen.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reihen, schlange, type Ausgang, type Posten } from '#lib/server/reihen';

/** Etwas, das erst fertig ist, wenn man es sagt. */
function offen<T>() {
	let fertig = (_: T) => {};
	const p = new Promise<T>((f) => (fertig = f));
	return { p, fertig };
}
const kurz = () => new Promise((f) => setImmediate(f));

describe('Reihen', () => {
	it('dasselbe Stichwort der Reihe nach, verschiedene nebeneinander', async () => {
		const r = reihen();
		const folge: string[] = [];
		const a = offen<void>();
		void r.dran(['a'], async () => (folge.push('a1'), a.p));
		void r.dran(['a'], async () => void folge.push('a2'));
		void r.dran(['b'], async () => void folge.push('b1'));
		await kurz();
		expect(folge).toEqual(['a1', 'b1']);
		a.fertig();
		await kurz();
		expect(folge).toEqual(['a1', 'b1', 'a2']);
	});

	it('wer mehrere Stichworte hat, wartet auf alle, und auf ihn wartet jedes', async () => {
		const r = reihen();
		const folge: string[] = [];
		const a = offen<void>();
		void r.dran(['a'], () => a.p);
		void r.dran(['a', 'b'], async () => void folge.push('beide'));
		void r.dran(['b'], async () => void folge.push('b'));
		await kurz();
		expect(folge).toEqual([]);
		a.fertig();
		await kurz();
		expect(folge).toEqual(['beide', 'b']);
	});

	it('scheitert einer, kommt der nächste trotzdem dran, und `leer` wartet auch auf Spätere', async () => {
		const r = reihen();
		const folge: string[] = [];
		const p = r.dran(['a'], async () => {
			throw new Error('kaputt');
		});
		void r.dran(['a'], async () => {
			folge.push('danach');
			void r.dran(['b'], async () => (await kurz(), folge.push('noch später')));
		});
		await expect(p).rejects.toThrow('kaputt');
		await r.leer();
		expect(folge).toEqual(['danach', 'noch später']);
	});
});

describe('Eine Schlange', () => {
	/** Stellt eins nach dem anderen an, jedes mit seinem Ausgang. Nichts davon bleibt liegen. */
	const mit = (...ausgaenge: Ausgang[]) => {
		const s = schlange();
		const versucht: number[] = [];
		const ergebnisse = ausgaenge.map((a, i) => s.anstellen({ eilt: false, tun: async () => (versucht.push(i), a) }, false).ausgang);
		return { s, versucht, ergebnisse: Promise.all(ergebnisse) };
	};

	it.each(['schweigt', 'spaeter'] as const)('geht es zweimal nicht (%s), wartet dahinter niemand mehr', async (a) => {
		const { versucht, ergebnisse, s } = mit(a, a, 'ja', 'ja');
		expect(await ergebnisse).toEqual([a, a, a, a]);
		expect(versucht).toEqual([0, 1]);
		// Und solange es nicht geht, genügt danach ein einziger Versuch.
		const noch: number[] = [];
		expect(await Promise.all([1, 2, 3].map((i) => s.anstellen({ eilt: false, tun: async () => (noch.push(i), a) }, false).ausgang))).toEqual([a, a, a]);
		expect(noch).toEqual([1]);
	});

	it('einmal kann Zufall sein, und jede Antwort zählt, auch ein Nein', async () => {
		expect((await mit('schweigt', 'ja', 'spaeter', 'nein', 'schweigt', 'ja').ergebnisse).at(-1)).toBe('ja');
	});

	it('was dort niemand mehr braucht, ist keine Antwort', async () => {
		expect((await mit('schweigt', 'entfaellt', 'schweigt', 'ja').ergebnisse).at(-1)).toBe('schweigt');
	});

	it('Eiliges kommt vor allem dran, was noch wartet, und untereinander der Reihe nach', async () => {
		const s = schlange();
		const folge: string[] = [];
		const erste = offen<Ausgang>();
		const laufen = [s.anstellen({ eilt: false, tun: () => erste.p }).ausgang];
		for (const [was, eilt] of [['w1', false], ['k1', true], ['w2', false], ['k2', true]] as const) laufen.push(s.anstellen({ eilt, tun: async () => (folge.push(was), 'ja') }).ausgang);
		expect(s.besetzt()).toBe(true);
		erste.fertig('ja');
		await Promise.all(laufen);
		expect(folge).toEqual(['k1', 'k2', 'w1', 'w2']);
		await kurz();
		expect(s.besetzt()).toBe(false);
	});

	it('wirft einer, geht es weiter', async () => {
		const s = schlange();
		const kaputt = s.anstellen({
			eilt: false,
			tun: async () => {
				throw new Error('kaputt');
			}
		}, false).ausgang;
		expect([await kaputt, await s.anstellen({ eilt: false, tun: async () => 'ja' }, false).ausgang]).toEqual(['spaeter', 'ja']);
	});
});

describe('Was einer Gegenstelle fehlt', () => {
	/** `mit`: was außer ihm selbst noch darin steht. */
	type Brief = Posten & { name: string; mit?: string[] };
	let geht = true;
	/** Jeder Versuch mit der Sekunde, in der er begann. */
	let versuche: string[] = [];
	let da: string[] = [];
	let start = 0;
	beforeEach(() => {
		vi.useFakeTimers();
		[geht, versuche, da, start] = [false, [], [], Date.now()];
	});
	afterEach(() => vi.useRealTimers());

	const brief = (name: string, mehr: Partial<Brief> = {}): Brief => ({
		name,
		eilt: false,
		tun: async (spaet) => (versuche.push(`${(Date.now() - start) / 1000} ${name}${spaet ? ' spät' : ''}`), geht ? 'ja' : 'schweigt'),
		angekommen: () => da.push(name),
		...mehr
	});
	/** Ersetzt wird, was mit demselben Buchstaben beginnt und nicht länger ist. */
	const neue = () => schlange<Brief>({ ersetzt: (neu, alt) => alt.name[0] === neu.name[0] && alt.name.length <= neu.name.length, enthaelt: (eines, anderes) => [eines.name, ...(eines.mit ?? [])].includes(anderes.name) });
	const sekunden = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

	it('kommt nach, mit wachsenden Pausen, sobald es wieder geht, und wer meldete, weiß längst Bescheid', async () => {
		const s = neue();
		const wecker = vi.spyOn(globalThis, 'setTimeout');
		expect(await s.anstellen(brief('A'), true).ausgang).toBe('schweigt');
		expect(da).toEqual([]);
		// Wer jetzt meldet, soll auf diese Gegenstelle nicht eigens warten. Und beenden darf sich Vink auch.
		expect(s.besetzt()).toBe(true);
		await sekunden(0);
		expect(wecker.mock.results.map((r) => (r.value as NodeJS.Timeout).hasRef())).toEqual([false]);
		wecker.mockRestore();
		await sekunden(600);
		expect(versuche).toEqual(['0 A', '5 A spät', '20 A spät', '65 A spät', '185 A spät', '305 A spät', '425 A spät', '545 A spät']);
		geht = true;
		await sekunden(120);
		expect(da).toEqual(['A']);
		await sekunden(3600);
		expect(versuche).toHaveLength(9);
		expect(s.besetzt()).toBe(false);
		// Danach beginnen die Pausen von vorn.
		geht = false;
		versuche = [];
		start = Date.now();
		s.anstellen(brief('B'), true);
		await sekunden(21);
		expect(versuche).toEqual(['0 B', '5 B spät', '20 B spät']);
	});

	it('Eiliges zuerst, sonst der Reihe nach, und Neues ist zugleich der nächste Versuch', async () => {
		const s = neue();
		for (const n of ['a', 'b', 'c']) s.anstellen(brief(n), true);
		s.anstellen(brief('K', { eilt: true }), true);
		await sekunden(1);
		expect(da).toEqual([]);
		geht = true;
		expect(await s.anstellen(brief('z')).ausgang).toBe('ja');
		expect(da).toEqual(['K', 'a', 'b', 'c', 'z']);
	});

	it('unter derselben Marke bleibt die Reihenfolge: Eilt das Spätere, rückt das Frühere mit vor', async () => {
		const s = neue();
		s.anstellen(brief('a'), true);
		s.anstellen(brief('x', { marke: 'm' }), true);
		s.anstellen(brief('b'), true);
		s.anstellen(brief('Y', { marke: 'm', eilt: true }), true);
		s.anstellen(brief('z', { marke: 'm' }), true);
		await sekunden(1);
		geht = true;
		await sekunden(60);
		expect(da).toEqual(['x', 'Y', 'a', 'b', 'z']);
	});

	it('geht es dann immer noch nicht, genügt der eine Versuch, und auch das Neue bleibt', async () => {
		const s = neue();
		for (const n of ['a', 'b']) s.anstellen(brief(n), true);
		await sekunden(1);
		versuche = [];
		expect(await s.anstellen(brief('z'), true).ausgang).toBe('schweigt');
		expect(versuche).toEqual(['1 a spät']);
		geht = true;
		await sekunden(60);
		expect(da).toEqual(['a', 'b', 'z']);
	});

	it('in einer kurzen Störung mit vielen Alarmen wächst die Pause nicht mit jedem davon', async () => {
		const s = neue();
		for (let i = 0; i < 10; i++) {
			s.anstellen(brief(`${i}`), true);
			await sekunden(1);
		}
		versuche = [];
		geht = true;
		await sekunden(5);
		expect(versuche).toHaveLength(10);
		expect(versuche[0]).toBe('14 0 spät');
	});

	it('steht noch nicht fest, ob es jemand anders zustellt, ruht es so lange, und ist es zugestellt, fällt es weg', async () => {
		const s = neue();
		const [a, b] = ['a', 'b'].map((n) => s.anstellen(brief(n)));
		expect([await a.ausgang, await b.ausgang]).toEqual(['schweigt', 'schweigt']);
		geht = true;
		await sekunden(3600);
		// Auch wenn inzwischen etwas Neues durchkommt: Sonst käme es doppelt an.
		await s.anstellen(brief('z')).ausgang;
		expect(da).toEqual(['z']);
		a.behalten(false);
		b.behalten(true);
		await sekunden(5);
		expect(da).toEqual(['z', 'b']);
		expect(s.besetzt()).toBe(false);
	});

	it('was ein Neueres ersetzt, fällt weg, auch wenn das schon anstand, bevor es liegen blieb. Worauf noch jemand wartet, das nicht', async () => {
		const s = neue();
		const erste = offen<Ausgang>();
		s.anstellen(brief('x1', { tun: () => erste.p }), true);
		s.anstellen(brief('x2'), true);
		s.anstellen(brief('y1'), true);
		erste.fertig('schweigt');
		await sekunden(1);
		s.anstellen(brief('y2'), true);
		geht = true;
		await sekunden(20);
		expect(da).toEqual(['x2', 'y2']);
		// Zwei Neue: Auf beide wartet jemand.
		expect(await Promise.all(['x3', 'x4'].map((n) => s.anstellen(brief(n)).ausgang))).toEqual(['ja', 'ja']);
	});

	/** Was mit demselben Zeichen beginnt, gehört hintereinander. */
	const paare = () => schlange<Brief>({ folgt: (neu, alt) => neu.name[0] === alt.name[0] });

	it('was anderswo ankam, bleibt trotzdem, wenn hier noch etwas liegt, hinter das es gehört', async () => {
		const s = paare();
		s.anstellen(brief('a1'), true);
		await sekunden(1);
		const spaeter = ['a2', 'b2'].map((n) => s.anstellen(brief(n)));
		await Promise.all(spaeter.map((p) => p.ausgang));
		for (const p of spaeter) p.behalten(false);
		geht = true;
		await sekunden(60);
		expect(da).toEqual(['a1', 'a2']);
	});

	it('und wird es zu viel, geht auch das mit weg, wohinter es gehört: Sonst käme nur noch der Alarm an und nie sein Ende', async () => {
		const s = paare();
		s.anstellen(brief('a1', { eilt: true }), true);
		s.anstellen(brief('a2'), true);
		const andere = Array.from({ length: 49 }, (_, i) => String.fromCodePoint(0x4e00 + i));
		for (const n of andere) s.anstellen(brief(n, { eilt: true }), true);
		await sekunden(1);
		geht = true;
		await sekunden(120);
		expect(da).toEqual(andere);
	});

	it('Älteres ersetzt nie Neueres: Am Ende gilt, was zuletzt kam', async () => {
		const s = neue();
		for (const n of ['xlang', 'x']) s.anstellen(brief(n), true);
		await sekunden(1);
		geht = true;
		await sekunden(5);
		expect(da).toEqual(['xlang', 'x']);
	});

	it('kommt dieselbe Sache noch einmal, während sie unterwegs ist, geht sie nur einmal hinaus', async () => {
		const s = neue();
		s.anstellen(brief('a'), true);
		await sekunden(1);
		const unterwegs = offen<Ausgang>();
		s.anstellen(brief('b', { tun: () => unterwegs.p }), true);
		await sekunden(10);
		// „a“ scheiterte wieder, „b“ kam nicht dran. Jetzt ist „b“ unterwegs, und dieselbe steht noch einmal an.
		geht = true;
		await sekunden(20);
		const noch = s.anstellen(brief('b'));
		unterwegs.fertig('ja');
		expect(await noch.ausgang).toBe('ja');
		expect(da).toEqual(['a', 'b', 'b']);
		expect(versuche.filter((v) => v.includes('b'))).toEqual([]);
	});

	it('kam eines an, das alles daraus enthält, ist auch das andere da', async () => {
		const s = neue();
		s.anstellen(brief('a', { mit: ['c'] }), true);
		await sekunden(1);
		s.anstellen(brief('c'), true);
		s.anstellen(brief('d'), true);
		await sekunden(1);
		geht = true;
		versuche = [];
		await sekunden(30);
		expect(da).toEqual(['a', 'c', 'd']);
		expect(versuche.map((v) => v.split(' ')[1])).toEqual(['a', 'd']);
	});

	it('mehr als fünfzig bleiben nicht liegen: Zuerst fällt das am wenigsten Eilige weg, davon das Älteste', async () => {
		const s = schlange<Brief>();
		for (let i = 0; i < 40; i++) s.anstellen(brief(`w${i}`), true);
		for (let i = 0; i < 20; i++) s.anstellen(brief(`k${i}`, { eilt: true }), true);
		await sekunden(1);
		geht = true;
		await sekunden(5);
		expect(da).toEqual([...Array.from({ length: 20 }, (_, i) => `k${i}`), ...Array.from({ length: 30 }, (_, i) => `w${i + 10}`)]);
		// Kommt es gerade an, gilt keine Grenze.
		da = [];
		await Promise.all(Array.from({ length: 200 }, (_, i) => s.anstellen(brief(`n${i}`)).ausgang));
		expect(da).toHaveLength(200);
	});

	it('aufgelöst versucht sie nichts mehr, und niemand wartet auf sie', async () => {
		const s = neue();
		const [a, b] = [s.anstellen(brief('a'), true), s.anstellen(brief('b', { tun: () => new Promise(() => {}) }))];
		await a.ausgang;
		s.aufloesen();
		expect(await b.ausgang).toBe('entfaellt');
		versuche = [];
		await sekunden(3600);
		expect(versuche).toEqual([]);
		expect(s.besetzt() && vi.getTimerCount()).toBeFalsy();
	});
});
