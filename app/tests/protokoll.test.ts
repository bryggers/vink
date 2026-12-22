/** Was nicht ins Log darf, lib/server/protokoll.ts. */
import { describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { log_schuetzen, ohne_werte } from '#lib/server/protokoll';

const GEHEIM = 'sitzung-die-niemand-sehen-darf';

/** Ein echter Fehler von Drizzle: Die Abfrage scheitert, ihre Werte stehen im Text. */
const abfragefehler = (): Promise<Error> =>
	db.execute(sql`select * from gibt_es_nicht where id = ${GEHEIM}`).then(
		() => new Error('ging'),
		(f) => f
	);

describe('Log', () => {
	it('lässt die Werte einer gescheiterten Abfrage weg, den Grund nicht', async () => {
		const f = new Error('Failed query: select 1 from sitzung where id = $1\nparams: ' + GEHEIM, { cause: new Error('Connection terminated') });
		const s = String(ohne_werte(f));
		expect(s).not.toContain(GEHEIM);
		expect(s).toContain('Failed query: select 1');
		expect(s).toContain('Grund: Connection terminated');
		expect(s).toMatch(/\n {4}at /);
	});

	it('auch bei Zeilenumbrüchen in den Werten, als Text und als Ursache', () => {
		const text = `Failed query: x\nparams: a\nb ${GEHEIM}\nc\n    at irgendwo (x.ts:1:1)`;
		expect(ohne_werte(text)).toBe('Failed query: x\nparams: …\n    at irgendwo (x.ts:1:1)');
		expect(ohne_werte(`Failed query: x\nparams: ${GEHEIM}`)).toBe('Failed query: x\nparams: …');
		const aussen = new Error('Sitzung nicht lesbar', { cause: new Error(`Failed query: x\nparams: ${GEHEIM}`) });
		expect(String(ohne_werte(aussen))).not.toContain(GEHEIM);
	});

	it('lässt alles andere, wie es ist', () => {
		const f = new Error('Connection refused');
		expect(ohne_werte(f)).toBe(f);
		expect(ohne_werte({ a: 1 })).toEqual({ a: 1 });
		expect(ohne_werte('params: im Satz')).toBe('params: im Satz');
	});

	it('greift bei console.error und mit einem echten Fehler der Datenbank', async () => {
		const zeilen: unknown[][] = [];
		const spion = vi.spyOn(console, 'error').mockImplementation((...t) => void zeilen.push(t));
		log_schuetzen();
		const f = await abfragefehler();
		console.error('[probe]', f);
		spion.mockRestore();
		expect(f.message).toContain(GEHEIM);
		expect(zeilen).toHaveLength(1);
		expect(zeilen.flat().join(' ')).not.toContain(GEHEIM);
		expect(zeilen.flat().join(' ')).toContain('gibt_es_nicht');
	});
});
