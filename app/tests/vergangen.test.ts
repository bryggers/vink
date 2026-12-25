/** Wie lange etwas her ist, wenn das Gerät schläft oder jemand die Uhr stellt (lib/vergangen.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { moment, seit, wach_seit } from '#lib/vergangen';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('zählt gewöhnlich, wie jede Uhr', () => {
	const m = moment();
	vi.advanceTimersByTime(1500);
	expect([seit(m), wach_seit(m)]).toEqual([1500, 1500]);
});

it('zählt die Zeit mit, die das Gerät schlief: Nur die Tageszeit lief da weiter', () => {
	const m = moment();
	vi.setSystemTime(Date.now() + 600_000);
	vi.advanceTimersByTime(1000);
	expect([seit(m), wach_seit(m)]).toEqual([601_000, 1000]);
});

it('weiß es nicht, wenn die Uhr zurückging, und sagt dann nie „eben erst“', () => {
	const m = moment();
	vi.setSystemTime(Date.now() - 86_400_000);
	vi.advanceTimersByTime(1000);
	expect([seit(m), wach_seit(m)]).toEqual([Infinity, 1000]);
});
