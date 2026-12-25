import { describe, expect, it } from 'vitest';
import { mit_schwelle, zerlegen } from '../src/lib/ausdruck';
import { GRUPPEN } from '../werkzeuge/probewelt/regeln.mjs';
import { eingabe_einheit, eingabe_lesen, eingabe_wert, nachrechnen, raster } from '../src/lib/schwelle';

const REGELN: { name: string; query: string }[] = GRUPPEN.flatMap((g) => g.regeln);

describe('Schwelle ersetzen', () => {
	it('tauscht genau die Zahl hinter dem Vergleich', () => {
		expect(mit_schwelle('node_load1 > 4', 6)).toBe('node_load1 > 6');
		expect(mit_schwelle('(a / b) * 100 >= 85', 90)).toBe('(a / b) * 100 >= 90');
		expect(mit_schwelle('round((lag(x[30d]) > 172800) * on(a) group_left info, 60)', 259200)).toBe(
			'round((lag(x[30d]) > 259200) * on(a) group_left info, 60)'
		);
	});
	it('lässt Ausdrücke ohne einfache Schwelle in Ruhe', () => {
		expect(mit_schwelle('up == 0 or absent(up)', 1)).toBeNull();
		expect(mit_schwelle('absent_over_time(x[15m])', 1)).toBeNull();
		expect(mit_schwelle('a > 1', NaN)).toBeNull();
	});
	it('geht bei jeder Regel mit Schwelle und ergibt mit derselben Zahl wieder dieselbe Zerlegung', () => {
		let n = 0;
		for (const r of REGELN) {
			const z = zerlegen(r.query);
			if (z.schwelle === null) {
				expect(mit_schwelle(r.query, 1)).toBeNull();
				continue;
			}
			n++;
			const neu = mit_schwelle(r.query, z.schwelle)!;
			expect(zerlegen(neu)).toEqual(z);
			expect(zerlegen(mit_schwelle(r.query, 12345)!).schwelle).toBe(12345);
		}
		expect(n).toBeGreaterThan(10);
	});
});

describe('Nachrechnen', () => {
	const folge = (ab: number, n: number, schritt = 60) => Array.from({ length: n }, (_, i) => ab + i * schritt);
	it('zählt nur Folgen, die die Wartezeit erreichen', () => {
		// 10 Minuten am Stück, dann Lücke, dann 3 Minuten.
		const t = [...folge(1_800_000_000, 11), ...folge(1_800_003_600, 4)];
		expect(nachrechnen([t], 300, 60)).toMatchObject({ alarme: 1, serien: 1, dauer: 360 });
		expect(nachrechnen([t], 0, 60)).toMatchObject({ alarme: 2, serien: 1 });
		expect(nachrechnen([t], 900, 60)).toMatchObject({ alarme: 0, serien: 0, dauer: 0 });
	});
	it('zählt Serien getrennt und je Tag', () => {
		const e = nachrechnen([folge(1_800_000_000, 6), folge(1_800_000_000, 6), []], 120, 60);
		expect(e.alarme).toBe(2);
		expect(e.serien).toBe(2);
		expect(Object.values(e.je_tag)).toEqual([2]);
	});
	it('wählt das Raster nach der Wartezeit', () => {
		expect(raster(300)).toBe(60);
		expect(raster(1800)).toBe(300);
	});
});

describe('Eingabe', () => {
	it('nimmt die Einheit der Anzeige', () => {
		expect(eingabe_einheit('dauer', 172800)).toEqual({ faktor: 86400, text: 'Tage' });
		expect(eingabe_einheit('dauer', 900)).toEqual({ faktor: 60, text: 'Min.' });
		expect(eingabe_einheit('dauer', 30)).toEqual({ faktor: 1, text: 'Sek.' });
		expect(eingabe_einheit('anteil', 0.9)).toEqual({ faktor: 0.01, text: '%' });
		expect(eingabe_einheit('bytes', 5 * 1024 ** 3)).toEqual({ faktor: 1024 ** 3, text: 'GiB' });
		expect(eingabe_einheit('zahl', 70, '°C')).toEqual({ faktor: 1, text: '°C' });
	});
	it('versteht, was jemand tippt', () => {
		for (const [s, n] of [['80', 80], ['80 %', 80], ['0,5', 0.5], ['0.5', 0.5], [',5', 0.5], ['1.234,5', 1234.5], ['1.234.567,5 GiB', 1234567.5], ['-3', -3], ['+4', 4], ['12 Min.', 12], ['91\u00a0%', 91], [' 70°C ', 70]] as const) expect(eingabe_lesen(s), s).toBe(n);
		for (const s of ['', ' ', '%', 'viel', '1,2,3', '3-4', '1e5']) expect(eingabe_lesen(s), s).toBeNull();
	});
	it('rundet die Vorgabe', () => {
		expect(eingabe_wert(0.9, 0.01)).toBe('90');
		expect(eingabe_wert(172800, 86400)).toBe('2');
	});
});
