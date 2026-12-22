import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const hier = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Eigene Konfiguration ohne das SvelteKit-Plugin: Die Tests laufen gegen
 * eine Postgres-Datenbank im Speicher (PGlite) mit denselben Migrationen
 * wie in Betrieb, nie gegen eine echte.
 */
export default defineConfig({
	// tsconfig.json erbt von $app/tsconfig, das nur das SvelteKit-Plugin kennt.
	oxc: { tsconfig: false } as never,
	resolve: {
		alias: {
			'#lib': hier('./src/lib'),
			// Ersatzwerte statt Umgebung: Freiwilliges ist leer, damit nichts nach draußen geht.
			'$app/env/private': hier('./tests/umgebung.ts'),
			'$app/env/public': hier('./tests/umgebung.ts'),
			// Nach den beiden oben: Vite nimmt den ersten passenden Eintrag.
			'$app/env': hier('./tests/app_env.ts')
		}
	},
	test: {
		include: ['tests/**/*.test.ts'],
		env: { TZ: 'Europe/Berlin' },
		setupFiles: ['tests/setup.ts'],
		testTimeout: 30_000,
		hookTimeout: 60_000
	}
});
