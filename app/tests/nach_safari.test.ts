/** Der Weg in eine andere App (lib/nach_safari.ts): Wann übernimmt Safari, wann bleibt es ein gewöhnlicher Link? */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nach_safari } from '../src/lib/nach_safari';

const HIER = 'https://hier.example.net/einstellungen';
const IPHONE = { standalone: true, maxTouchPoints: 5 };

afterEach(() => vi.unstubAllGlobals());

/** Tippt auf einen Link. Liefert, wohin die Seite selbst geht, oder `null`, wenn der Browser dem Link folgt wie sonst. */
function tippen(href: string, geraet: object): string | null {
	const ort = { href: HIER };
	vi.stubGlobal('navigator', geraet);
	vi.stubGlobal('location', ort);
	const preventDefault = vi.fn();
	nach_safari({ currentTarget: { href }, preventDefault } as unknown as MouseEvent);
	// Beides zugleich oder keins: sonst öffnete iOS zwei Fenster oder gar keins.
	expect(preventDefault).toHaveBeenCalledTimes(ort.href === HIER ? 0 : 1);
	return ort.href === HIER ? null : ort.href;
}

describe('Ein Link in eine andere App', () => {
	it('geht vom Home-Bildschirm aus an Safari, mit allem, was in der Adresse steht', () => {
		expect(tippen('https://dort.example.net/alarm/7?von=/verlauf#kurve', IPHONE)).toBe('x-safari-https://dort.example.net/alarm/7?von=/verlauf#kurve');
	});

	it('bleibt im Browser ein gewöhnlicher Link, am Mac auch in der App aus dem Dock', () => {
		const im_tab = { standalone: false, maxTouchPoints: 5 };
		const android = { maxTouchPoints: 5 };
		const dock = { standalone: true, maxTouchPoints: 0 };
		for (const geraet of [im_tab, android, dock]) expect(tippen('https://dort.example.net/', geraet)).toBeNull();
	});

	it('bleibt es auch ohne https und vor iOS 17, dort täte der Tipp sonst nichts', () => {
		expect(tippen('http://homeassistant.local:8123/profile/security', IPHONE)).toBeNull();
		vi.stubGlobal('URL', class {});
		expect(tippen('https://dort.example.net/', IPHONE)).toBeNull();
	});
});
