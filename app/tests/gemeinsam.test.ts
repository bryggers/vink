import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import gemeinsam from '../gemeinsam.json';

it('führt alle gemeinsamen Dateien des Anklopfens', () => {
	for (const pfad of ['src/lib/nachbar.ts', 'src/lib/server/klopfen.ts', 'src/lib/server/kurz.ts',
		'tests/nachbar.test.ts', 'tests/klopfen_gemeinsam.ts', 'tests/gemeinsam.test.ts']) {
		expect(Object.keys(gemeinsam.sha256)).toContain(pfad);
	}
});
for (const [pfad, soll] of Object.entries(gemeinsam.sha256)) {
	it(pfad + ' stimmt mit Pleje überein', () => {
		const daten = readFileSync(new URL('../' + pfad, import.meta.url));
		const ist = createHash('sha256').update(daten).digest('hex');
		expect(ist, pfad + ' in ' + gemeinsam.quelle + ' ändern und werkzeuge/gemeinsam.mjs ausführen').toBe(soll);
	});
}
