/** Ohne https gibt der Browser Mitteilungen nirgends frei. Der Rat zum Home-Bildschirm half dort niemandem. */
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { ohne_https } from '#lib/push';

afterEach(() => vi.unstubAllGlobals());

it('steht über http der wahre Grund da, vor dem Weg zum Home-Bildschirm', () => {
	expect(ohne_https()).toBe(false);
	for (const isSecureContext of [true, false]) {
		vi.stubGlobal('window', { isSecureContext });
		expect(ohne_https()).toBe(!isSecureContext);
	}
	const seite = readFileSync(new URL('../src/lib/components/EinstellungenInhalt.svelte', import.meta.url), 'utf8');
	const [grund, rat] = [seite.indexOf('ohne_https()}'), seite.search(/zum Home-Bildschirm hinzufügen|„Zum Home-Bildschirm“, dann/)];
	expect(grund).toBeGreaterThan(0);
	expect(rat).toBeGreaterThan(grund);
});
