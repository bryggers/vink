/** Vink bleibt über Mitternacht offen, hier von Silvester auf Neujahr: Was heute war, ist dann gestern, und was von selbst beginnt oder endet, tut das auch auf der Seite. */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { letzte_tage } from '#lib/kalender';
import { bis } from '#lib/stumm';
import { nach_tagen } from '#lib/tage';
import { in_ruhe, tage_seit, zeitpunkt } from '#lib/zeit';

const um = (zeit: string) => vi.setSystemTime(zeit);
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());
const [VORHER, NACHHER] = ['2026-12-31T23:59:30+01:00', '2027-01-01T00:00:30+01:00'];

describe('Der Verlauf', () => {
	const alarme = ['2027-01-01T00:00:10+01:00', '2026-12-31T23:58:00+01:00', '2026-12-31T00:01:00+01:00', '2026-12-30T23:59:00+01:00', '2026-12-20T15:00:00+01:00'].map((beginn, id) => ({ id, beginn }));
	const sicht = (l: typeof alarme) => nach_tagen(l, (a) => a.beginn, new Date()).map((t) => `${t.name}: ${t.eintraege.map((a) => a.id).join(' ')}`);
	it('nennt den 31. Dezember bis Mitternacht „Heute“ und danach „Gestern“', () => {
		um(VORHER);
		expect(sicht(alarme.slice(1))).toEqual(['Heute: 1 2', 'Gestern: 3', 'So., 20. Dez.: 4']);
		um(NACHHER);
		expect(sicht(alarme)).toEqual(['Heute: 0', 'Gestern: 1 2', 'Mi., 30. Dez.: 3', 'So., 20. Dez.: 4']);
	});
	it('die Säulen rücken um Mitternacht einen Tag weiter', () => {
		um(VORHER);
		expect([letzte_tage(new Date(), 30)[0], letzte_tage(new Date(), 30).at(-1)]).toEqual(['2026-12-02', '2026-12-31']);
		um(NACHHER);
		expect([letzte_tage(new Date(), 30)[0], letzte_tage(new Date(), 30).at(-1)]).toEqual(['2026-12-03', '2027-01-01']);
	});
});

it('„Bis morgen, 8 Uhr“, die Nachtruhe und „zuletzt“ gehen über das Jahr hinweg', () => {
	um('2026-12-31T18:59:00+01:00');
	expect(bis('morgen')?.toISOString()).toBe('2027-01-01T07:00:00.000Z');
	expect([zeitpunkt('2027-01-01T08:00:00+01:00'), in_ruhe(22, 7)]).toEqual(['Fr., 1. Jan., 08:00', false]);
	for (const t of [VORHER, NACHHER, '2027-01-01T06:59:59+01:00']) expect((um(t), in_ruhe(22, 7)), t).toBe(true);
	um('2027-01-01T07:00:00+01:00');
	expect([in_ruhe(22, 7), tage_seit('2026-12-31T23:59:00+01:00')]).toEqual([false, 1]);
});

describe('Offene Seiten', () => {
	const seiten = readdirSync('src/routes', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('+page.svelte')).map((f) => ({ f, text: readFileSync(`src/routes/${f}`, 'utf8') }));
	const sieht_nach = (text: string) => /\balle\(\d+_000, nachsehen\)/.test(text);
	it('rechnen mit einer Uhr, die weiterläuft, oder laden regelmäßig neu, nie nur mit der Zeit, zu der sie kamen', () => {
		const mit_zeit = seiten.filter((s) => /\bdata\.jetzt\b/.test(s.text));
		expect(mit_zeit.length).toBeGreaterThan(6);
		for (const { f, text } of mit_zeit) expect(sieht_nach(text) || !/\bdata\.jetzt\b/.test(text.replaceAll('laufende_zeit(() => data.jetzt)', '')), f).toBe(true);
	});
	it('sehen von selbst nach, wo eine Schaltung beginnen oder enden kann', () => {
		for (const f of ['aktiv/+page.svelte', 'stumm/+page.svelte', 'regeln/regel/[gruppe]/[name]/+page.svelte']) expect(seiten.find((s) => s.f === f)?.text, f).toSatisfy((t: string) => sieht_nach(t));
	});
});
