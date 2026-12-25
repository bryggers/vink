/** Ein Klick gilt nur dem, worauf der Finger kam (`lib/gemeint.ts`). */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { nur_gemeintes } from '#lib/gemeint';

/** Ein Element, so weit es hier gebraucht wird. */
class E {
	constructor(readonly art: string, readonly name: string, readonly parentElement: E | null = null) {}
	closest(wahl: string): E | null {
		return wahl.split(', ').includes(this.art) ? this : (this.parentElement?.closest(wahl) ?? null);
	}
}
const seite = new E('main', 'Seite');
const [oben, unten] = [new E('button', 'Kreis 96', seite), new E('button', 'Kreis 97', seite)];
/** Was an welcher Höhe liegt. */
let liegt: (x: number, y: number) => E | null;
let fenster: EventTarget;
let weg: () => void;
beforeEach(() => {
	liegt = (_x, y) => (y >= 100 && y < 144 ? oben : y >= 144 && y < 210 ? unten : seite);
	fenster = new EventTarget();
	vi.stubGlobal('window', fenster);
	vi.stubGlobal('navigator', { userAgentData: {} });
	vi.stubGlobal('document', { elementFromPoint: (x: number, y: number) => liegt(x, y) });
	weg = nur_gemeintes();
});
afterEach(() => {
	weg();
	vi.unstubAllGlobals();
});

const runter = (y: number, mehr = {}) => fenster.dispatchEvent(Object.assign(new Event('pointerdown'), { isPrimary: true, pointerType: 'touch', clientX: 50, clientY: y, ...mehr }));
/** Kommt der Klick auf `ziel` an? */
function klick(ziel: E, detail = 1): boolean {
	let an = false;
	const hoeren = () => (an = true);
	fenster.addEventListener('click', hoeren);
	const e = Object.assign(new Event('click', { cancelable: true }), { detail });
	Object.defineProperty(e, 'target', { value: ziel });
	fenster.dispatchEvent(e);
	fenster.removeEventListener('click', hoeren);
	return an && !e.defaultPrevented;
}

test('ein gewöhnlicher Tipp kommt an, auch auf etwas im Knopf', () => {
	runter(120);
	expect(klick(oben)).toBe(true);
	runter(120);
	expect(klick(new E('span', 'Haken', oben))).toBe(true);
});

test('rückt beim Loslassen etwas anderes darunter, gilt er niemandem', () => {
	runter(120);
	const nachgerueckt = new E('button', 'Kreis 98', seite);
	expect(klick(nachgerueckt)).toBe(false);
	// Der nächste ganz normal.
	runter(120);
	expect(klick(oben)).toBe(true);
});

test('auch nicht die Zeile darunter, wenn sie nachrückt: Der Finger lag ja schon auf einer', () => {
	runter(120);
	expect(klick(unten)).toBe(false);
	// Nur ganz dicht am Rand kann er auch sie gemeint haben.
	runter(135);
	expect(klick(unten)).toBe(true);
});

test('ebenso, wenn dort vorher nichts war, etwa ein Hinweis, der gerade erscheint', () => {
	runter(600);
	expect(klick(new E('button', 'Rückgängig', seite))).toBe(false);
});

test('wer knapp daneben tippt, trifft wie sonst: Safari und Chrome suchen in der Nähe', () => {
	runter(90);
	expect(klick(oben)).toBe(true);
	// Auch einen Verweis im Text, der nur 18 px hoch ist.
	const verweis = new E('a', 'Einschalten', seite);
	liegt = (_x, y) => (y >= 305 && y < 323 ? verweis : seite);
	for (const y of [294, 300, 328, 336]) {
		runter(y);
		expect(klick(verweis), String(y)).toBe(true);
	}
});

test('Tastatur, VoiceOver und Klicks aus dem Code gelten immer, die Maus regelt der Browser', () => {
	runter(600);
	expect(klick(oben, 0)).toBe(true);
	runter(600, { pointerType: 'mouse' });
	expect(klick(oben)).toBe(true);
});

test('gerollt: Der nächste Klick hat mit dem Finger von vorhin nichts zu tun', () => {
	runter(600);
	fenster.dispatchEvent(new Event('pointercancel'));
	expect(klick(oben)).toBe(true);
});

test('Safari macht das von selbst, dort sieht niemand nach', () => {
	weg();
	vi.stubGlobal('navigator', {});
	weg = nur_gemeintes();
	const nachsehen = vi.fn(liegt);
	liegt = nachsehen;
	runter(600);
	expect([klick(oben), nachsehen.mock.calls.length]).toEqual([true, 0]);
});

test('das Label über dem Knopf löst zwei Klicks aus, beide kommen an', () => {
	const label = new E('label', '', oben);
	liegt = () => label;
	runter(120);
	expect([klick(label), klick(new E('input', '', label))]).toEqual([true, true]);
});
