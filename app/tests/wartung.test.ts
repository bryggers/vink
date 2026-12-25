import { describe, expect, it } from 'vitest';
import { bereiche_bilden, type Bereich } from '../src/lib/bereiche';
import { abgleicher_fuer, kommentar, kommentar_lesen, passt, pruefen, umfang_lesen, umfang_text, type Umfeld } from '../src/lib/wartung';
import { GRUPPEN } from '../werkzeuge/probewelt/regeln.mjs';

const eigene: Bereich[] = [
	{ schluessel: 'technik', name: 'Technik', gruppen: ['server', 'speicher'] },
	{ schluessel: 'apps', name: 'Anwendungen', gruppen: ['anwendungen', 'vink'] },
	{ schluessel: 'haus', name: 'Haus', gruppen: ['funk'], label: { name: 'quelle', wert: 'ha' } }
];
const regeln = GRUPPEN.flatMap((g) => g.regeln.map((r) => ({ gruppe: g.name, name: r.name })));
const umfeld = (x: Partial<Umfeld> = {}): Umfeld => ({
	bereiche: bereiche_bilden(eigene, GRUPPEN.map((g) => g.name)),
	gruppen_label: true,
	regeln,
	...x
});

/** Wie ein Alarm aus vmalert bzw. Prometheus aussieht. */
const mit = (gruppe: string | null) => (l: Record<string, string>) => (gruppe ? { ...l, alertgroup: gruppe } : l);
const trifft = (saetze: ReturnType<typeof abgleicher_fuer>, l: Record<string, string>) => saetze.some((s) => passt(s, l));

describe('Kommentar', () => {
	it('trägt Anlass und Kennung hin und zurück', () => {
		expect(kommentar_lesen(kommentar('Stromausfall', 'k3x9qa'))).toEqual({ anlass: 'Stromausfall', kennung: 'k3x9qa' });
		expect(kommentar_lesen('Vink: Wartung')).toBeNull();
	});
});

describe.each([
	['vmalert', true],
	['Prometheus', false]
])('abgleicher_fuer (%s)', (_, gruppen_label) => {
	const u = umfeld({ gruppen_label });
	const an = (g: string) => mit(gruppen_label ? g : null);
	const last = an('server')({ alertname: 'LastHoch', severity: 'warning' });
	const strom = an('server')({ alertname: 'UsvAufAkku', severity: 'critical' });
	const internet = an('netzwerk')({ alertname: 'InternetWeg', severity: 'critical' });
	const haus = { alertname: 'BatterieSchwach', quelle: 'ha', severity: 'warning' };
	const waechter = an('vink')({ alertname: 'VinkMeldetKeineZahlen', severity: 'critical' });
	const vink_weg = an('anwendungen')({ alertname: 'AnwendungNichtErreichbar', app: 'vink', severity: 'critical' });
	const cloud_weg = an('anwendungen')({ alertname: 'AnwendungNichtErreichbar', app: 'nextcloud', severity: 'critical' });

	it('„Alle Bereiche außer Kritischem“ trifft Warnungen, nicht Kritisches', () => {
		const s = abgleicher_fuer({ alle: true, bereiche: [], kritisch: false }, u);
		expect(s).toHaveLength(1);
		expect(trifft(s, last)).toBe(true);
		expect(trifft(s, haus)).toBe(true);
		expect(trifft(s, strom)).toBe(false);
	});

	it('Auswahl trifft nur die gewählten Bereiche, Alarme ohne Regel über ihr Label', () => {
		const s = abgleicher_fuer({ alle: false, bereiche: ['technik', 'haus'], kritisch: true }, u);
		expect(s).toHaveLength(2);
		expect(trifft(s, last)).toBe(true);
		expect(trifft(s, strom)).toBe(true);
		expect(trifft(s, haus)).toBe(true);
		expect(trifft(s, internet)).toBe(false);
	});

	it('lässt die Alarme über Vink selbst immer laut', () => {
		const s = abgleicher_fuer({ alle: true, bereiche: [], kritisch: true }, u);
		expect(trifft(s, waechter)).toBe(false);
		expect(trifft(s, vink_weg)).toBe(false);
		const apps = abgleicher_fuer({ alle: false, bereiche: ['apps'], kritisch: true }, u);
		expect(trifft(apps, cloud_weg)).toBe(true);
		expect(trifft(apps, vink_weg)).toBe(false);
		expect(trifft(apps, waechter)).toBe(false);
	});

	it('kennt andere Schreibweisen von kritisch', () => {
		const s = abgleicher_fuer({ alle: true, bereiche: [], kritisch: false }, u);
		for (const severity of ['critical', 'page', 'CRITICAL', ' Critical ', 'P1']) expect(trifft(s, { alertname: 'X', severity })).toBe(false);
		expect(trifft(s, { alertname: 'X', severity: 'warning' })).toBe(true);
		expect(trifft(s, { alertname: 'X' })).toBe(true);
	});

	it('lässt sich in Worten zurücklesen', () => {
		expect(umfang_text(umfang_lesen(abgleicher_fuer({ alle: false, bereiche: ['technik', 'haus'], kritisch: true }, u), u))).toBe('Technik, Haus\u00a0· auch Kritisches');
		expect(umfang_text(umfang_lesen(abgleicher_fuer({ alle: true, bereiche: [], kritisch: false }, u), u))).toBe('Alle Bereiche\u00a0· außer Kritischem');
	});

	it('ergibt nichts, wenn die Auswahl nichts trifft', () => {
		expect(abgleicher_fuer({ alle: false, bereiche: ['gibtesnicht'], kritisch: true }, u)).toEqual([]);
	});
});

describe('passt', () => {
	it('rechnet wie Alertmanager: Regex ganz, fehlendes Label ist leer', () => {
		expect(passt([{ name: 'a', value: 'x', isRegex: true }], { a: 'xy' })).toBe(false);
		expect(passt([{ name: 'a', value: '', isRegex: false }], {})).toBe(true);
		expect(passt([{ name: 'a', value: 'x', isRegex: false, isEqual: false }], {})).toBe(true);
	});
	it('meldet lieber, wenn ein Ausdruck nicht zu lesen ist', () => {
		expect(passt([{ name: 'a', value: '(', isRegex: true, isEqual: false }], { a: 'x' })).toBe(false);
	});
});

describe('pruefen', () => {
	const jetzt = new Date('2026-12-19T09:00:00Z');
	const gut = {
		anlass: 'Stromausfall',
		ab: new Date('2026-12-20T09:00:00Z'),
		bis: new Date('2026-12-20T11:30:00Z'),
		umfang: { alle: true, bereiche: [], kritisch: false }
	};
	it('nimmt eine sinnvolle Planung an', () => expect(pruefen(gut, jetzt)).toBeNull());
	it('lehnt Unsinn ab', () => {
		expect(pruefen({ ...gut, anlass: ' ' }, jetzt)).toMatch(/Anlass/);
		expect(pruefen({ ...gut, bis: gut.ab }, jetzt)).toMatch(/nach dem Beginn/);
		expect(pruefen({ ...gut, ab: new Date('2026-12-19T08:00:00Z') }, jetzt)).toMatch(/Vergangenheit/);
		expect(pruefen({ ...gut, bis: new Date('2026-12-29T09:00:00Z') }, jetzt)).toMatch(/höchstens 7/);
		expect(pruefen({ ...gut, umfang: { alle: false, bereiche: [], kritisch: true } }, jetzt)).toMatch(/Bereich/);
	});
});
