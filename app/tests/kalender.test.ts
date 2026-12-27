/** Tage und Uhrzeiten nach dem Kalender der eingestellten Zone (lib/kalender.ts), rund um die Zeitumstellung. */
import { afterEach, describe, expect, it } from 'vitest';
import { an_der_wand, kalendertag, letzte_tage } from '#lib/kalender';
import { tag_schluessel, uhrzeit } from '#lib/zeit';

describe('Die letzten Tage', () => {
	// Am Ende der Sommerzeit hat ein Tag 25 Stunden: Mit 24 Stunden gerechnet kam er doppelt, und die Seite brach ab.
	for (const [was, jetzt, heute] of [
		['am Abend der Umstellung im Herbst', '2026-10-25T22:30:00Z', '2026-10-25'],
		['vier Wochen später, spät am Abend', '2026-11-20T22:30:00Z', '2026-11-20'],
		['in der Nacht nach der Umstellung im Frühling', '2027-03-28T22:30:00Z', '2027-03-29'],
		['kurz nach Mitternacht, in UTC noch gestern', '2026-12-23T23:10:00Z', '2026-12-24'],
		['über den Jahreswechsel', '2027-01-03T12:00:00Z', '2027-01-03']
	] as const) {
		it(`sind lückenlos und kommen je einmal: ${was}`, () => {
			const tage = letzte_tage(new Date(jetzt), 30);
			expect(tage).toHaveLength(30);
			expect(new Set(tage).size).toBe(30);
			expect(tage.at(-1)).toBe(heute);
			for (let i = 1; i < tage.length; i++) expect(Date.parse(tage[i]) - Date.parse(tage[i - 1])).toBe(86400_000);
		});
	}

	it('kennt morgen auch an einem Tag mit 25 Stunden', () => {
		// 25. Oktober, 0:30 Uhr: 24 Stunden später ist noch derselbe Tag.
		expect(kalendertag(new Date('2026-10-24T22:30:00Z'), 1)).toBe('2026-10-26');
		expect(kalendertag('2026-12-31T12:00:00Z', 1)).toBe('2027-01-01');
	});
});

describe('Tag und Uhrzeit aus einem Formular', () => {
	const zone = process.env.TZ;
	afterEach(() => (process.env.TZ = zone));

	it('meinen die eingestellte Zone, auch wenn das Gerät woanders steht', () => {
		for (const geraet of ['Europe/Berlin', 'America/New_York', 'Asia/Tokyo']) {
			process.env.TZ = geraet;
			expect(an_der_wand('2026-12-24', '10:00').toISOString()).toBe('2026-12-24T09:00:00.000Z');
			expect(an_der_wand('2026-07-01', '00:05').toISOString()).toBe('2026-06-30T22:05:00.000Z');
		}
	});

	it('stimmen vor und nach jeder Zeitumstellung', () => {
		for (const [tag, zeit] of [['2026-10-24', '23:30'], ['2026-10-25', '00:30'], ['2026-10-25', '01:59'], ['2026-10-25', '03:00'], ['2026-10-25', '23:59'], ['2027-03-28', '00:00'], ['2027-03-28', '01:55'], ['2027-03-28', '03:00'], ['2027-03-28', '12:00'], ['2026-12-31', '23:55']]) {
			const d = an_der_wand(tag, zeit);
			expect(`${tag_schluessel(d)} ${uhrzeit(d)}`).toBe(`${tag} ${zeit}`);
		}
		// Die Stunde, die es im Frühling nicht gibt, liegt danach und nicht irgendwo.
		expect(['01:30', '03:30']).toContain(uhrzeit(an_der_wand('2027-03-28', '02:30')));
	});

	it('sind ungültig, solange ein Feld leer ist', () => {
		expect(an_der_wand('', '10:00').getTime()).toBeNaN();
		// Wer das Jahr am Mac tippt, ist erst im Jahr 2, dann im Jahr 20.
		for (const j of ['0002', '0020', '0202']) expect(an_der_wand(`${j}-01-15`, '10:00').getTime()).toBeNaN();
		expect(an_der_wand('2027-01-15', '10:00').toISOString()).toBe('2027-01-15T09:00:00.000Z');
		expect(an_der_wand('2026-12-24', '').getTime()).toBeNaN();
	});
});
