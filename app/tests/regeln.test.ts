import { describe, expect, it } from 'vitest';
import { bereiche_bilden, bereiche_fuer_wartung, gruppen_name, type Bereich } from '../src/lib/bereiche';
import {
	bereich_von,
	je_bereich,
	ohne_vorlagen,
	regel_aus_pfad,
	regel_finden,
	regel_pfad,
	regel_schluessel,
	regel_titel,
	regeln_lesen,
	sortieren,
	suchen,
	wartezeit_text,
	zusammenfassung,
	type RegelKurz
} from '../src/lib/regeln';
import { KRITISCH_REGEX, normale_schwere } from '../src/lib/schwere';
import { GRUPPEN, rules_antwort } from '../werkzeuge/probewelt/regeln.mjs';

const gruppen = GRUPPEN.map((g) => g.name);
const LAGE = {
	'PlatteFastVoll/warning': [{ zustand: 'firing' as const, labels: { host: 'nas' }, wert: 91, seit: '2026-12-21T10:00:00Z', annotations: { description: 'voll' } }],
	'ArbeitsspeicherKnapp/warning': [{ zustand: 'pending' as const, labels: { host: 'docker1' }, wert: 92, seit: '2026-12-21T11:55:00Z' }]
};

const regel = (x: Partial<RegelKurz>): RegelKurz => ({
	gruppe: 'server',
	name: 'Probe',
	nr: 0,
	titel: 'Probe',
	schwere: 'warning',
	zustand: 'ruhig',
	feuernd: 0,
	anstehend: 0,
	wartezeit: 300,
	seit: null,
	fehler: null,
	ungeprueft: false,
	stumm_bis: null,
	...x
});

describe('regeln_lesen', () => {
	it.each(['vmalert', 'prometheus'] as const)('liest %s', (art) => {
		const w = regeln_lesen(rules_antwort(art, LAGE));
		expect(w.art).toBe(art);
		expect(w.regeln).toHaveLength(GRUPPEN.flatMap((g) => g.regeln).length);
		const [warnung, kritisch] = w.regeln.filter((r) => r.name === 'PlatteFastVoll');
		expect(warnung).toMatchObject({ nr: 0, zustand: 'feuert', feuernd: 1, schwere: 'warning', wartezeit: 900, seit: '2026-12-21T10:00:00.000Z' });
		expect(warnung.alarme[0]).toMatchObject({ wert: 91, text: 'voll' });
		expect(kritisch).toMatchObject({ nr: 1, zustand: 'ruhig', schwere: 'critical' });
		expect(w.regeln.find((r) => r.name === 'ArbeitsspeicherKnapp')).toMatchObject({ zustand: 'bahnt', anstehend: 1 });
		expect(w.regeln.find((r) => r.name === 'FunkgeraetStumm')!.halten).toBe(900);
		// Als Schlüssel einer Liste müssen sie eindeutig sein, auch gleichnamige.
		expect(new Set(w.regeln.map(regel_schluessel)).size).toBe(w.regeln.length);
	});

	it('hält „noch nicht ausgewertet“ nicht für gestört, einen Fehler schon', () => {
		const eine = (r: object) => regeln_lesen({ data: { groups: [{ name: 'g', rules: [{ type: 'alerting', name: 'A', query: 'x > 1', ...r }] }] } }).regeln[0];
		expect(eine({ health: 'unknown', lastEvaluation: '0001-01-01T00:00:00Z' })).toMatchObject({ fehler: null, zuletzt: null });
		expect(eine({ health: 'err', lastError: 'kaputt' }).fehler).toBe('kaputt');
		expect(eine({ health: 'err' }).fehler).toMatch(/nicht auswerten/);
	});

	it('merkt, dass die Quelle eine Regel noch nie ausgewertet hat, und unterstellt es keiner, die dazu nichts sagt', () => {
		const eine = (r: object) => regeln_lesen({ data: { groups: [{ name: 'g', rules: [{ type: 'alerting', name: 'A', query: 'x > 1', state: 'inactive', ...r }] }] } }).regeln[0].ungeprueft;
		const nie = '0001-01-01T00:00:00Z';
		// Prometheus, vmalert, und eine Quelle, die nur eins von beidem kennt.
		expect([eine({ health: 'unknown', lastEvaluation: nie }), eine({ health: 'ok', lastEvaluation: nie }), eine({ health: 'unknown' })]).toEqual([true, true, true]);
		expect([eine({ health: 'ok', lastEvaluation: '2026-12-21T10:00:00Z' }), eine({ health: 'ok' }), eine({})]).toEqual([false, false, false]);
		// Feuert oder klemmt sie, ist das die Nachricht.
		expect([eine({ state: 'firing', lastEvaluation: nie }), eine({ health: 'err', lastEvaluation: nie })]).toEqual([false, false]);
	});

	it('verträgt leere und fremde Antworten', () => {
		for (const x of [null, {}, { data: { groups: null } }, { data: { groups: [{ name: 'a', rules: null }] } }]) {
			expect(regeln_lesen(x).regeln).toEqual([]);
		}
		expect(regeln_lesen({ data: { groups: [{ name: 'a', rules: [{ type: 'recording', name: 'job:x', query: 'x' }] }] } }).regeln).toEqual([]);
	});
});

describe('Vom Alarm zur Regel', () => {
	const { regeln } = regeln_lesen(rules_antwort('prometheus'));
	it('unterscheidet gleichnamige an ihren festen Labels', () => {
		expect(regel_finden(regeln, { name: 'PlatteFastVoll', labels: { severity: 'critical' } })?.nr).toBe(1);
		expect(regel_finden(regeln, { name: 'PlatteFastVoll', labels: { severity: 'warning' } })?.nr).toBe(0);
	});
	it('nimmt die Gruppe ernst, wenn der Alarm sie trägt', () => {
		expect(regel_finden(regeln, { name: 'ServerWeg', labels: { alertgroup: 'server' } })?.name).toBe('ServerWeg');
		expect(regel_finden(regeln, { name: 'ServerWeg', labels: { alertgroup: 'anderswo' } })).toBeNull();
		expect(regel_finden(regeln, { name: 'GibtEsNicht', labels: {} })).toBeNull();
	});
	it('führt über die Adresse zurück zur selben Regel', () => {
		for (const r of [{ gruppe: 'a/b', name: 'X', nr: 0 }, { gruppe: 'a', name: 'X~Y', nr: 2 }]) {
			const teil = decodeURIComponent(regel_pfad(r).split('/').at(-1)!);
			expect(regel_aus_pfad(teil)).toEqual({ name: r.name, nr: r.nr });
		}
	});
});

describe('Bereiche', () => {
	const eigene: Bereich[] = [
		{ schluessel: '1', name: 'Technik', gruppen: ['server', 'speicher'] },
		{ schluessel: '2', name: 'Überwachung', gruppen: ['vink'] },
		{ schluessel: '3', name: 'Haus', gruppen: [], label: { name: 'quelle', wert: 'ha' } }
	];
	it('ohne eigene ist jede Gruppe ihr eigener', () => {
		const b = bereiche_bilden([], ['node-exporter', 'general.rules']);
		expect(b.map((x) => x.name)).toEqual(['General rules', 'Node exporter']);
		expect(gruppen_name('kube_state')).toBe('Kube state');
	});
	it('mit eigenen kommt der Rest unter „Sonstiges“', () => {
		const b = bereiche_bilden(eigene, gruppen);
		expect(b.at(-1)).toMatchObject({ schluessel: 'sonstiges', gruppen: ['anwendungen', 'funk', 'netzwerk'] });
		expect(bereich_von('speicher', b)).toBe('1');
		expect(bereich_von('neu', b)).toBe('sonstiges');
	});
	it('lässt die Regeln über Vink selbst aus jeder Wartung heraus', () => {
		expect(bereiche_fuer_wartung(eigene).map((x) => x.name)).toEqual(['Technik', 'Haus']);
	});
	it('zählen je Bereich, leere fallen weg', () => {
		const liste = [regel({ zustand: 'feuert', schwere: 'critical', feuernd: 2 }), regel({ name: 'B' }), regel({ gruppe: 'funk', zustand: 'bahnt' })];
		expect(je_bereich(liste, bereiche_bilden(eigene, ['server', 'funk']))).toEqual([
			expect.objectContaining({ schluessel: '1', regeln: 2, feuernd: 1, kritisch: true }),
			expect.objectContaining({ schluessel: 'sonstiges', regeln: 1, anstehend: 1 })
		]);
	});
});

describe('Schwere', () => {
	it('ordnet übliche Schreibweisen zu, Unbekanntes gilt als Warnung', () => {
		expect(['critical', 'CRITICAL', 'page', 'P1', 'disaster'].map(normale_schwere)).toEqual(Array(5).fill('critical'));
		expect(['info', 'none', 'Low'].map(normale_schwere)).toEqual(Array(3).fill('info'));
		expect(['warning', 'error', 'ticket', '', undefined].map(normale_schwere)).toEqual(Array(5).fill('warning'));
	});
	it('der Ausdruck für „außer Kritischem“ trifft genau, was als kritisch gilt, in jeder Schreibweise', () => {
		const ausdruck = new RegExp(`^(?:${KRITISCH_REGEX})$`);
		for (const w of ['critical', 'CRITICAL', 'Critical', ' critical ', '\tcrit', 'Page', 'EMERG', 'emergency', 'fatal', 'Disaster', 'HIGH', 'urgent', 'P1', 'sev1', 'warning', 'info', '', 'high-ish', 'noncritical', 'p10', 'critical2', 'sev']) {
			expect([w, ausdruck.test(w)]).toEqual([w, normale_schwere(w) === 'critical']);
		}
		// Was nur JavaScript oder nur RE2 kennt, steht nicht darin.
		expect(KRITISCH_REGEX).not.toContain('(?');
	});
});

describe('Titel', () => {
	it('nimmt die Zusammenfassung, ohne Vorlagen', () => {
		expect(regel_titel('X', { summary: 'Platte {{ $labels.device }} voll' })).toBe('Platte … voll');
		expect(ohne_vorlagen('  a\n  b ')).toBe('a b');
	});
	it('fällt auf den Namen in Wörtern zurück', () => {
		expect(regel_titel('KubePodNotReady', {})).toBe('Kube Pod Not Ready');
	});
});

describe('Liste', () => {
	it('sortiert gestört, feuernd, anbahnend, ruhig', () => {
		const l = sortieren([
			regel({ titel: 'ruhig' }),
			regel({ titel: 'bahnt', zustand: 'bahnt' }),
			regel({ titel: 'warn', zustand: 'feuert' }),
			regel({ titel: 'krit', zustand: 'feuert', schwere: 'critical' }),
			regel({ titel: 'kaputt', fehler: 'x' })
		]);
		expect(l.map((r) => r.titel)).toEqual(['kaputt', 'krit', 'warn', 'bahnt', 'ruhig']);
	});
	it('sucht über Titel, Name und Gruppe, alle Wörter', () => {
		const l = [regel({ titel: 'Platte fast voll', name: 'PlatteVoll', gruppe: 'speicher' }), regel({ titel: 'USV auf Akku', gruppe: 'strom' })];
		expect(suchen(l, 'voll speicher')).toHaveLength(1);
		expect(suchen(l, 'USV')).toHaveLength(1);
		expect(suchen(l, '  ')).toHaveLength(2);
	});
	it('fasst zusammen', () => {
		expect(zusammenfassung([])).toBe('Noch keine Alarmregeln.');
		expect(zusammenfassung([regel({}), regel({})])).toBe('Alle 2\u00a0Regeln ruhig.');
		expect(zusammenfassung([regel({ zustand: 'feuert' }), regel({ zustand: 'bahnt' }), regel({})])).toBe('3\u00a0Regeln, 1\u00a0aktiv, 1\u00a0bahnt sich an.');
		expect(zusammenfassung([regel({ zustand: 'feuert' }), regel({ zustand: 'feuert' }), regel({ fehler: 'x' })])).toBe('3\u00a0Regeln, 2\u00a0aktiv, 1\u00a0gestört.');
	});
	it('nennt nicht ruhig, was die Quelle noch nie ausgewertet hat', () => {
		const neu = regel({ ungeprueft: true });
		expect(zusammenfassung([neu, neu])).toBe('2\u00a0Regeln, noch nicht geprüft.');
		expect(zusammenfassung([neu, regel({}), regel({ zustand: 'feuert' })])).toBe('3\u00a0Regeln, 1\u00a0aktiv, 1\u00a0noch nicht geprüft.');
		expect(je_bereich([neu, regel({})], bereiche_bilden([], ['server']))).toMatchObject([{ regeln: 2, ungeprueft: 1 }]);
	});
	it('nennt die Wartezeit', () => {
		expect(wartezeit_text(0)).toBe('sofort');
		expect(wartezeit_text(20)).toBe('nach 20\u00a0Sek.');
		expect(wartezeit_text(300)).toBe('nach 5\u00a0Min.');
		expect(wartezeit_text(5400)).toBe('nach 1\u00a0Std. 30\u00a0Min.');
		expect(wartezeit_text(172800)).toBe('nach 2\u00a0Tagen');
	});
});
