/** Ein Tipp auf eine Mitteilung schließt erst, was gerade offen ist (lib/zurueck.ts › blaetter_zu). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/state', () => ({ page: { state: {} } }));

/** Was übereinanderliegt, das oberste zuletzt. */
let stapel: Blatt[] = [];
class Blatt {
	open = true;
	gebeten = 0;
	constructor(private beim_schliessen: (b: Blatt) => void, private bleibt = false) {}
	closest = () => this;
	matches = (was: string) => was === '[data-bleibt]' && this.bleibt;
	requestClose() {
		this.gebeten++;
		this.beim_schliessen(this);
	}
	zu() {
		this.open = false;
		stapel = stapel.filter((b) => b !== this);
	}
}
/** Fährt eine halbe Sekunde lang hinaus. */
const geht = (b: Blatt) => void setTimeout(() => b.zu(), 500);

describe('Vor dem Wechsel gehen die Blätter zu', () => {
	let blaetter_zu: () => Promise<boolean>;
	let ergebnis: boolean | undefined;
	const los = () => void blaetter_zu().then((ja) => (ergebnis = ja));

	beforeEach(async () => {
		stapel = [];
		ergebnis = undefined;
		vi.useFakeTimers();
		vi.stubGlobal('document', { elementFromPoint: () => stapel.at(-1) ?? null, querySelectorAll: () => stapel });
		({ blaetter_zu } = await import('#lib/zurueck'));
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('gleich weiter, wenn keins offen ist', async () => {
		los();
		await vi.advanceTimersByTimeAsync(0);
		expect(ergebnis).toBe(true);
	});

	it('eins nach dem anderen, von oben, und erst danach weiter', async () => {
		const [unten, oben] = [new Blatt(geht), new Blatt(geht)];
		stapel = [unten, oben];
		los();
		await vi.advanceTimersByTimeAsync(450);
		expect([oben.gebeten, unten.gebeten, ergebnis]).toEqual([1, 0, undefined]);
		await vi.advanceTimersByTimeAsync(700);
		expect([oben.open, unten.open, ergebnis]).toEqual([false, false, true]);
	});

	it('nur die Frage beim Anklopfen bleibt stehen, auch wenn darunter noch etwas zugeht', async () => {
		const [unten, frage] = [new Blatt(geht), new Blatt(geht, true)];
		stapel = [unten, frage];
		los();
		await vi.advanceTimersByTimeAsync(700);
		expect([unten.open, frage.gebeten, ergebnis]).toEqual([false, 0, true]);
	});

	it('hält unter der Frage etwas ein Blatt offen, bleibt man genauso schnell dort', async () => {
		stapel = [new Blatt(() => {}), new Blatt(geht, true)];
		los();
		await vi.advanceTimersByTimeAsync(1400);
		expect(ergebnis).toBe(false);
	});

	it('hält etwas das Blatt offen, bleibt man dort', async () => {
		stapel = [new Blatt(() => {})];
		los();
		await vi.advanceTimersByTimeAsync(1400);
		expect(ergebnis).toBe(false);
	});

	/** Das Blatt fragt, ob Getipptes weg kann. Nach `ms` antwortet jemand. */
	const mit_frage = (ms: number, verwerfen: boolean) => {
		const frage = new Blatt(() => {});
		const blatt = new Blatt((b) => {
			stapel.push(frage);
			setTimeout(() => {
				frage.zu();
				if (verwerfen) geht(b);
			}, ms);
		});
		stapel = [blatt];
	};

	it('„Änderungen verwerfen“ geht weiter, auch wenn jemand erst liest', async () => {
		mit_frage(8000, true);
		los();
		await vi.advanceTimersByTimeAsync(7900);
		expect(ergebnis).toBeUndefined();
		await vi.advanceTimersByTimeAsync(800);
		expect(ergebnis).toBe(true);
	});

	it('„Weiter bearbeiten“ bleibt hier', async () => {
		mit_frage(3000, false);
		los();
		await vi.advanceTimersByTimeAsync(4500);
		expect(ergebnis).toBe(false);
	});

	it('antwortet niemand, springt es später nicht doch noch weg', async () => {
		mit_frage(60_000, true);
		los();
		await vi.advanceTimersByTimeAsync(31_000);
		expect(ergebnis).toBe(false);
	});
});
