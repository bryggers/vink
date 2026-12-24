/**
 * Die Leitung der offenen Seite zum Server (lib/leitung.ts), mit gespieltem
 * Browser und gespielter Uhr. Das Schlimmste wäre „Alles ruhig“, obwohl
 * niemand mehr zuhört.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leitung, nachlader } from '#lib/leitung';

class Quelle extends EventTarget {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSED = 2;
	static alle: Quelle[] = [];
	readyState = 0;
	onopen: (() => void) | null = null;
	onerror: (() => void) | null = null;
	constructor(readonly url: string) {
		super();
		Quelle.alle.push(this);
	}
	close() {
		this.readyState = 2;
	}
	steht() {
		this.readyState = 1;
		this.onopen?.();
	}
	/** `zu`: Der Browser gibt auf, etwa nach einer 502. Sonst versucht er es selbst wieder. */
	bricht(zu: boolean) {
		this.readyState = zu ? 2 : 0;
		this.onerror?.();
	}
	kommt(name: string) {
		this.dispatchEvent(new Event(name));
	}
}
const letzte = () => Quelle.alle.at(-1)!;
const offene = () => Quelle.alle.filter((q) => q.readyState !== 2);

let sicht: 'visible' | 'hidden';
let antwort: () => Promise<{ status: number }>;
let neu: ReturnType<typeof vi.fn<() => void>>;
let steht: ReturnType<typeof vi.fn<(ja: boolean) => void>>;
let zu: () => void;

beforeEach(() => {
	vi.useFakeTimers();
	Quelle.alle = [];
	sicht = 'visible';
	antwort = async () => ({ status: 200 });
	const doc = new EventTarget();
	Object.defineProperty(doc, 'visibilityState', { get: () => sicht });
	vi.stubGlobal('EventSource', Quelle);
	vi.stubGlobal('document', doc);
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal('fetch', (_: string, o: { signal: AbortSignal }) => Promise.race([antwort(), new Promise((_, nein) => o.signal.addEventListener('abort', () => nein(new Error('abgebrochen'))))]));
	neu = vi.fn();
	steht = vi.fn();
	zu = leitung({ neu, steht });
});
afterEach(() => {
	zu();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const wechsel = (s: 'visible' | 'hidden') => {
	sicht = s;
	document.dispatchEvent(new Event('visibilitychange'));
};

describe('Leitung', () => {
	it('lädt nach dem ersten Verbinden einmal: Was dazwischen geschah, reicht niemand nach', () => {
		expect(neu).not.toHaveBeenCalled();
		letzte().steht();
		expect(neu).toHaveBeenCalledTimes(1);
		letzte().kommt('puls');
		expect(neu).toHaveBeenCalledTimes(1);
		letzte().kommt('aenderung');
		expect(neu).toHaveBeenCalledTimes(2);
	});

	it('verbindet neu, wenn der Browser nach einer 502 aufgibt, und lädt erst dann', async () => {
		letzte().steht();
		antwort = async () => ({ status: 502 });
		letzte().bricht(true);
		expect(steht).toHaveBeenLastCalledWith(false);
		await vi.advanceTimersByTimeAsync(9500);
		expect(Quelle.alle).toHaveLength(1);
		antwort = async () => ({ status: 200 });
		await vi.advanceTimersByTimeAsync(3000);
		expect(Quelle.alle).toHaveLength(2);
		expect(neu).toHaveBeenCalledTimes(1);
		letzte().steht();
		expect(steht).toHaveBeenLastCalledWith(true);
		expect(neu).toHaveBeenCalledTimes(2);
	});

	it('führt zur Anmeldung, wenn die Sitzung vorbei ist, statt ewig zu fragen', async () => {
		letzte().steht();
		neu.mockClear();
		antwort = async () => ({ status: 401 });
		letzte().bricht(true);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(neu).toHaveBeenCalledTimes(1);
	});

	it('merkt am ausbleibenden Lebenszeichen, dass die Leitung tot ist', async () => {
		letzte().steht();
		for (let i = 0; i < 6; i++) {
			await vi.advanceTimersByTimeAsync(25_000);
			letzte().kommt('puls');
		}
		expect(Quelle.alle).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(71_000);
		expect(Quelle.alle.length).toBeGreaterThan(1);
	});

	it('sagt, dass sie weg ist, auch wenn niemand mit einem Fehler antwortet (VPN aus)', async () => {
		letzte().steht();
		steht.mockClear();
		wechsel('hidden');
		await vi.advanceTimersByTimeAsync(3600_000);
		wechsel('visible');
		expect(steht).toHaveBeenLastCalledWith(true);
		await vi.advanceTimersByTimeAsync(1100);
		expect(steht).toHaveBeenLastCalledWith(false);
		// Und sie bleibt nicht am ersten Versuch hängen.
		const vorher = Quelle.alle.length;
		await vi.advanceTimersByTimeAsync(16_000);
		expect(Quelle.alle.length).toBe(vorher + 1);
		letzte().steht();
		expect(steht).toHaveBeenLastCalledWith(true);
	});

	it('meldet kein „weg“, wenn sie schnell steht', async () => {
		await vi.advanceTimersByTimeAsync(400);
		letzte().steht();
		await vi.advanceTimersByTimeAsync(20_000);
		expect(steht).not.toHaveBeenCalledWith(false);
	});

	it('verbindet nach einer Pause im Hintergrund neu, nach einem kurzen Blick weg nicht', async () => {
		letzte().steht();
		wechsel('hidden');
		await vi.advanceTimersByTimeAsync(2000);
		wechsel('visible');
		expect(Quelle.alle).toHaveLength(1);
		wechsel('hidden');
		await vi.advanceTimersByTimeAsync(8000);
		wechsel('visible');
		expect(Quelle.alle).toHaveLength(2);
		expect(neu).toHaveBeenCalledTimes(1);
		letzte().steht();
		expect(neu).toHaveBeenCalledTimes(2);
	});

	it('hält nie mehr als eine Leitung offen, auch wenn sich Nachfrage und Rückkehr überholen', async () => {
		letzte().steht();
		let fertig: (r: { status: number }) => void = () => {};
		antwort = () => new Promise((r) => (fertig = r));
		letzte().bricht(true);
		await vi.advanceTimersByTimeAsync(3100);
		window.dispatchEvent(new Event('online'));
		letzte().steht();
		const n = Quelle.alle.length;
		fertig({ status: 200 });
		await vi.advanceTimersByTimeAsync(10_000);
		expect(Quelle.alle).toHaveLength(n);
		expect(offene()).toHaveLength(1);
	});

	it('ist nach dem Aufräumen still', async () => {
		antwort = async () => ({ status: 200 });
		letzte().bricht(true);
		await vi.advanceTimersByTimeAsync(2900);
		zu();
		neu.mockClear();
		steht.mockClear();
		await vi.advanceTimersByTimeAsync(120_000);
		wechsel('hidden');
		await vi.advanceTimersByTimeAsync(10_000);
		wechsel('visible');
		expect(offene()).toHaveLength(0);
		expect(neu).not.toHaveBeenCalled();
		expect(steht).not.toHaveBeenCalled();
	});
});

describe('Nachladen', () => {
	/** Wie SvelteKit: Das nächste Nachladen verwirft ein laufendes. */
	function kit(ms: number) {
		let lauf = 0;
		const angekommen: number[] = [];
		return { angekommen, laden: () => new Promise<void>((r) => { const ich = ++lauf; setTimeout(() => { if (ich === lauf) angekommen.push(Date.now()); r(); }, ms); }) };
	}

	it('kommt auch im Sturm an, nicht erst danach', async () => {
		const k = kit(400);
		const anfang = Date.now();
		const los = nachlader(k.laden);
		for (let i = 0; i < 60; i++) {
			los();
			await vi.advanceTimersByTimeAsync(80);
		}
		expect(k.angekommen[0] - anfang).toBeLessThan(700);
		expect(k.angekommen.length).toBeGreaterThan(5);
	});

	it('lädt nach dem letzten Ereignis noch einmal', async () => {
		const k = kit(400);
		const los = nachlader(k.laden);
		los();
		await vi.advanceTimersByTimeAsync(300);
		los();
		const letztes = Date.now();
		await vi.advanceTimersByTimeAsync(2000);
		expect(k.angekommen.at(-1)! - letztes).toBeGreaterThanOrEqual(400);
		expect(k.angekommen).toHaveLength(2);
	});

	it('bleibt nicht an einem hängenden Nachladen hängen und verträgt ein gescheitertes', async () => {
		let n = 0;
		const los = nachlader(() => (++n === 1 ? new Promise(() => {}) : Promise.reject(new Error('weg'))));
		los();
		await vi.advanceTimersByTimeAsync(1000);
		los();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(n).toBe(2);
		los();
		await vi.advanceTimersByTimeAsync(1000);
		expect(n).toBe(3);
	});
});
