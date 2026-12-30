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
await migrate(drizzle(verbindung), { migrationsFolder: './drizzle' }).catch((f: Error & { cause?: Error }) => {
	// Steht im Passwort ein / oder ?, hält postgres.js ein Stück davon für den Namen des Servers, und es stünde hier im Log.
	if (!/^\w+:\/\/[^/?]*[/?].*@/.test(url)) throw f;
	console.error('DATABASE_URL: Sonderzeichen im Passwort müssen kodiert sein, / etwa als %2F und ? als %3F.');
	process.exit(1);
});
await verbindung.end();
console.log('Migrationen eingespielt.');
