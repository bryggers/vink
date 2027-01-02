/** Wie Blätter schließen (`schliessbar` in lib/dialog.ts). */
import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest';
import { schliessbar } from '#lib/dialog';

// Nur für den Auftritt: Wie das Blatt fährt, ist hier gleich.
vi.mock('#lib/lauf', () => ({
	Lauf: class {
		lage = 0;
		halt = () => ({ lage: 0, tempo: 0 });
		setzen() {}
		fahren = async () => true;
	},
	ruhig: () => true,
	blenden: async () => {},
	klar() {}
}));

let dialog: EventTarget & { open: boolean };
let zu: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
	vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
	vi.stubGlobal('document', { documentElement: { classList: { add() {}, remove() {} } }, querySelectorAll: () => [] });
	dialog = Object.assign(new EventTarget(), { open: true });
	schliessbar(dialog as HTMLDialogElement, (zu = vi.fn()));
});
afterEach(() => vi.unstubAllGlobals());

/** Kommt beim Dialog an, `von` ist, wo es begann. `true`: Der Browser soll nichts von selbst tun. */
const cancel = (von: unknown = dialog) => {
	const e = Object.defineProperty(new Event('cancel', { bubbles: true, cancelable: true }), 'target', { value: von });
	return !dialog.dispatchEvent(e);
};

test('Zurückwischen schließt es, über die Komponente und nicht über den Browser', () => {
	expect(cancel()).toBe(true);
	expect(zu).toHaveBeenCalledOnce();
});

test('wer die Fotoauswahl abbricht, meint nicht das Blatt', () => {
	expect(cancel({ type: 'file' })).toBe(false);
	expect(zu).not.toHaveBeenCalled();
});

describe('Der zweite Tipp eines Doppeltipps auf das, was das Blatt öffnet', () => {
	let fenster: EventTarget;
	let auftritt: () => { tippen: () => boolean; herein: () => void };
	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ['performance'] });
		vi.resetModules();
		vi.stubGlobal('window', (fenster = Object.assign(new EventTarget(), { innerHeight: 800 })));
		const { Auftritt } = await import('#lib/dialog');
		const neu = () => {
			const d = Object.assign(new EventTarget(), { open: false, showModal: () => void (d.open = true) });
			const a = new Auftritt(d as never, { getBoundingClientRect: () => ({ top: 0 }) } as never, {} as never);
			/** Ein Tipp an derselben Stelle. `true`: Er kommt im Blatt nicht an. */
			const tippen = () => !d.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { detail: 1, clientX: 10, clientY: 20 }));
			return { tippen, herein: () => a.herein() };
		};
		// Erst das erste Blatt hört am Fenster zu.
		neu();
		auftritt = neu;
	});
	afterEach(() => vi.useRealTimers());
	const aufsetzen = () => fenster.dispatchEvent(Object.assign(new Event('pointerdown'), { clientX: 10, clientY: 20 }));

	it('kommt nicht an', () => {
		aufsetzen();
		const b = auftritt();
		b.herein();
		vi.advanceTimersByTime(200);
		expect(b.tippen()).toBe(true);
	});

	it('zählt ab dem Aufgehen: Auch wenn das Blatt erst spät kommt oder der Finger lange liegt, trifft er nichts darin', () => {
		aufsetzen();
		vi.advanceTimersByTime(450);
		const b = auftritt();
		b.herein();
		vi.advanceTimersByTime(300);
		expect(b.tippen()).toBe(true);
		vi.advanceTimersByTime(100);
		expect(b.tippen()).toBe(false);
	});

	it('nach einem Tastendruck gibt es keinen ersten: Escape öffnet die Rückfrage, der Tipp darauf gilt', () => {
		aufsetzen();
		fenster.dispatchEvent(new Event('keydown'));
		const b = auftritt();
		b.herein();
		expect(b.tippen()).toBe(false);
	});
});
