import { beforeEach, describe, expect, it, vi } from 'vitest';

type M = typeof import('#lib/wo_war');
let m: M;
beforeEach(async () => {
	vi.resetModules();
	m = await import('#lib/wo_war');
});

describe('Jeder Bereich merkt sich, wo man war', () => {
	it('die Seite und wie weit sie gerollt war, je Bereich für sich', () => {
		m.verlasse('/a', '/a/7?von=/a', 340, 1000);
		m.verlasse('/b', '/b', 120, 2000);
		expect(m.wo_war('/a', 3000)).toMatchObject({ href: '/a/7?von=/a', y: 340 });
		expect(m.wo_war('/b', 3000)).toMatchObject({ href: '/b', y: 120 });
		expect(m.wo_war('/c', 3000)).toBeNull();
	});
	it('zehn Minuten lang, danach beginnt er von vorn', () => {
		m.verlasse('/a', '/a/7', 340, 0);
		expect(m.wo_war('/a', 9 * 60_000)).not.toBeNull();
		expect(m.wo_war('/a', 10 * 60_000)).toBeNull();
	});
	it('„‹ …“ als Verweis findet die Liste wieder, sonst beginnt jede Seite oben', () => {
		m.verlasse('/a', '/a?art=neu', 340, 0);
		m.verlasse(undefined, '/einstellungen', 90, 0);
		expect(m.wieder_da('/a', 1000)).toBeNull();
		m.zurueck_zur_liste('/a');
		expect(m.kehrt_zurueck()).toBe(true);
		expect(m.wieder_da('/a', 1000)).toBe(340);
		expect(m.kehrt_zurueck()).toBe(false);
		// Kommt es nach dem Tipp anders, gilt er nicht mehr.
		m.zurueck_zur_liste('/a');
		expect(m.wieder_da('/einstellungen', 1000)).toBeNull();
		expect(m.wieder_da('/a', 1000)).toBeNull();
	});
});
