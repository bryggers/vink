/** Rechnen für Gesten (lib/feder.ts): Gummiband, Loslassen, Feder. */
import { describe, expect, it } from 'vitest';
import { auf_bahn, bahn, feder, geht_weiter, gummiband, gummiband_tempo, gummiband_weg, projektion, TAKT, type Feder } from '#lib/feder';

const BLATT: Feder = { antwort: 350, daempfung: 1 };
const WIPPT: Feder = { antwort: 500, daempfung: 0.6 };

describe('Gummiband', () => {
	it('rechnet wie UIScrollView: D·c·x / (D + c·x) mit c = 0,55', () => {
		expect(gummiband(100, 852)).toBeCloseTo((852 * 55) / (852 + 55), 6);
		expect(gummiband(-100, 852)).toBeCloseTo(-gummiband(100, 852), 9);
	});

	it('gibt am Anfang gut zur Hälfte nach, wird immer zäher und reicht nie bis zum Platz', () => {
		expect(gummiband(1, 800)).toBeCloseTo(0.55, 2);
		let vorher = 0;
		let schritt = 1;
		for (let x = 10; x <= 5000; x += 10) {
			const y = gummiband(x, 90);
			expect(y).toBeGreaterThan(vorher);
			expect(y - vorher).toBeLessThan(schritt * 10);
			schritt = (y - vorher) / 10;
			vorher = y;
		}
		expect(vorher).toBeLessThan(90);
	});

	it('lässt sich umkehren: Wer in die Dehnung greift, verschiebt nichts', () => {
		for (const [weg, platz] of [[40, 90], [-150, 361], [300, 852]]) expect(gummiband_weg(gummiband(weg, platz), platz)).toBeCloseTo(weg, 6);
		// Weiter als der Platz gibt es nicht, auch nicht nach einem Überschwinger.
		expect(Number.isFinite(gummiband_weg(500, 90))).toBe(true);
	});

	it('nimmt vom Tempo so viel mit, wie sich das Element wirklich bewegt', () => {
		const [weg, platz, dx] = [120, 361, 0.001];
		expect(gummiband_tempo(weg, 1, platz)).toBeCloseTo((gummiband(weg + dx, platz) - gummiband(weg, platz)) / dx, 3);
	});

	it('ohne Platz bewegt sich nichts', () => {
		for (const f of [gummiband(50, 0), gummiband_weg(50, 0), gummiband_tempo(50, 1, 0), gummiband(0, 90)]) expect(f).toBe(0);
	});
});

describe('Loslassen', () => {
	it('projiziert wie bei schnellem Auslaufen: 1.000 pt/s kommen noch 99 pt weit', () => {
		expect(projektion(1)).toBeCloseTo(99, 6);
	});

	it.each([
		['ein Schnipp über 50 px in 70 ms', 40, 50 / 70, true],
		['dieselben 50 px langsam', 40, 50 / 900, false],
		['weit gezogen und stehen geblieben', 130, 0, true],
		['weit gezogen, dann kurz zurückgeschnippt', 400, -0.6, false],
		['weit gezogen, der Finger zittert beim Abheben zurück', 400, -0.05, true],
		['gar nicht bewegt', 0, 0, false]
	])('%s', (_, lage, tempo, weiter) => expect(geht_weiter(lage, tempo, 90)).toBe(weiter));
});

describe('Feder', () => {
	it.each([BLATT, WIPPT])('beginnt da, wo es steht, mit dem Tempo des Fingers, und endet am Ziel (%o)', (f) => {
		const a = feder(f, 300, 0, 0.8, 0);
		expect(a.lage).toBeCloseTo(300, 9);
		expect(a.tempo).toBeCloseTo(0.8, 9);
		expect(feder(f, 300, 0, 0.8, 3000).lage).toBeCloseTo(0, 3);
	});

	it.each([BLATT, WIPPT])('das Tempo ist die Ableitung der Lage (%o)', (f) => {
		for (const t of [10, 60, 150, 400]) {
			const d = (feder(f, 300, 0, -0.5, t + 0.01).lage - feder(f, 300, 0, -0.5, t - 0.01).lage) / 0.02;
			expect(feder(f, 300, 0, -0.5, t).tempo).toBeCloseTo(d, 4);
		}
	});

	it('mit Dämpfung 1 schwingt sie aus dem Stand nicht über', () => {
		for (let t = 0; t < 1200; t += 8) expect(feder(BLATT, 300, 0, 0, t).lage).toBeGreaterThanOrEqual(0);
	});

	it('mit weniger Dämpfung schon', () => {
		const lagen = Array.from({ length: 100 }, (_, i) => feder(WIPPT, 300, 0, 0, i * 10).lage);
		expect(Math.min(...lagen)).toBeLessThan(-5);
	});
});

describe('Bahn', () => {
	it('beginnt beim Start, endet genau am Ziel und ist nach gut einer halben Sekunde da', () => {
		const b = bahn(BLATT, 800, 0, 0);
		expect(b[0]).toBe(800);
		expect(b.at(-1)).toBe(0);
		expect((b.length - 1) * TAKT).toBeGreaterThan(300);
		expect((b.length - 1) * TAKT).toBeLessThan(700);
	});

	it('hört draußen auf, statt unsichtbar auszulaufen, und ist mit Schwung früher dort', () => {
		const ruhig = bahn(BLATT, 100, 920, 0, 800);
		const schwung = bahn(BLATT, 100, 920, 2, 800);
		expect(ruhig.at(-1)).toBe(800);
		expect(Math.max(...ruhig)).toBe(800);
		expect(schwung.length).toBeLessThan(ruhig.length);
		expect((ruhig.length - 1) * TAKT).toBeLessThan(320);
	});

	it('schon draußen: ein Schritt', () => {
		expect(bahn(BLATT, 810, 920, 0, 800)).toEqual([810, 800]);
	});

	it('kehrt mitten in der Bewegung ohne Sprung um: gleiche Lage, gleiches Tempo', () => {
		const hinein = bahn(BLATT, 800, 0, 0);
		for (const t of [40, 90, 160, 250]) {
			const s = auf_bahn(hinein, t);
			const hinaus = bahn(BLATT, s.lage, 920, s.tempo, 800);
			expect(hinaus[0]).toBe(s.lage);
			// Der erste Schritt geht noch in die alte Richtung oder ist kleiner als der letzte davor.
			expect(Math.abs(hinaus[1] - hinaus[0])).toBeLessThan(Math.abs(s.tempo) * TAKT + 0.5 * 0.00035 * 900 * TAKT * TAKT);
		}
	});

	it('wird so gelesen, wie der Browser sie zeigt: gerade zwischen den Stützstellen', () => {
		const b = [0, 10, 30];
		expect(auf_bahn(b, TAKT / 2)).toEqual({ lage: 5, tempo: 10 / TAKT });
		expect(auf_bahn(b, TAKT * 1.5).lage).toBeCloseTo(20, 9);
		expect(auf_bahn(b, 9999)).toEqual({ lage: 30, tempo: 0 });
		expect(auf_bahn(b, -5).lage).toBe(0);
	});
});
