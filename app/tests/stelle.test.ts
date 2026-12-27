/** Wo eben noch „Rückgängig“ stand, gilt einen Augenblick lang kein Tipp (lib/stelle.ts). Dass der Finger das Richtige trifft, zeigt nur ein Browser. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stelle_halten } from '#lib/stelle';

class Platz {
	style: Record<string, string> = {};
	attr: Record<string, string> = {};
	hoert: Record<string, () => void> = {};
	setAttribute = (n: string, w: string) => void (this.attr[n] = w);
	addEventListener = (art: string, tun: () => void) => void (this.hoert[art] = tun);
	remove = () => void (liegt = liegt.filter((p) => p !== this));
}
let liegt: Platz[] = [];
const ueber = { append: (p: Platz) => void liegt.push(p) } as unknown as Element;
const knopf = (left = 280, top = 700, width = 90, height = 44) => ({ getBoundingClientRect: () => ({ left, top, width, height }) }) as unknown as Element;

beforeEach(() => {
	liegt = [];
	vi.useFakeTimers();
	vi.stubGlobal('document', { createElement: () => new Platz() });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Die Stelle eines Knopfs, der eben ging', () => {
	it('fängt den Finger genau dort und ein wenig daneben', () => {
		stelle_halten(knopf(), ueber);
		expect(liegt.map((p) => p.style)).toEqual([expect.objectContaining({ position: 'fixed', left: '268px', top: '688px', width: '114px', height: '68px', pointerEvents: 'auto', zIndex: '1000' })]);
	});

	it('ist nach einer halben Sekunde wieder frei', () => {
		stelle_halten(knopf(), ueber);
		vi.advanceTimersByTime(480);
		expect(liegt).toHaveLength(1);
		vi.advanceTimersByTime(40);
		expect(liegt).toHaveLength(0);
	});

	it('bleibt, solange dort jemand weitertippt', () => {
		stelle_halten(knopf(), ueber);
		for (let i = 0; i < 5; i++) {
			vi.advanceTimersByTime(300);
			expect(liegt).toHaveLength(1);
			liegt[0].hoert.pointerdown();
		}
		vi.advanceTimersByTime(520);
		expect(liegt).toHaveLength(0);
	});

	it('hört selbst auf Klicks, und für die Vorlesestimme ist sie nicht da', () => {
		stelle_halten(knopf(), ueber);
		expect(liegt[0].hoert.click).toBeTypeOf('function');
		expect(liegt[0].attr['aria-hidden']).toBe('true');
		// Sonst blitzte sie am iPhone unter dem Finger grau auf.
		expect(liegt[0].style.webkitTapHighlightColor).toBe('transparent');
	});

	it('gibt es nicht, wo kein Knopf war', () => {
		stelle_halten(undefined, ueber);
		stelle_halten(null, ueber);
		stelle_halten(knopf(0, 0, 0, 0), ueber);
		expect(liegt).toEqual([]);
	});

	it('hält der Hinweis fest, noch bevor er geht', () => {
		const quelle = readFileSync('src/lib/components/Hinweis.svelte', 'utf8');
		expect(quelle).toMatch(/\$effect\.pre\(\(\) => \{\s*if \(!hinweis\.aktuell\) return;\s*return \(\) => stelle_halten\(knopf_hier, platz\);/);
		expect(quelle).toContain('bind:this={knopf_hier}');
	});
});
