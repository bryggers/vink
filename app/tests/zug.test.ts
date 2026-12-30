/** Der Zug mit dem Finger (lib/zug.ts), mit nachgemachten Zeigern und ohne Browser. Unter echten Fingern geprobt sind die Bausteine selbst. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zug, type Richtung, type Zugregeln } from '#lib/zug';

class Ziel extends EventTarget {
	isConnected = true;
	parentElement: { closest: () => unknown } | null = null;
	setPointerCapture() {}
}

let fenster: Ziel & { innerWidth: number; innerHeight: number; visualViewport: Ziel & { height: number } };
let offene_dialoge = 0;
let t = 0;
let aufraeumen: (() => void)[] = [];

beforeEach(() => {
	t = 1000;
	offene_dialoge = 0;
	aufraeumen = [];
	fenster = Object.assign(new Ziel(), { innerWidth: 393, innerHeight: 852, visualViewport: Object.assign(new Ziel(), { height: 852 }) });
	vi.stubGlobal('window', fenster);
	vi.stubGlobal('document', { querySelectorAll: () => ({ length: offene_dialoge }) });
});
afterEach(() => {
	for (const f of aufraeumen) f();
	vi.unstubAllGlobals();
});

/** Ein Zeigerereignis kommt erst beim Element an und blubbert dann ans Fenster. */
function zeiger(art: string, x: number, y: number, mehr: Record<string, unknown> = {}) {
	const e = new Event(art, { cancelable: true });
	for (const [k, v] of Object.entries({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, pointerType: 'touch', timeStamp: t, ...mehr })) Object.defineProperty(e, k, { value: v });
	return e;
}

function aufbau(regeln: Partial<Zugregeln> = {}, sperrt?: { kante?: () => boolean; vorab?: boolean }) {
	const knoten = new Ziel();
	const rollt = new Ziel();
	const ablauf: string[] = [];
	const wege: number[] = [];
	const r: Zugregeln = {
		achse: 'y',
		aufgesetzt: () => ({}),
		unserer: () => true,
		greift: () => void ablauf.push('greift'),
		bewegt: (w) => void wege.push(w),
		los: (w, v) => void ablauf.push(`los ${Math.round(w)} ${v.toFixed(2)}`),
		nichts: (getippt) => void ablauf.push(getippt ? 'getippt' : 'nichts'),
		...regeln
	};
	const loesen = zug(knoten as never, r, sperrt && ({ knoten: rollt, rollt, ...sperrt } as never));
	aufraeumen.push(loesen);
	return {
		knoten,
		rollt,
		ablauf,
		wege,
		loesen,
		runter: (x: number, y: number, mehr = {}) => {
			const e = zeiger('pointerdown', x, y, mehr);
			fenster.dispatchEvent(zeiger('pointerdown', x, y, mehr));
			knoten.dispatchEvent(e);
		},
		/** Ein Schritt je 8 ms, dahin, wo der Finger ist. */
		weiter: (x: number, y: number, mehr = {}) => {
			t += 8;
			fenster.dispatchEvent(zeiger('pointermove', x, y, mehr));
		},
		hoch: (x: number, y: number) => fenster.dispatchEvent(zeiger('pointerup', x, y)),
		schick: (art: string, mehr = {}) => fenster.dispatchEvent(zeiger(art, 0, 0, mehr)),
		/** Das `touchmove`, das Safari zum selben Schritt schickt. Wahr, wenn wir es verhindert haben. */
		scrollt: (x: number, y: number) => {
			const e = new Event('touchmove', { cancelable: true });
			Object.defineProperty(e, 'touches', { value: [{ clientX: x, clientY: y }] });
			rollt.dispatchEvent(e);
			return !e.defaultPrevented;
		}
	};
}

describe('Am Mac', () => {
	/** Kommt der Klick nach dem Loslassen noch an? */
	const klick = () => {
		const e = new Event('click', { cancelable: true });
		fenster.dispatchEvent(e);
		return !e.defaultPrevented;
	};
	const escape = () => {
		const e = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
		fenster.dispatchEvent(e);
		return !e.defaultPrevented;
	};
	it('bricht Escape den Zug ab: Nichts löst aus, auch nicht beim späteren Loslassen, und das Blatt darunter bleibt offen', () => {
		vi.useFakeTimers();
		const a = aufbau({ abbrechbar: true });
		a.runter(100, 100);
		for (const y of [120, 300]) a.weiter(100, y);
		expect(escape()).toBe(false);
		vi.advanceTimersByTime(3000);
		a.hoch(100, 300);
		expect([a.ablauf, klick()]).toEqual([['greift', 'nichts'], false]);
		// Der nächste Klick ist wieder einer.
		a.runter(100, 100);
		a.hoch(100, 100);
		expect(klick()).toBe(true);
		vi.useRealTimers();
	});
	it('trägt Firefox den Verweis unter der Maus nicht davon, solange sie ziehen könnte', () => {
		const traegt = () => fenster.dispatchEvent(new Event('dragstart', { cancelable: true }));
		const a = aufbau();
		expect(traegt()).toBe(true);
		a.runter(100, 100, { pointerType: 'mouse' });
		expect(traegt()).toBe(false);
		for (const y of [120, 300]) a.weiter(100, y);
		a.hoch(100, 300);
		expect([a.ablauf[0], traegt()]).toEqual(['greift', true]);
	});
	it('bricht die rechte Taste ihn ab', () => {
		const a = aufbau({ abbrechbar: true });
		a.runter(100, 100);
		for (const y of [120, 300]) a.weiter(100, y);
		fenster.dispatchEvent(new Event('contextmenu'));
		a.hoch(100, 300);
		expect([a.ablauf, klick()]).toEqual([['greift', 'nichts'], false]);
	});
	it('kommt das Loslassen nie an, etwa hinter dem Menü des Browsers, gilt der nächste Klick wieder', () => {
		const a = aufbau({ abbrechbar: true });
		a.runter(100, 100);
		for (const y of [120, 300]) a.weiter(100, y);
		fenster.dispatchEvent(new Event('contextmenu'));
		a.runter(100, 100);
		a.hoch(100, 100);
		expect(klick()).toBe(true);
	});
	it('ein Blatt schließt Escape auch, während jemand es zieht', () => {
		const a = aufbau();
		a.runter(100, 100);
		for (const y of [120, 300]) a.weiter(100, y);
		expect([escape(), a.ablauf]).toEqual([true, ['greift']]);
	});
	it('gehört Escape sonst dem Blatt, auch wenn die Maus nur gedrückt ist', () => {
		const a = aufbau({ abbrechbar: true });
		expect(escape()).toBe(true);
		a.runter(100, 100);
		expect(escape()).toBe(true);
	});
});

describe('Griff', () => {
	it('die Schwelle zählt nicht mit: Das Element beginnt bei null', () => {
		const a = aufbau();
		a.runter(100, 100);
		for (const y of [104, 108, 112, 113, 120]) a.weiter(100, y);
		expect(a.ablauf).toEqual(['greift']);
		expect(a.wege).toEqual([1, 8]);
	});

	it('ein Tipp mit zittrigem Finger ist kein Zug', () => {
		const a = aufbau();
		a.runter(100, 100);
		a.weiter(103, 106);
		a.hoch(103, 106);
		expect(a.ablauf).toEqual(['getippt']);
		expect(a.wege).toEqual([]);
	});

	it('entscheidet die Richtung einmal: Wer quer beginnt, zieht auch danach nicht senkrecht', () => {
		const a = aufbau();
		a.runter(100, 100);
		a.weiter(112, 103);
		a.weiter(114, 180);
		a.hoch(114, 180);
		expect(a.ablauf).toEqual(['nichts']);
	});

	it('wo sonst niemand zieht, stört eine Schräge nicht', () => {
		const a = aufbau({ aufgesetzt: () => ({ allein: true, schwelle: 4 }) });
		a.runter(100, 100);
		a.weiter(112, 103);
		a.weiter(114, 110);
		expect(a.ablauf).toEqual(['greift']);
	});

	it.each([[100, 90], [100, 109]])('in die Richtung, die uns nicht gehört, passiert nichts (y %#)', (x, y) => {
		const a = aufbau({ unserer: (r: Richtung) => r > 0 });
		a.runter(x, 100);
		a.weiter(x, y - 3);
		a.weiter(x, y);
		a.weiter(x, 60);
		expect(a.wege).toEqual([]);
		expect(a.ablauf).toEqual(['nichts']);
	});

	it('ein Finger gehört immer nur einem', () => {
		const zeile = aufbau({ achse: 'x' });
		const seite = aufbau({ aufgesetzt: () => ({ allein: true }) });
		zeile.runter(100, 100);
		seite.knoten.dispatchEvent(zeiger('pointerdown', 100, 100));
		zeile.weiter(88, 100);
		zeile.weiter(80, 130);
		expect(zeile.ablauf).toEqual(['greift']);
		expect(seite.ablauf).toEqual(['nichts']);
		zeile.hoch(80, 130);
	});
});

describe('Tempo', () => {
	const ziehen = (schritte: number[], pause = 0) => {
		const a = aufbau();
		a.runter(100, 100);
		for (const y of schritte) a.weiter(100, y);
		t += pause;
		a.hoch(100, schritte.at(-1)!);
		return Number(a.ablauf.at(-1)!.split(' ')[2]);
	};

	it('kommt aus den letzten 80 ms', () => {
		expect(ziehen([110, 120, 130, 140, 150])).toBeCloseTo(10 / 8, 1);
		// Erst schnell, dann langsam: Es zählt das Ende.
		expect(ziehen([140, 180, 220, 260, ...Array.from({ length: 12 }, (_, i) => 261 + i)])).toBeCloseTo(1 / 8, 1);
	});

	it('wer stehen bleibt und dann loslässt, hat keins', () => {
		expect(ziehen([110, 120, 130, 140], 120)).toBe(0);
	});

	it('kurz vor dem Loslassen zu zögern bremst', () => {
		expect(ziehen([110, 120, 130, 140, 150], 45)).toBeLessThan(0.7);
	});

	it('zählt auch, was der Browser zusammengefasst hat', () => {
		const a = aufbau();
		a.runter(100, 100);
		const punkte = [120, 150, 190].map((y, i) => ({ clientX: 100, clientY: y, timeStamp: t + 100 + i * 8 }));
		t += 116;
		fenster.dispatchEvent(zeiger('pointermove', 100, 190, { getCoalescedEvents: () => punkte }));
		t += 4;
		a.hoch(100, 190);
		expect(Number(a.ablauf.at(-1)!.split(' ')[2])).toBeGreaterThan(1);
	});
});

describe('Abbruch: Nichts löst aus, und nichts bleibt hängen', () => {
	const gezogen = () => {
		const a = aufbau();
		a.runter(100, 100);
		a.weiter(100, 112);
		a.weiter(100, 300);
		return a;
	};

	it.each([
		['zweiter Finger', (a: ReturnType<typeof aufbau>) => a.schick('pointerdown', { pointerId: 2, isPrimary: false })],
		['das System übernimmt', (a: ReturnType<typeof aufbau>) => a.schick('pointercancel')],
		['Gerät gedreht', () => {
			fenster.innerWidth = 852;
			fenster.dispatchEvent(new Event('resize'));
		}],
		['Tastatur geht auf', () => {
			fenster.visualViewport.height = 516;
			fenster.visualViewport.dispatchEvent(new Event('resize'));
		}],
		['eine andere App kommt nach vorn', () => fenster.dispatchEvent(new Event('blur'))],
		['der Tab geht weg', () => fenster.dispatchEvent(new Event('visibilitychange'))]
	] as [string, (a: ReturnType<typeof aufbau>) => unknown][])('%s', (_, was) => {
		const a = gezogen();
		was(a);
		a.weiter(100, 400);
		a.hoch(100, 400);
		expect(a.ablauf).toEqual(['greift', 'nichts']);
		expect(a.wege).toEqual([188]);
	});

	it('das Element ist unter dem Finger verschwunden', () => {
		const a = gezogen();
		a.knoten.isConnected = false;
		a.hoch(100, 300);
		expect(a.ablauf.at(-1)).toBe('nichts');
	});

	it('es gleitet gerade hinaus (inert)', () => {
		const a = gezogen();
		a.knoten.parentElement = { closest: () => ({}) };
		a.hoch(100, 300);
		expect(a.ablauf.at(-1)).toBe('nichts');
	});

	it('ein langer Druck hat inzwischen ein Menü geöffnet', () => {
		const a = aufbau();
		a.runter(100, 100);
		offene_dialoge = 1;
		a.weiter(100, 140);
		expect(a.ablauf).toEqual(['nichts']);
	});

	it('das Loslassen kam nie an: Der nächste Finger beginnt neu', () => {
		const a = gezogen();
		a.runter(50, 50);
		a.weiter(50, 62);
		a.weiter(50, 70);
		expect(a.ablauf).toEqual(['greift', 'nichts', 'greift']);
		expect(a.wege.at(-1)).toBe(8);
	});

	it('und eine andere Zeile auch, sie ist deshalb nicht gesperrt', () => {
		gezogen();
		const b = aufbau();
		b.runter(50, 50);
		b.weiter(50, 62);
		b.hoch(50, 62);
		expect(b.ablauf[0]).toBe('greift');
	});

	it('abgebaut mitten im Zug: still', () => {
		const a = gezogen();
		a.loesen();
		a.weiter(100, 400);
		a.hoch(100, 400);
		expect(a.ablauf).toEqual(['greift']);
	});

	it('eine kleine Änderung des Ausschnitts zählt nicht als Drehen', () => {
		const a = gezogen();
		fenster.visualViewport.height = 840;
		fenster.visualViewport.dispatchEvent(new Event('resize'));
		a.hoch(100, 300);
		expect(a.ablauf.at(-1)).toMatch(/^los/);
	});
});

describe('Danach', () => {
	const klick = () => {
		const e = new Event('click', { cancelable: true });
		fenster.dispatchEvent(e);
		return !e.defaultPrevented;
	};

	it('der Klick nach einem Zug kommt nicht durch, der nächste Tipp schon', () => {
		const a = aufbau();
		a.runter(100, 100);
		a.weiter(100, 112);
		a.hoch(100, 112);
		expect(klick()).toBe(false);
		a.runter(100, 100);
		a.hoch(100, 100);
		expect(klick()).toBe(true);
	});

	it('ging das Loslassen verloren, gilt der erste neue Tipp', () => {
		const a = aufbau();
		a.runter(100, 100);
		a.weiter(100, 112);
		a.runter(300, 700);
		a.hoch(300, 700);
		expect(a.ablauf).toEqual(['greift', 'nichts', 'getippt']);
		expect(klick()).toBe(true);
	});

	it('kommt keiner, schluckt der nächste Tipp auch keinen', () => {
		const a = aufbau();
		a.runter(100, 100);
		a.weiter(100, 112);
		a.hoch(100, 112);
		a.runter(100, 100);
		expect(klick()).toBe(true);
	});
});

describe('Scrollen von Safari', () => {
	it('hängt nur am Rand: Mitten im Inhalt wartet kein Scrollen auf uns', () => {
		let oben = true;
		const a = aufbau({}, { kante: () => oben, vorab: true });
		a.runter(100, 100);
		expect(a.scrollt(100, 106)).toBe(false);
		a.hoch(100, 106);
		oben = false;
		a.rollt.dispatchEvent(new Event('scroll'));
		a.runter(100, 100);
		expect(a.scrollt(100, 106)).toBe(true);
	});

	it('verhindert nur, was uns gehört: nach unten ja, nach oben und quer nicht', () => {
		const a = aufbau({ unserer: (r: Richtung) => r > 0 }, { vorab: true });
		a.runter(100, 100);
		expect(a.scrollt(100, 101)).toBe(true); // noch nicht zu sagen
		expect(a.scrollt(100, 104)).toBe(false);
		expect(a.scrollt(100, 96)).toBe(true);
		expect(a.scrollt(108, 103)).toBe(true);
	});

	it('ohne `vorab` erst, wenn gegriffen ist: Eine Zeile lässt die Seite scrollen, bis feststeht, dass gewischt wird', () => {
		const a = aufbau({ achse: 'x' }, {});
		a.runter(100, 100);
		expect(a.scrollt(106, 100)).toBe(true);
		a.weiter(112, 100);
		expect(a.scrollt(112, 100)).toBe(false);
	});

	it('gehört der Finger uns nicht, bleibt Safari unbehelligt', () => {
		const a = aufbau({ aufgesetzt: () => null }, { vorab: true });
		a.runter(100, 100);
		expect(a.scrollt(100, 130)).toBe(true);
	});
});
