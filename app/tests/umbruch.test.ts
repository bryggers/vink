/** Zahl und Einheit bleiben in einer Zeile (lib/umbruch.ts). `~` steht hier für das geschützte Leerzeichen. */
import { describe, expect, it } from 'vitest';
import { fest, schlicht } from '../src/lib/umbruch';

const lesbar = (s: string) => s.replaceAll('\u00a0', '~');

describe('fest', () => {
	it.each([
		['/daten auf nas ist zu 91 % voll.', '/daten auf nas ist zu 91~% voll.'],
		['Fensterkontakt Bad ist seit 2 Tagen stumm.', 'Fensterkontakt Bad ist seit 2~Tagen stumm.'],
		['cloud.example.org: noch 9 Tage.', 'cloud.example.org: noch 9~Tage.'],
		['Leitung schafft 4,5 Mbit/s statt 50 Mbit/s', 'Leitung schafft 4,5~Mbit/s statt 50~Mbit/s'],
		['nas: 47 °C, 3 GiB frei, 1 Std. 20 Min. her', 'nas: 47~°C, 3~GiB frei, 1~Std. 20~Min. her'],
		['Node down for more than 5 minutes', 'Node down for more than 5~minutes'],
		['Bewegungsmelder Flur 4 % · AAA × 2, keine im Vorrat', 'Bewegungsmelder Flur 4~%~· AAA × 2, keine im Vorrat']
	])('%s', (roh, soll) => {
		expect(lesbar(fest(roh))).toBe(soll);
		expect(schlicht(fest(roh))).toBe(roh);
	});

	it('lässt alles andere, wie es kam', () => {
		for (const s of ['Port 443 antwortet nicht', '3 Minderjährige', 'Raum 2 hat 4 Türen', 'PlatteFastVoll', 'IPv4 und IPv6', '']) expect(fest(s)).toBe(s);
	});
});
