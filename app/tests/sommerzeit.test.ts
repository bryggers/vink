/**
 * Zweimal im Jahr hat ein Tag 23 oder 25 Stunden. „Gestern“, „bis morgen,
 * 8 Uhr“ und die Tage im Verlauf richten sich nach dem Kalender, nicht nach
 * 24 Stunden. Verglichen wird mit stumpfem Durchprobieren.
 */
import { describe, expect, it } from 'vitest';
import { naechste_stunde, tag_name, tag_schluessel, tage_seit } from '../src/lib/zeit';

const MINUTE = 60_000;
const uhr = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const berlin = (d: Date) => `${tag_schluessel(d)} ${uhr.format(d)}`;

/** Drei Tage um beide Umstellungen, alle halbe Stunde. */
const ZEITEN = ['2027-03-27T00:00:00Z', '2026-10-24T00:00:00Z', '2026-12-31T00:00:00Z', '2028-02-28T00:00:00Z'].flatMap((ab) =>
	Array.from({ length: 144 }, (_, i) => new Date(Date.parse(ab) + i * 30 * MINUTE))
);

it('„bis morgen, 8 Uhr“ ist das nächste Mal, dass die Uhr acht zeigt, frühestens in einer Stunde', () => {
	for (const jetzt of ZEITEN) {
		let t = Math.floor(jetzt.getTime() / MINUTE) * MINUTE + 60 * MINUTE;
		do t += 30 * MINUTE;
		while (uhr.format(new Date(t)) !== '08:00');
		// Auf die halbe Stunde genau gesucht: Um 6:30 und um 7:00 ist acht Uhr „zu nah“ oder gerade nicht mehr.
		expect(naechste_stunde(8, jetzt).toISOString(), berlin(jetzt)).toBe(new Date(t).toISOString());
	}
});

describe('Kalendertage', () => {
	it('„Gestern“ ist der Tag vor heute, auch wenn er 23 oder 25 Stunden hatte', () => {
		for (const jetzt of ZEITEN) {
			const heute = tag_schluessel(jetzt);
			for (let h = 0; h < 72; h++) {
				const d = new Date(jetzt.getTime() - h * 3600_000);
				const tage = (Date.parse(`${heute}T00:00:00Z`) - Date.parse(`${tag_schluessel(d)}T00:00:00Z`)) / 86400_000;
				expect(tage_seit(d, jetzt)).toBe(tage);
				const name = tag_name(d, jetzt);
				expect(tage === 0 ? name === 'Heute' : tage === 1 ? name === 'Gestern' : !['Heute', 'Gestern'].includes(name), `${berlin(d)} um ${berlin(jetzt)}: ${name}`).toBe(true);
			}
		}
	});
});
