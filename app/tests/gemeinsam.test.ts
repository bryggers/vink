import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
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

const compose_dateien = ['docker-compose.yml', 'beispiele/komplett/docker-compose.yml'].map((d) => new URL('../../docker/' + d, import.meta.url)).filter((d) => existsSync(d));
it.each(compose_dateien.map((d) => [d.pathname.split('/docker/').at(-1)!, d] as const))('sichert mit demselben Nachtprogramm wie Pleje: %s', (_, datei) => {
	const compose = readFileSync(datei, 'utf8');
	const teile = compose.split("        cat > /nachtprogramm <<'ENDE'\n");
	expect(teile).toHaveLength(2);
	const [skript, start] = teile[1].split('        ENDE\n');
	expect(createHash('sha256').update(skript).digest('hex'), 'app/werkzeuge/sicherung.sh in Pleje ändern und werkzeuge/gemeinsam.mjs ausführen').toBe(gemeinsam.sicherung);
	expect(start.startsWith('        exec sh /nachtprogramm "$$@"\n')).toBe(true);
});
