import { describe, expect, it } from 'vitest';
import { dauer_vorlesen, gruss, in_ruhe, tage_seit } from '../src/lib/zeit';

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

describe('dauer_vorlesen', () => {
	it('sagt „1 Stunde“ statt „1 Stunden“', () => {
		expect(dauer_vorlesen(65 * 60_000)).toBe('1 Stunde 5 Minuten');
		expect(dauer_vorlesen(26 * 3600_000)).toBe('1 Tag 2 Stunden');
		expect(dauer_vorlesen(60_000)).toBe('1 Minute');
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
