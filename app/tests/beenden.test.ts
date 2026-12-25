/**
 * Beendet sich Vink, schließt es zuletzt die Datenbank (hooks.server.ts). Ein Versuch, der
 * da noch unterwegs ist, darf sie nicht wieder öffnen: Der Prozess endete sonst nie. Hier
 * läuft das echte Modul, nicht der Ersatz aus setup.ts.
 */
import { expect, it, vi } from 'vitest';

it('bleibt die Datenbank danach zu', async () => {
	const { db, db_schliessen } = await vi.importActual<typeof import('#lib/server/db')>('../src/lib/server/db/index.ts');
	expect(typeof db.select).toBe('function');
	await db_schliessen();
	expect(() => db.select()).toThrow('geschlossen');
});
