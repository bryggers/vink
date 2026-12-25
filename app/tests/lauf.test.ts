/** Die Feder auf dem Compositor (lib/lauf.ts): wie etwas Neues anläuft und wo es steht, wenn jemand hineingreift. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TAKT } from '#lib/feder';
import { Lauf } from '#lib/lauf';

const FEDER = { antwort: 350, daempfung: 1 };
function knoten() {
	const a = { currentTime: 0, onfinish: null as (() => void) | null, cancel: vi.fn() };
	const stil: Record<string, string> = {};
	const wege: string[][] = [];
	const klassen = new Set<string>();
	const animate = (bilder: { translate: string }[]) => (wege.push(bilder.map((b) => b.translate)), a);
	return { a, stil, wege, klassen, el: { animate, classList: { toggle: (n: string, ja: boolean) => void (ja ? klassen.add(n) : klassen.delete(n)) }, style: { setProperty: (k: string, w: string) => void (stil[k] = w) } } as unknown as HTMLElement };
}
beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('document', { visibilityState: 'visible' });
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
const blatt = (k: ReturnType<typeof knoten>) => new Lauf(() => [{ knoten: k.el, bild: (l) => ({ translate: `${l}px` }) }], 800);

it('Neues steht zwei Bilder, bis es gezeichnet ist, dann erst zieht die Feder an', () => {
	const k = knoten();
	void blatt(k).fahren(0, { feder: FEDER, neu: true });
	expect(k.wege[0].slice(0, 3)).toEqual(['800px', '800px', '800px']);
	expect(parseFloat(k.wege[0][3])).toBeLessThan(790);
	expect(k.a.currentTime).toBe(0);
});
it('bis es steht, rollt darin nichts, danach wieder', async () => {
	const k = knoten();
	const kam_an = blatt(k).fahren(0, { feder: FEDER, neu: true });
	expect(k.klassen.has('kommt')).toBe(true);
	k.a.onfinish!();
	expect([await kam_an, k.klassen.has('kommt')]).toEqual([true, false]);
});
it('auch, wenn jemand hineingreift', () => {
	const k = knoten();
	const l = blatt(k);
	void l.fahren(0, { feder: FEDER, neu: true });
	l.halt();
	expect(k.klassen.has('kommt')).toBe(false);
});
it('was schon da ist, zieht sofort weiter', () => {
	const k = knoten();
	const l = blatt(k);
	l.setzen(800);
	void l.fahren(0, { feder: FEDER });
	expect([k.wege[0][0], k.a.currentTime, k.klassen.size]).toEqual(['800px', TAKT, 0]);
});
it('schließt es jemand im Vorlauf, steht es noch ganz draußen', async () => {
	const k = knoten();
	const l = blatt(k);
	const kam_an = l.fahren(0, { feder: FEDER, neu: true });
	k.a.currentTime = TAKT;
	expect(l.halt()).toEqual({ lage: 800, tempo: 0 });
	expect([await kam_an, k.stil.translate]).toEqual([false, '800px']);
});
it('steht der Tab, kommt es trotzdem an', async () => {
	const k = knoten();
	const l = blatt(k);
	const kam_an = l.fahren(0, { feder: FEDER, neu: true });
	vi.advanceTimersByTime(3000);
	expect([await kam_an, l.lage]).toEqual([true, 0]);
});
