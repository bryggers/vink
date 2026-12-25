/**
 * Die Leitung der offenen Seite zum Server (lib/leitung.ts), mit gespieltem
 * Browser und gespielter Uhr. Das Schlimmste wäre „Alles ruhig“, obwohl
 * niemand mehr zuhört.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Stand } from '#lib/frische';
import { leitung, type Leitung } from '#lib/leitung';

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
	kommt(name: string, daten?: unknown) {
		this.dispatchEvent(Object.assign(new Event(name), { data: JSON.stringify(daten) }));
	}
	/** Offen, und der Server hat gesagt, wo er steht. */
	verbunden(nummer = 40) {
		this.steht();
		this.kommt('stand', { lauf: 'a', nummer });
	}
}
const letzte = () => Quelle.alle.at(-1)!;
const offene = () => Quelle.alle.filter((q) => q.readyState !== 2);

let sicht: 'visible' | 'hidden';
let gemeldet: ReturnType<typeof vi.fn<(stand: Stand | null, verbunden: boolean) => void>>;
let steht: ReturnType<typeof vi.fn<(ja: boolean) => void>>;
let ruht: ReturnType<typeof vi.fn<() => void>>;
let wacht: ReturnType<typeof vi.fn<() => void>>;
let l: Leitung;

beforeEach(() => {
	vi.useFakeTimers();
	Quelle.alle = [];
	sicht = 'visible';
	const doc = new EventTarget();
	Object.defineProperty(doc, 'visibilityState', { get: () => sicht });
	vi.stubGlobal('EventSource', Quelle);
	vi.stubGlobal('document', doc);
	vi.stubGlobal('window', new EventTarget());
	[gemeldet, steht, ruht, wacht] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
	l = leitung({ gemeldet, steht, ruht, wacht });
});
afterEach(() => {
	l.beenden();
	expect(vi.getTimerCount()).toBe(0);
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const wechsel = (s: 'visible' | 'hidden') => {
	sicht = s;
	document.dispatchEvent(new Event('visibilitychange'));
};
const geht = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('Leitung', () => {
	it('sagt nach dem Verbinden, bei welcher Nummer Vink steht, und danach jede Änderung', () => {
		letzte().steht();
		expect(gemeldet).not.toHaveBeenCalled();
		letzte().kommt('stand', { lauf: 'a', nummer: 40 });
		expect(gemeldet).toHaveBeenLastCalledWith({ lauf: 'a', nummer: 40 }, true);
		letzte().kommt('puls', 1);
		letzte().kommt('aenderung', { lauf: 'a', nummer: 41 });
		expect(gemeldet).toHaveBeenLastCalledWith({ lauf: 'a', nummer: 41 }, false);
		expect(gemeldet).toHaveBeenCalledTimes(2);
	});

	it('steht erst, wenn Vink gesagt hat, wo es steht: Öffnen kann sie auch ein Proxy, der dann alles zurückhält', async () => {
		letzte().steht();
		letzte().kommt('puls', 1);
		letzte().kommt('stand', {});
		expect([steht.mock.calls, gemeldet.mock.calls]).toEqual([[], []]);
		await geht(1100);
		// Ab hier fragt die Seite selbst nach.
		expect([steht.mock.calls, gemeldet.mock.calls]).toEqual([[[false]], [[null, false]]]);
		await geht(15_000);
		expect(Quelle.alle).toHaveLength(2);
		letzte().verbunden();
		expect(steht).toHaveBeenLastCalledWith(true);
	});

	it('und hält er jede zurück, versucht sie es immer seltener', async () => {
		const wann: number[] = [];
		for (let s = 0, n = 0; s < 200; s++) {
			if (Quelle.alle.length > n) (n = Quelle.alle.length), wann.push(s), letzte().steht();
			await geht(1000);
		}
		expect(wann).toEqual([0, 16, 33, 52, 75, 106, 151, 196]);
	});

	it('steht sie, heißt eine unlesbare Änderung: Es war etwas', () => {
		letzte().verbunden();
		letzte().kommt('aenderung', {});
		expect(gemeldet).toHaveBeenLastCalledWith(null, false);
	});

	it('versucht es nach einem Abriss selbst neu, immer seltener, höchstens alle dreißig Sekunden', async () => {
		letzte().verbunden();
		await geht(6000);
		const wann: number[] = [];
		const anfang = Date.now();
		letzte().bricht(false);
		expect(steht).toHaveBeenLastCalledWith(false);
		for (let i = 0, n = Quelle.alle.length; i < 1200; i++) {
			await geht(100);
			if (Quelle.alle.length === n) continue;
			n = Quelle.alle.length;
			wann.push(Math.round((Date.now() - anfang) / 1000));
			letzte().bricht(true);
		}
		expect(wann).toEqual([1, 3, 7, 15, 31, 61, 91]);
		expect(offene()).toHaveLength(0);
	});

	it('fängt erst wieder bei einer Sekunde an, wenn sie ein paar Sekunden stand: Beendet ein Proxy jede gleich, hämmert sie nicht', async () => {
		for (let i = 0; i < 50; i++) {
			if (letzte().readyState === 0) letzte().verbunden();
			await geht(45);
			if (letzte().readyState === 1) letzte().bricht(false);
			await geht(5);
		}
		// Zweieinhalb Sekunden: der erste und einer nach der ersten Pause.
		expect(Quelle.alle).toHaveLength(2);
		await geht(2000);
		letzte().verbunden();
		await geht(5100);
		const n = Quelle.alle.length;
		letzte().bricht(false);
		await geht(1000);
		expect(Quelle.alle).toHaveLength(n + 1);
	});

	it('lässt einem langsamen Verbinden seine Zeit', async () => {
		await geht(7100);
		expect(steht).toHaveBeenLastCalledWith(false);
		expect(Quelle.alle).toHaveLength(1);
		letzte().verbunden();
		expect(steht).toHaveBeenLastCalledWith(true);
	});

	it('sagt einmal je Abriss, dass ab jetzt etwas geschehen kann, ohne dass es jemand erfährt', async () => {
		letzte().verbunden();
		gemeldet.mockClear();
		for (let i = 0; i < 2; i++) {
			letzte().bricht(false);
			await geht(3000);
		}
		expect(gemeldet.mock.calls).toEqual([[null, false]]);
		letzte().verbunden(41);
		letzte().bricht(false);
		expect(gemeldet).toHaveBeenCalledTimes(3);
	});

	it('merkt am ausbleibenden Lebenszeichen, dass die Leitung tot ist', async () => {
		letzte().verbunden();
		for (let i = 0; i < 6; i++) {
			await geht(25_000);
			letzte().kommt('puls', 1);
		}
		expect(Quelle.alle).toHaveLength(1);
		await geht(71_000);
		expect(Quelle.alle.length).toBeGreaterThan(1);
	});

	it('sagt, dass sie weg ist, auch wenn niemand mit einem Fehler antwortet (VPN aus)', async () => {
		letzte().verbunden();
		steht.mockClear();
		wechsel('hidden');
		await geht(3600_000);
		wechsel('visible');
		expect(steht).toHaveBeenLastCalledWith(true);
		await geht(1100);
		expect(steht).toHaveBeenLastCalledWith(false);
		// Und sie bleibt nicht am ersten Versuch hängen.
		const vorher = Quelle.alle.length;
		await geht(15_000);
		expect(Quelle.alle.length).toBe(vorher + 1);
		letzte().verbunden();
		expect(steht).toHaveBeenLastCalledWith(true);
	});

	it('meldet kein „weg“, wenn sie schnell steht', async () => {
		await geht(400);
		letzte().verbunden();
		await geht(20_000);
		expect(steht).not.toHaveBeenCalledWith(false);
	});

	it('hält nie mehr als eine Leitung offen, auch wenn das Netz mitten in der Pause wiederkommt', async () => {
		letzte().verbunden();
		letzte().bricht(true);
		await geht(500);
		window.dispatchEvent(new Event('online'));
		letzte().verbunden();
		const n = Quelle.alle.length;
		await geht(10_000);
		expect(Quelle.alle).toHaveLength(n);
		expect(offene()).toHaveLength(1);
	});

	it('ist nach dem Aufräumen still', async () => {
		letzte().bricht(true);
		await geht(2900);
		l.beenden();
		for (const f of [gemeldet, steht, ruht, wacht]) f.mockClear();
		await geht(120_000);
		wechsel('hidden');
		await geht(10_000);
		wechsel('visible');
		l.verbinden();
		expect(offene()).toHaveLength(0);
		for (const f of [gemeldet, steht, ruht, wacht]) expect(f).not.toHaveBeenCalled();
	});
});

describe('Stellt jemand die Uhr', () => {
	it('zurück, während Vink im Hintergrund liegt, gilt das als lange Pause', () => {
		letzte().verbunden();
		wechsel('hidden');
		vi.setSystemTime(Date.now() - 86_400_000);
		wechsel('visible');
		expect(wacht).toHaveBeenCalledTimes(1);
	});

	it('zurück, während die Leitung verstummt, merkt sie es trotzdem', async () => {
		letzte().verbunden();
		await geht(30_000);
		vi.setSystemTime(Date.now() - 86_400_000);
		await geht(71_000);
		expect(Quelle.alle.length).toBeGreaterThan(1);
	});
});

describe('Im Hintergrund', () => {
	it('ruht sie nach einer Schonzeit ganz und versucht auch nichts mehr, wenn das Netz wiederkommt', async () => {
		letzte().verbunden();
		wechsel('hidden');
		await geht(4900);
		expect(offene()).toHaveLength(1);
		expect(ruht).not.toHaveBeenCalled();
		await geht(200);
		expect(offene()).toHaveLength(0);
		expect(ruht).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
		window.dispatchEvent(new Event('online'));
		l.verbinden();
		await geht(3600_000);
		expect(Quelle.alle).toHaveLength(1);
	});

	it('versucht sie es auch nach einem Abriss nicht mehr', async () => {
		letzte().bricht(true);
		wechsel('hidden');
		await geht(6000);
		const n = Quelle.alle.length;
		await geht(3600_000);
		expect(Quelle.alle).toHaveLength(n);
	});

	it('gilt beim Aufwachen nichts von vorher, und sie verbindet sich neu', async () => {
		letzte().verbunden();
		wechsel('hidden');
		await geht(8000);
		expect(wacht).not.toHaveBeenCalled();
		wechsel('visible');
		expect(wacht).toHaveBeenCalledTimes(1);
		expect(Quelle.alle).toHaveLength(2);
		letzte().verbunden(44);
		expect(gemeldet).toHaveBeenLastCalledWith({ lauf: 'a', nummer: 44 }, true);
	});

	it('merkt es auch, wenn iOS sie vor der Schonzeit einfriert und keine Uhr mehr läuft', () => {
		letzte().verbunden();
		wechsel('hidden');
		vi.setSystemTime(Date.now() + 3600_000);
		wechsel('visible');
		expect([ruht.mock.calls.length, wacht.mock.calls.length]).toEqual([1, 1]);
		expect(ruht.mock.invocationCallOrder[0]).toBeLessThan(wacht.mock.invocationCallOrder[0]);
		expect(Quelle.alle).toHaveLength(2);
		expect(offene()).toHaveLength(1);
	});

	it('schließt sofort, wenn der Browser das Einfrieren ankündigt, und wacht nach „Zurück“ aus dem Verlauf auf', () => {
		letzte().verbunden();
		wechsel('hidden');
		document.dispatchEvent(new Event('freeze'));
		expect(offene()).toHaveLength(0);
		sicht = 'visible';
		window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
		expect(wacht).toHaveBeenCalledTimes(1);
		window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
		expect(wacht).toHaveBeenCalledTimes(1);
		expect(offene()).toHaveLength(1);
	});

	it('ändert ein kurzer Blick weg nichts, außer die Leitung ist inzwischen zu oder verstummt', async () => {
		letzte().verbunden();
		wechsel('hidden');
		await geht(2000);
		wechsel('visible');
		expect(Quelle.alle).toHaveLength(1);
		wechsel('hidden');
		letzte().bricht(false);
		wechsel('visible');
		expect(Quelle.alle).toHaveLength(2);
		letzte().verbunden();
		await geht(59_000);
		wechsel('hidden');
		await geht(1500);
		wechsel('visible');
		expect(Quelle.alle).toHaveLength(3);
		expect(wacht).not.toHaveBeenCalled();
	});

	it('legt sich auch schlafen, wenn sie schon im Hintergrund beginnt', async () => {
		l.beenden();
		sicht = 'hidden';
		l = leitung({ gemeldet, steht, ruht, wacht });
		await geht(5100);
		expect(ruht).toHaveBeenCalledTimes(1);
		expect(offene()).toHaveLength(0);
	});
});
