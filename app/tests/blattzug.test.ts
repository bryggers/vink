/** Ein Blatt mit dem Finger schließen (lib/blattzug.ts), mit nachgemachten Zeigern und einer Lage zum Hinsehen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blattzug, type Blattzug } from '#lib/blattzug';

class Element_ extends EventTarget {
	inert = false;
	scrollTop = 0;
	clientHeight = 500;
	scrollHeight = 500;
	offsetHeight = 700;
	isConnected = true;
	parentElement: Element_ | null = null;
	klassen = new Set<string>();
	classList = { add: (k: string) => this.klassen.add(k), remove: (k: string) => this.klassen.delete(k), toggle: (k: string, an: boolean) => (an ? this.klassen.add(k) : this.klassen.delete(k)) };
	constructor(readonly in_mir: Element_[] = []) {
		super();
		for (const k of in_mir) k.parentElement = this;
	}
	contains(was: unknown): boolean {
		return was === this || this.in_mir.some((k) => k.contains(was));
	}
	closest = () => null;
	setPointerCapture() {}
	getBoundingClientRect = () => ({ left: 0, right: 393, top: 60, bottom: 852 });
}

let t = 0;
let fenster: Element_ & { innerWidth: number; innerHeight: number };
beforeEach(() => {
	t = 1000;
	fenster = Object.assign(new Element_(), { innerWidth: 393, innerHeight: 852 });
	vi.stubGlobal('window', fenster);
	vi.stubGlobal('Element', Element_);
	vi.stubGlobal('document', { querySelectorAll: () => [], body: null });
	vi.stubGlobal('getSelection', () => null);
	vi.stubGlobal('getComputedStyle', () => ({ touchAction: 'auto', overflowY: 'visible' }));
});
afterEach(() => vi.unstubAllGlobals());

function aufbau(regeln: Partial<Blattzug> = {}) {
	const text = new Element_();
	const inhalt = new Element_([text]);
	const kopf = new Element_();
	const blatt = new Element_([kopf, inhalt]);
	const dialog = new Element_([blatt]);
	const ablauf: string[] = [];
	const lauf = { lage: 0, faehrt: false, halt: () => ((lauf.faehrt = false), { lage: lauf.lage, tempo: 0 }), setzen: (l: number) => ((lauf.lage = l), (lauf.faehrt = false)) };
	let offen = true;
	blattzug({
		knoten: dialog as never,
		blatt: blatt as never,
		inhalt: inhalt as never,
		lauf: lauf as never,
		zu: 1,
		platz: () => 60,
		weit: () => 800,
		zaeh: () => false,
		offen: () => offen,
		hinausziehen: () => void ablauf.push('hinaus'),
		zurueck: () => void ablauf.push('zurueck'),
		weiter_hinaus: () => void ablauf.push('weiter hinaus'),
		...regeln
	});
	const schick = (art: string, y: number, ziel: Element_ = fenster) => {
		const e = new Event(art, { cancelable: true });
		for (const [k, v] of Object.entries({ clientX: 100, clientY: y, pointerId: 1, isPrimary: true, button: 0, pointerType: 'touch', timeStamp: t })) Object.defineProperty(e, k, { value: v });
		Object.defineProperty(e, 'target', { value: ziel });
		(ziel === fenster ? fenster : dialog).dispatchEvent(e);
	};
	return {
		lauf,
		blatt,
		ablauf,
		von_aussen_schliessen: () => ((offen = false), (blatt.inert = true)),
		/** Setzt auf `ziel` auf, geht in Schritten von 8 ms und lässt los. */
		zug: (ziel: Element_, wege: number[], ende: 'pointerup' | 'pointercancel' = 'pointerup') => {
			schick('pointerdown', 200, ziel);
			for (const w of wege) {
				t += 8;
				schick('pointermove', 200 + w);
			}
			t += 8;
			schick(ende, 200 + (wege.at(-1) ?? 0));
		},
		schick,
		text,
		kopf
	};
}
const WEIT = [12, 40, 80, 120, 175];

describe('Ein Blatt mit dem Finger schließen', () => {
	it('am Kopf und im Inhalt', () => {
		for (const wo of ['kopf', 'text'] as const) {
			const a = aufbau();
			a.zug(a[wo], WEIT);
			expect(a.ablauf, wo).toEqual(['hinaus']);
		}
	});

	it('mit Getipptem gibt es im Inhalt nur zäh nach, auch beim zweiten Zug ins Zurückfedern', () => {
		const a = aufbau({ zaeh: (am_kopf) => !am_kopf });
		a.zug(a.text, WEIT);
		expect(a.ablauf).toEqual(['zurueck']);
		expect(a.lauf.lage).toBeLessThan(100);
		// Es federt noch, da greift der nächste Finger zu.
		a.lauf.faehrt = true;
		a.zug(a.text, WEIT);
		expect(a.ablauf).toEqual(['zurueck', 'zurueck']);
		// Am Kopf ist es Absicht.
		a.lauf.faehrt = true;
		a.zug(a.kopf, WEIT);
		expect(a.ablauf.at(-1)).toBe('hinaus');
	});

	it('fragt der Inhalt nach, dann erst, wenn es sonst zuginge', () => {
		const fragen = vi.fn();
		const a = aufbau({ zaeh: () => 'gefragt', fragen });
		a.zug(a.kopf, [6, 20], 'pointercancel');
		expect(fragen).not.toHaveBeenCalled();
		a.zug(a.kopf, WEIT);
		expect(fragen).toHaveBeenCalledOnce();
	});

	it('schließt es während des Zugs jemand anders, bleibt es dabei, auch genau an seinem Platz', () => {
		const a = aufbau();
		a.schick('pointerdown', 200, a.kopf);
		for (const y of [220, 280, 320]) a.schick('pointermove', y);
		a.von_aussen_schliessen();
		// Zurück bis dahin, wo der Griff begann, dann übernimmt das System.
		a.schick('pointermove', 220);
		expect(a.lauf.lage).toBe(0);
		a.schick('pointercancel', 220);
		expect(a.ablauf).toEqual(['weiter hinaus']);
	});

	it('ein Tipp auf das ruhende Blatt tut nichts', () => {
		const a = aufbau();
		a.zug(a.text, []);
		expect(a.ablauf).toEqual([]);
	});
});
