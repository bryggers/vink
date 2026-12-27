import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Ein Knopf, mehr braucht es nicht. */
const knopf = (innen: object[] = [], klasse = '') => {
	const k = { closest: () => k, contains: (x: object) => x === k || innen.includes(x), matches: (w: string) => w.split(', ').includes(klasse) };
	return k;
};

describe('Doppelklick', () => {
	let doppelklick: (e: MouseEvent) => void;
	let selber_fleck: () => boolean;
	let aufgesetzt: (e: PointerEvent) => void;
	beforeEach(async () => {
		vi.resetModules();
		({ aufgesetzt, doppelklick, selber_fleck } = await import('#lib/doppelklick'));
		zuletzt = -Infinity;
	});
	let zuletzt = -Infinity;
	/** Kommt der Klick an? `detail`: So viele zählt das System nacheinander, hier bis zu einer halben Sekunde Abstand. */
	const klick = (target: object, timeStamp: number, clientX = 100, clientY = 100, detail = timeStamp - zuletzt < 500 ? 2 : 1) => {
		zuletzt = timeStamp;
		const e = { target, timeStamp, clientX, clientY, detail, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
		doppelklick(e as unknown as MouseEvent);
		expect(e.preventDefault.mock.calls.length).toBe(e.stopImmediatePropagation.mock.calls.length);
		return e.preventDefault.mock.calls.length === 0;
	};

	it('zählt kein zweites Mal, wenn inzwischen etwas anderes darunter liegt', () => {
		const [loeschen, naechste] = [knopf(), knopf()];
		expect(klick(loeschen, 1000)).toBe(true);
		expect(klick(naechste, 1120, 103, 98)).toBe(false);
		// Auch beim dritten Mal nicht, und danach wieder.
		expect(klick(naechste, 1500)).toBe(false);
		expect(klick(naechste, 2100)).toBe(true);
	});
	it('wer zügig an derselben Stelle weitertippt, während dort immer Neues nachrückt, kommt trotzdem voran', () => {
		aufgesetzt({ pointerType: 'touch' } as PointerEvent);
		expect([0, 450, 900, 1350, 1800].map((t) => klick(knopf(), 5000 + t))).toEqual([true, false, true, false, true]);
	});
	it('zählt, wenn er dasselbe trifft, woanders liegt oder später kommt', () => {
		const [plus, anderer] = [knopf(), knopf()];
		expect([klick(plus, 1000), klick(plus, 1150), klick(plus, 1300)]).toEqual([true, true, true]);
		expect(klick(anderer, 1400, 160)).toBe(true);
		expect(klick(plus, 2000, 160)).toBe(true);
	});
	it('hält Beschriftung und Feld für einen Klick und Enter für keinen Zeiger', () => {
		const feld = knopf();
		const beschriftung = knopf([feld]);
		expect([klick(beschriftung, 1000), klick(feld, 1001), klick(feld, 1200)]).toEqual([true, true, true]);
		// Auch wenn das Feld nicht in der Beschriftung liegt (`for`).
		expect([klick(knopf(), 2000), klick(knopf(), 2001)]).toEqual([true, true]);
		expect(klick(knopf(), 1300, 100, 100, 0)).toBe(true);
	});
	it('schließt nicht auch das untere Blatt, und daneben geklickt trifft der zweite nichts dahinter', () => {
		const grund = { closest: () => null, matches: (w: string) => w === 'dialog', contains: (x: object) => x === grund };
		expect(klick(knopf(), 1000)).toBe(true);
		expect(klick(grund, 1180)).toBe(false);
		// Ein Menü steht im Dokument in dem Blatt, aus dem es kam. Eins sind sie deshalb nicht.
		const menue = { ...grund, contains: (x: object) => x === menue };
		const blatt = { ...grund, contains: (x: object) => x === blatt || x === menue };
		expect([klick(menue, 1800), klick(blatt, 2000)]).toEqual([true, false]);
		// Ohne Bewegung ist das Blatt sofort weg, und dahinter liegt eine Zeile.
		expect(klick(grund, 3000)).toBe(true);
		expect(klick(knopf(), 3180)).toBe(false);
	});
	it('zweimal „Zurück“ geht zwei Ebenen hoch, aber nicht, wenn der Verweis erst mit dem ersten Klick dort steht', () => {
		const zurueck = () => knopf([], '.zurueck');
		expect([klick(zurueck(), 1000), klick(zurueck(), 1300)]).toEqual([true, true]);
		expect([klick(knopf(), 3000), klick(zurueck(), 3200)]).toEqual([true, false]);
	});
	it('weiß, ob er am selben Fleck liegt wie der davor', () => {
		const wo = (...a: Parameters<typeof klick>) => (klick(...a), selber_fleck());
		// Mit der Tastatur gibt es nur den einen.
		expect(wo(knopf(), 500, 0, 0, 0)).toBe(true);
		expect([wo(knopf(), 1000), wo(knopf(), 2000, 106, 95), wo(knopf(), 3000, 126, 105), wo(knopf(), 4000, 126, 160)]).toEqual([false, true, true, false]);
	});
	it('zwei einfache Klicks sind gemeint: So drückt auch VoiceOver am Mac, wenn beides nach dem Rollen am selben Fleck steht', () => {
		aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
		expect([klick(knopf(), 1000, 100, 100, 1), klick(knopf(), 1200, 100, 100, 1)]).toEqual([true, true]);
	});
	it('beim Finger zählt niemand mit, da entscheiden Zeit und Ort', () => {
		aufgesetzt({ pointerType: 'touch' } as PointerEvent);
		expect([klick(knopf(), 1000, 100, 100, 1), klick(knopf(), 1200, 100, 100, 1), klick(knopf(), 2000, 100, 100, 1)]).toEqual([true, false, true]);
	});
	it('merkt sich nichts, wenn der erste ins Leere ging', () => {
		expect(klick({ closest: () => null }, 1000)).toBe(true);
		expect(klick(knopf(), 1100)).toBe(true);
	});
});

describe('Eine gehaltene Taste', () => {
	/** Kommt der Tastendruck an? `ziel`: womit es sich auswählen ließe. */
	const taste = async (key: string, ziel: string, mehr: object = {}) => {
		const { gehalten } = await import('#lib/doppelklick');
		const passt = (w: string) => w.split(', ').some((x) => x.replace(/:not\(.*/, '') === ziel);
		const e = { key, repeat: true, target: { matches: passt, closest: (w: string) => (passt(w) ? {} : null) }, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...mehr };
		gehalten(e as unknown as KeyboardEvent);
		expect(e.preventDefault.mock.calls.length).toBe(e.stopImmediatePropagation.mock.calls.length);
		return e.preventDefault.mock.calls.length === 0;
	};
	it.each(['button', 'a[href]', 'input', '[role="slider"]'])('drückt mit Enter nur einmal: %s', async (ziel) => {
		expect([await taste('Enter', ziel, { repeat: false }), await taste('Enter', ziel)]).toEqual([true, false]);
	});
	it('schreibt weiter Absätze, schickt aber nichts im Takt ab', async () => {
		expect([await taste('Enter', 'textarea'), await taste('Enter', '[contenteditable]')]).toEqual([true, true]);
		expect([await taste('Enter', 'textarea', { metaKey: true }), await taste('Enter', 'body', { ctrlKey: true })]).toEqual([false, false]);
	});
	it('die Leertaste gilt auf Knöpfen und Schaltern einmal, sonst rollt und schreibt sie weiter', async () => {
		expect([await taste(' ', 'button'), await taste(' ', '[role="switch"]'), await taste(' ', '[role="slider"]')]).toEqual([false, false, false]);
		expect([await taste(' ', 'body'), await taste(' ', 'a[href]'), await taste(' ', 'input'), await taste(' ', 'textarea')]).toEqual([true, true, true, true]);
	});
	it('Pfeile und Buchstaben wiederholen sich', async () => {
		for (const key of ['ArrowRight', 'ArrowDown', 'a', 'Backspace']) expect(await taste(key, '[role="slider"]')).toBe(true);
	});
});
