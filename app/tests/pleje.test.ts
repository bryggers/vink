import { describe, expect, it } from 'vitest';
import {
	aufgabe_id_aus,
	aufgabe_karte,
	batterie_finden,
	batterie_karte,
	batterie_zusatz,
	vorrat_text,
	zelltyp_karte,
	type Aufgabe,
	type Batterie,
	type Batterien
} from '../src/lib/pleje';

const MELDER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

const batterie = (x: Partial<Batterie> = {}): Batterie => ({
	id: MELDER,
	name: 'Bewegungsmelder Flur',
	zelltyp: 'AAA',
	anzahl: 2,
	gewechselt_am: '2025-11-03',
	leer: true,
	bald: false,
	still: false,
	vorrat: 0,
	auf_der_liste: false,
	...x
});

describe('Batterie finden', () => {
	const liste = [batterie(), batterie({ id: 'ffff', name: 'Garage', zelltyp: 'CR2032', anzahl: 1 })];

	it('an der Gerätekennung, egal in welchem Label sie steht', () => {
		expect(batterie_finden({ alertname: 'BatterieSchwach', instanz: MELDER }, liste)?.name).toBe('Bewegungsmelder Flur');
		expect(batterie_finden({ alertname: 'HaBatteryLow', device_id: MELDER }, liste)?.name).toBe('Bewegungsmelder Flur');
	});

	it('am Namen, ohne auf Groß- und Kleinschreibung oder Leerraum zu achten', () => {
		expect(batterie_finden({ alertname: 'ZigbeeGeraetStumm', device: ' bewegungsmelder  flur' }, liste)?.id).toBe(MELDER);
	});

	it('aber nur in Labels, die ein Gerät benennen', () => {
		expect(batterie_finden({ alertname: 'TelefonAbgemeldet', nebenstelle_name: 'Garage' }, liste)).toBeNull();
		expect(batterie_finden({ alertname: 'ContainerWeg', name: 'garage' }, liste)).toBeNull();
	});

	it('und nicht, wenn zwei Geräte so heißen', () => {
		expect(batterie_finden({ device: 'Garage' }, [...liste, batterie({ id: 'eeee', name: 'garage' })])).toBeNull();
	});
});

describe('Vorrat in Worten', () => {
	it('genug, zu wenig, keine, bestellt, unbekannt', () => {
		expect(vorrat_text({ anzahl: 2, vorrat: 6 })).toEqual({ text: '6 im Vorrat', kurz: '6 Stück', fehlt: false });
		expect(vorrat_text({ anzahl: 2, vorrat: 1 })).toEqual({ text: 'nur 1 im Vorrat', kurz: 'nur 1', fehlt: true });
		expect(vorrat_text({ anzahl: 2, vorrat: 0 })).toEqual({ text: 'keine im Vorrat', kurz: 'keine', fehlt: true });
		expect(vorrat_text({ anzahl: 2, vorrat: 0, auf_der_liste: true })).toEqual({ text: 'auf der Einkaufsliste', kurz: 'auf der Einkaufsliste', fehlt: false });
		expect(vorrat_text({ anzahl: 2, vorrat: null })).toBeNull();
		// Ein Pleje, das den Vorrat je Batterie noch nicht mitschickt.
		expect(vorrat_text({ anzahl: 2 })).toBeNull();
	});
});

describe('Zusatz für Mitteilung und Liste', () => {
	const labels = { alertname: 'BatterieSchwach', instanz: MELDER };

	it('nennt Zelle und Vorrat', () => {
		expect(batterie_zusatz(labels, [batterie()])).toBe('AAA × 2, keine im Vorrat');
		expect(batterie_zusatz(labels, [batterie({ anzahl: 1, vorrat: 4 })])).toBe('AAA, 4 im Vorrat');
		expect(batterie_zusatz(labels, [batterie({ vorrat: undefined })])).toBe('AAA × 2');
	});

	it('steht auch, wenn Pleje die Batterie noch für gut hält, der Alarm aber nicht', () => {
		expect(batterie_zusatz(labels, [batterie({ leer: false })])).toBe('AAA × 2, keine im Vorrat');
	});

	it('schweigt, wenn die Batterie nicht das Thema ist', () => {
		expect(batterie_zusatz({ alertname: 'ZuWarm', device: 'Bewegungsmelder Flur' }, [batterie({ leer: false })])).toBeNull();
	});

	it('spricht, wenn das Gerät verstummt ist: Dann ist die Batterie der erste Verdacht', () => {
		const gut = batterie({ leer: false, vorrat: 4 });
		expect(batterie_zusatz({ alertname: 'ZigbeeGeraetStumm', device: 'Bewegungsmelder Flur' }, [gut])).toBe('AAA × 2, 4 im Vorrat');
		expect(batterie_zusatz({ alertname: 'Funkstille', device: 'Bewegungsmelder Flur' }, [{ ...gut, still: true }])).toBe('AAA × 2, 4 im Vorrat');
	});

	it('schweigt ohne Zelltyp', () => {
		expect(batterie_zusatz(labels, [batterie({ zelltyp: null })])).toBeNull();
	});
});

describe('Karte am Alarm', () => {
	const stand = (x: Partial<Batterien> = {}): Batterien => ({
		bekannt: true,
		styr: true,
		batterien: [batterie()],
		zettel: [{ typ: 'AAA', menge: 2, vorrat: 0, fehlt: 2, auf_der_liste: false }],
		...x
	});

	it('Batterie: bietet die Einkaufsliste nur an, wenn etwas fehlt und Styr da ist', () => {
		const labels = { instanz: MELDER };
		expect(batterie_karte(labels, stand(), 'https://pleje.example.net', '2026-12-22')).toMatchObject({
			art: 'batterie',
			zellen: 'AAA × 2',
			bestellbar: true,
			link: 'https://pleje.example.net/batterien'
		});
		expect(batterie_karte(labels, stand({ styr: false }), null, '2026-12-22')).toMatchObject({ bestellbar: false, link: null });
		expect(batterie_karte(labels, stand({ zettel: [] }), null, '2026-12-22')).toMatchObject({ bestellbar: false });
		expect(batterie_karte(labels, stand(), null, '2025-11-03')).toMatchObject({ frisch: true });
		expect(batterie_karte({ instanz: 'fremd' }, stand(), null, '2026-12-22')).toBeNull();
	});

	it('Zelltyp: verschwindet, sobald nichts mehr fehlt', () => {
		expect(zelltyp_karte('AAA', stand(), null)).toMatchObject({ art: 'zelltyp', fehlt: 2, bestellbar: true, vorrat: { text: 'keine im Vorrat' } });
		expect(zelltyp_karte('CR2032', stand(), null)).toBeNull();
	});

	it('Aufgabe: Material mit und ohne gezählten Bestand', () => {
		const a: Aufgabe = {
			id: 9,
			titel: 'Filter tauschen',
			geraet: { id: 6, name: 'Lüftung' },
			stand: 'ueberfaellig',
			text: 'seit 6 Tagen',
			rhythmus: 'halbjährlich',
			letzte: '2026-06-10',
			material: { name: 'Filterset', menge: 1, bestand: 0, fehlt: 1 },
			anleitung: { schritte: ['Deckel öffnen'] },
			pfad: '/geraete/6'
		};
		expect(aufgabe_karte(a, 'https://pleje.example.net', '2026-12-22')).toMatchObject({ link: 'https://pleje.example.net/geraete/6', material: { text: 'Filterset fehlt', fehlt: true } });
		const mit = (m: Partial<NonNullable<Aufgabe['material']>>) => aufgabe_karte({ ...a, material: { ...a.material!, ...m } }, null, '2026-06-10');
		expect(mit({ bestand: 2, fehlt: 0 })).toMatchObject({ link: null, frisch: true, material: { text: 'Filterset, 2 da', fehlt: false } });
		expect(mit({ bestand: null })).toMatchObject({ material: { text: 'Filterset', fehlt: false } });
	});

	it('Aufgabenkennung nur, wenn es eine ist', () => {
		expect(aufgabe_id_aus({ aufgabe_id: '9' })).toBe(9);
		for (const roh of ['', '0', '-1', '9; drop', '../9', '1e3']) expect(aufgabe_id_aus({ aufgabe_id: roh })).toBeNull();
		expect(aufgabe_id_aus({})).toBeNull();
	});
});
