/** Doppelt getippt oder gewischt zählt einmal (lib/einmal.ts). */
import { describe, expect, it, vi } from 'vitest';
import { einmal } from '#lib/einmal';

describe('Einmal je Sache', () => {
	it('hält einen zweiten Aufruf auf, bis der erste ganz fertig ist, und stört andere Sachen nicht', async () => {
		const je = einmal();
		const lief: string[] = [];
		let fertig: () => void = () => {};
		const erster = je(1, () => new Promise<string>((r) => (lief.push('a'), (fertig = () => r('a')))));
		expect(await je(1, async () => lief.push('noch einmal'))).toBeNull();
		expect(await je(2, async () => 'b')).toBe('b');
		fertig();
		expect(await erster).toBe('a');
		expect(await je(1, async () => 'wieder')).toBe('wieder');
		expect(lief).toEqual(['a']);
	});

	it('hebt bei einem Doppeltipp nur einmal auf, auch wenn die erste Antwort schon da ist', async () => {
		vi.useFakeTimers();
		try {
			const je = einmal();
			const aufheben = vi.fn(async () => 'aufgehoben');
			await je('alarm', aufheben, 500);
			vi.advanceTimersByTime(120);
			await je('alarm', aufheben, 500);
			expect(aufheben).toHaveBeenCalledTimes(1);
			vi.advanceTimersByTime(380);
			await je('alarm', aufheben, 500);
			expect(aufheben).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('gibt die Sache auch nach einem Fehler wieder frei', async () => {
		const je = einmal();
		await expect(je('x', () => Promise.reject(new Error('weg')))).rejects.toThrow('weg');
		expect(await je('x', async () => 'geht')).toBe('geht');
	});
});
