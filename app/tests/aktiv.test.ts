/**
 * Die Zeile unter „Aktiv“ (lib/aktiv.ts). Das Schlimmste wäre „Alles ruhig“
 * über einem kritischen Alarm, den nur jemand stummgeschaltet hat.
 */
import { describe, expect, it } from 'vitest';
import { zeile_aktiv } from '../src/lib/aktiv';
import { schlicht } from '../src/lib/umbruch';

type Alarm = { schwere: string; unterdrueckt: boolean };
const laut = (schwere: string, n = 1): Alarm[] => Array.from({ length: n }, () => ({ schwere, unterdrueckt: false }));
const stumm = (schwere: string, n = 1): Alarm[] => Array.from({ length: n }, () => ({ schwere, unterdrueckt: true }));

/** Wie man es liest, Rotes in Sternen. `null`: Dort steht „Alles ruhig“. */
const lesen = (alarme: Alarm[]) => {
	const z = zeile_aktiv(alarme);
	return z && schlicht(z.map((t) => (t.rot ? `*${t.text}*` : t.text)).join(''));
};

describe('Laute Alarme', () => {
	it.each([
		['einer', laut('warning'), '1 Alarm aktiv.'],
		['einer, und der ist kritisch', laut('critical'), '1 Alarm aktiv, *1 kritisch*.'],
		['neun, davon einer kritisch', [...laut('critical'), ...laut('warning', 5), ...laut('info', 3)], '9 Alarme aktiv, *1 kritisch*.'],
		['alle kritisch', laut('critical', 3), '3 Alarme aktiv, *alle kritisch*.'],
		['neben stummen: Die zählen nicht mit', [...laut('warning', 2), ...stumm('critical'), ...stumm('info', 4)], '2 Alarme aktiv.']
	])('%s', (_, alarme, satz) => expect(lesen(alarme)).toBe(satz));
});

describe('Nur Stummes', () => {
	it.each([
		['ein kritischer', stumm('critical'), '*1 kritischer Alarm aktiv*, stummgeschaltet.'],
		['zwei kritische', stumm('critical', 2), '*2 kritische Alarme aktiv*, stummgeschaltet.'],
		['ein kritischer neben Warnungen: Gezählt wird nur er', [...stumm('warning', 6), ...stumm('critical')], '*1 kritischer Alarm aktiv*, stummgeschaltet.'],
		['Warnungen und Hinweise lassen es ruhig sein', [...stumm('warning', 6), ...stumm('info')], null],
		['gar nichts', [], null]
	])('%s', (_, alarme, satz) => expect(lesen(alarme)).toBe(satz));
});

it('hält jede Zahl bei ihrem Wort', () => {
	for (const alarme of [laut('critical'), laut('warning', 9), stumm('critical', 12)]) {
		expect(zeile_aktiv(alarme)!.map((t) => t.text).join('')).not.toMatch(/\d /);
	}
});
