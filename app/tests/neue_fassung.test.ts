/** Nach einem Update: Der nächste Wechsel lädt die Seite ganz neu, außer er schließt nur ein Blatt oder der Server ist weg. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const updated = { current: false };
const goto = vi.hoisted(() => vi.fn(async (_ziel: string) => undefined));
const seite = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('$app/state', () => ({ updated, page: seite }));
vi.mock('$app/navigation', () => ({ goto }));

const weg = (mehr = {}) => ({ type: 'link', willUnload: false, to: { url: new URL('https://app.example.org/ziel') }, cancel: vi.fn(), ...mehr });
let ort: { href: string; replace: ReturnType<typeof vi.fn> };
let da: boolean;
const erreichbar = vi.fn(async () => da);
const { neue_fassung } = await import('#lib/neue_fassung');
/** Wechselt, und wartet ab, was daraus wird. */
async function wechseln(mehr = {}) {
	const w = weg(mehr);
	neue_fassung(w as never, erreichbar);
	await new Promise((r) => setTimeout(r));
	return w.cancel.mock.calls.length;
}
beforeEach(() => {
	vi.clearAllMocks();
	[updated.current, da] = [true, true];
	seite.state = {};
	vi.stubGlobal('location', (ort = { href: 'vorher', replace: vi.fn() }));
	vi.stubGlobal('window', { addEventListener: vi.fn() });
});

describe('Neue Fassung', () => {
	it('kommt mit dem nächsten Wechsel, und die alte Seite wechselt nicht erst noch', async () => {
		expect([await wechseln(), ort.href]).toEqual([1, 'https://app.example.org/ziel']);
		expect(goto).not.toHaveBeenCalled();
	});
	it('nimmt einen Schritt zurück im Verlauf nicht zurück', async () => {
		expect([await wechseln({ type: 'popstate' }), ort.href]).toEqual([0, 'https://app.example.org/ziel']);
	});
	it('ist der Server gerade weg, käme auch die neue nicht: Dann wechselt noch einmal die alte', async () => {
		da = false;
		// Den Wechsel, den `goto` anstößt, sieht `beforeNavigate` auch.
		goto.mockImplementationOnce(async () => void neue_fassung(weg() as never, erreichbar));
		expect([await wechseln(), ort.href, goto.mock.calls]).toEqual([1, 'vorher', [['https://app.example.org/ziel']]]);
		expect(erreichbar).toHaveBeenCalledOnce();
		// Und beim nächsten Mal, wenn er wieder da ist, die neue.
		da = true;
		expect([await wechseln(), ort.href]).toEqual([1, 'https://app.example.org/ziel']);
	});
	it('bei einem Schritt im Verlauf ohne Server bleibt es bei der alten, sie wechselt ja schon', async () => {
		da = false;
		expect([await wechseln({ type: 'popstate' }), ort.href, goto.mock.calls.length]).toEqual([0, 'vorher', 0]);
	});
	it('stört sonst nicht: ohne Update, beim Verlassen, ohne Ziel', async () => {
		updated.current = false;
		await wechseln();
		updated.current = true;
		await wechseln({ willUnload: true });
		await wechseln({ to: null });
		expect([ort.href, erreichbar.mock.calls.length]).toEqual(['vorher', 0]);
	});
	it('ein Blatt über der Seite ist kein Wechsel, es geht gleich beim ersten Tipp auf', async () => {
		expect([await wechseln({ shallow: true }), ort.href]).toEqual([0, 'vorher']);
		expect(erreichbar).not.toHaveBeenCalled();
	});
	it('ist das offene Formular ein Schritt im Verlauf, tritt die neue Seite an seine Stelle: Zurück führte sonst in ein leeres', async () => {
		seite.state = { blatt: 'neu' };
		expect([await wechseln(), ort.href, ort.replace.mock.calls]).toEqual([1, 'vorher', [['https://app.example.org/ziel']]]);
	});
	it('wartet, wenn der Schritt nur ein Blatt schließt: Getipptes bliebe sonst nicht stehen', async () => {
		const { blatt_zuerst } = await import('#lib/zurueck');
		const oben = (blatt: unknown) => vi.stubGlobal('document', { elementFromPoint: () => ({ closest: () => blatt }) });
		oben({ requestClose: vi.fn(), hasAttribute: () => false });
		expect(blatt_zuerst(weg({ type: 'popstate' }) as never)).toBe(true);
		expect(blatt_zuerst(weg() as never)).toBe(false);
		oben(null);
		expect(blatt_zuerst(weg({ type: 'popstate' }) as never)).toBe(false);
	});
});
