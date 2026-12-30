/**
 * Spielt die Migrationen aus drizzle/ ein. Läuft beim Start des
 * Containers, vor dem Server – siehe start.sh.
 */
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
	console.error('DATABASE_URL fehlt.');
	process.exit(1);
}

// Ohne onnotice schreibt postgres.js bei jedem Start die NOTICEs von
// „create schema if not exists“ als Objekt ins Log, das wie ein Fehler aussieht.
const verbindung = postgres(url, { max: 1, onnotice: () => {} });
await migrate(drizzle(verbindung), { migrationsFolder: './drizzle' });
await verbindung.end();
console.log('Migrationen eingespielt.');
