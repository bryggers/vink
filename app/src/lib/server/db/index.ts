import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { DATABASE_URL, DB_VERBINDUNGEN } from '$app/env/private';
import * as schema from './schema';

/**
 * Die Verbindung entsteht beim ersten Zugriff, nicht beim Import: Sonst
 * bräuchte schon `npm run build` eine laufende Datenbank. Dass
 * DATABASE_URL gesetzt ist, prüft src/env.ts beim Start.
 */
let client: ReturnType<typeof postgres> | undefined;
/**
 * In `npm run dev` lädt Vite dieses Modul nach Änderungen neu. Die
 * Verbindung von davor muss dann zu: PGlite nimmt nur eine an.
 */
const vorher = globalThis as { __vink_db?: ReturnType<typeof postgres> };
let instanz: PostgresJsDatabase<typeof schema> | undefined;

function verbinden(): PostgresJsDatabase<typeof schema> {
	if (instanz) return instanz;
	void vorher.__vink_db?.end({ timeout: 0 }).catch(() => undefined);
	client = vorher.__vink_db = postgres(DATABASE_URL, { max: DB_VERBINDUNGEN });
	instanz = drizzle(client, { schema });
	return instanz;
}

/** Schließt den Verbindungspool beim Herunterfahren. */
export async function db_schliessen(): Promise<void> {
	const aktiv = client;
	client = undefined;
	instanz = undefined;
	await aktiv?.end({ timeout: 2 });
}

export const db = new Proxy({} as PostgresJsDatabase<typeof schema>, {
	get: (_, eigenschaft) => Reflect.get(verbinden(), eigenschaft)
});

export { schema };
