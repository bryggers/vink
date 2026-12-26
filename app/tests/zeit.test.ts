import { describe, expect, it } from 'vitest';
import { ausgeschrieben, dauer, gruss, in_ruhe, tage_seit, vor, zeitpunkt, zeitraum } from '../src/lib/zeit';

describe('gruss', () => {
	it('richtet sich nach der Uhrzeit der eingestellten Zone', () => {
		expect(gruss(new Date('2026-12-18T06:30:00Z'))).toBe('Guten Morgen'); // 07:30
		expect(gruss(new Date('2026-12-18T12:00:00Z'))).toBe('Hallo');
		expect(gruss(new Date('2026-12-18T18:00:00Z'))).toBe('Guten Abend'); // 19:00
		expect(gruss(new Date('2026-12-18T23:30:00Z'))).toBe('Gute Nacht'); // 00:30
		expect(gruss(new Date('2026-07-01T03:30:00Z'))).toBe('Guten Morgen'); // Sommerzeit 05:30
	});
});

describe('tage_seit', () => {
	it('zählt Kalendertage der eingestellten Zone, nicht 24-Stunden-Blöcke', () => {
		const jetzt = new Date('2026-12-18T07:00:00Z');
		expect(tage_seit('2026-12-18T00:30:00Z', jetzt)).toBe(0);
		expect(tage_seit('2026-12-17T22:30:00Z', jetzt)).toBe(1); // 23:30 am 17.
		expect(tage_seit('2026-12-15T12:00:00Z', jetzt)).toBe(3);
	});
});

describe('ausgeschrieben', () => {
	const STUNDE = 3600_000;
	it.each([
		[45_000, '45 Sekunden'],
		[60_000, '1 Minute'],
		[65 * 60_000, '1 Stunde 5 Minuten'],
		[26 * STUNDE, '1 Tag 2 Stunden'],
		[76 * STUNDE, '3 Tage 4 Stunden']
	])('%i ms', (ms, worte) => expect(ausgeschrieben(dauer(ms))).toBe(worte));

	it('beugt, was hinter „seit“, „vor“ und „in“ steht', () => {
		expect(ausgeschrieben(`Seit ${dauer(76 * STUNDE)}, noch ${dauer(48 * STUNDE)}`)).toBe('Seit 3 Tagen 4 Stunden, noch 2 Tage');
		expect(ausgeschrieben(vor('2026-12-14T12:00:00Z', new Date('2026-12-18T12:00:00Z')))).toBe('vor 4 Tagen');
	});

	it('nennt Wochentag und Monat beim Namen', () => {
		const um = (tag: string) => ausgeschrieben(`Stumm bis ${zeitpunkt(`${tag}T13:32:00Z`, new Date('2027-07-01T12:00:00Z'))}`);
		expect(um('2026-12-15')).toBe('Stumm bis Dienstag, 15. Dezember, 14:32');
		// So schreibt es Safari.
		expect(ausgeschrieben('Stumm bis Fr. 1. Jan., 15:42')).toBe('Stumm bis Freitag, 1. Januar, 15:42');
		// Kein Tag im Jahr behält eine Abkürzung.
		const ganz = /^Stumm bis (Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag), \d+\. (Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember), 1[45]:32$/;
		for (let t = 0; t < 365; t++) expect(um(new Date(Date.UTC(2026, 0, 1 + t)).toISOString().slice(0, 10))).toMatch(ganz);
	});

	it('lässt alles andere, wie es ist', () => {
		for (const t of ['/daten auf nas ist zu 91 % voll.', 'Do it. 5 Min', 'Samstag', 'in 30 Tagen: 9-mal', 'nextcloud antwortet seit neun Minuten nicht.']) expect(ausgeschrieben(t)).toBe(t);
	});
});

describe('in_ruhe', () => {
	// 18. Dezember: Winterzeit, Berlin = UTC+1.
	const um = (h: number) => new Date(Date.UTC(2026, 11, 18, (h + 23) % 24, 30));
	it('über Mitternacht', () => {
		expect(in_ruhe(22, 7, um(23))).toBe(true);
		expect(in_ruhe(22, 7, um(3))).toBe(true);
		expect(in_ruhe(22, 7, um(7))).toBe(false);
		expect(in_ruhe(22, 7, um(21))).toBe(false);
		expect(in_ruhe(22, 7, um(22))).toBe(true);
	});
	it('am Tag und aus', () => {
		expect(in_ruhe(13, 15, um(14))).toBe(true);
		expect(in_ruhe(13, 15, um(15))).toBe(false);
		expect(in_ruhe(null, null, um(3))).toBe(false);
		expect(in_ruhe(5, 5, um(5))).toBe(false);
	});
});

describe('Von wann bis wann', () => {
	const jetzt = new Date('2026-12-20T12:00:00Z');
	it.each([
		['heute', '2026-12-20T09:05:10Z', '2026-12-20T09:20:00Z', '10:05 bis 10:20'],
		['keine Minute lang', '2026-12-20T09:05:10Z', '2026-12-20T09:05:50Z', '10:05'],
		['an einem anderen Tag, nie „Gestern“: Gelesen wird es vielleicht erst morgen', '2026-12-19T20:50:00Z', '2026-12-19T20:55:00Z', 'Sa., 19. Dez., 21:50 bis 21:55'],
		['über Mitternacht', '2026-12-19T22:50:00Z', '2026-12-19T23:10:00Z', 'Sa., 19. Dez., 23:50 bis 00:10'],
		['über Tage', '2026-12-17T22:50:00Z', '2026-12-18T23:10:00Z', 'Do., 17. Dez., 23:50 bis Sa., 19. Dez., 00:10'],
		['genau einen Tag lang', '2026-12-19T09:05:00Z', '2026-12-20T09:05:00Z', 'Sa., 19. Dez., 10:05 bis 10:05']
	])('%s', (_, von, bis, soll) => expect(zeitraum(von, bis, jetzt)).toBe(soll));
});
