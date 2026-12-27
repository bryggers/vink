/** Der leise Tick unter dem Finger (lib/haptik.ts): viele Knöpfe auf einmal, ohne dass jeder die Seite neu rechnen lässt. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const folge: string[] = [];
const element = (art: string) => ({ art, style: {} as Record<string, string>, kinder: [] as unknown[], className: '', setAttribute() {}, addEventListener() {}, append(x: unknown) { folge.push(`${art} ändern`); this.kinder.push(x); }, remove: vi.fn() });
type E = ReturnType<typeof element>;
let finger = true;
beforeEach(() => {
	folge.length = 0;
	finger = true;
	vi.resetModules();
	vi.stubGlobal('matchMedia', () => ({ matches: finger }));
	vi.stubGlobal('document', { createElement: (art: string) => element(art) });
	vi.stubGlobal('getComputedStyle', (e: E) => (folge.push(`${e.art} ansehen`), { position: e.art === 'lose' ? 'static' : 'relative' }));
});
afterEach(() => vi.unstubAllGlobals());

it('sieht erst alle an und ändert dann alle', async () => {
	const { spuerbar } = await import('#lib/haptik');
	const knoepfe = [element('fest'), element('lose'), element('fest')];
	const weg = knoepfe.map((k) => spuerbar(k as unknown as HTMLElement, undefined as never) as { destroy: () => void });
	folge.length = 0;
	await Promise.resolve();
	expect(folge).toEqual(['fest ansehen', 'lose ansehen', 'fest ansehen', 'fest ändern', 'lose ändern', 'fest ändern']);
	expect(knoepfe.map((k) => k.style.position)).toEqual([undefined, 'relative', undefined]);
	const etikett = knoepfe[0].kinder[0] as E;
	weg[0].destroy();
	expect(etikett.remove).toHaveBeenCalledOnce();
});

it('am Mac kommt nichts dazu', async () => {
	finger = false;
	const { spuerbar } = await import('#lib/haptik');
	const k = element('fest');
	spuerbar(k as unknown as HTMLElement, undefined as never);
	await Promise.resolve();
	expect(k.kinder).toEqual([]);
});
