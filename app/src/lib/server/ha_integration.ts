import { eq } from 'drizzle-orm';
import { schluessel_anlegen } from './api_schluessel';
import { db } from './db';
import { benutzer } from './db/schema';
import { EingabeFehler } from './fehler';
import { kopplung } from './ha_kopplung';

export const integration = kopplung('vink', async (von, freigaben) => {
	try {
		return await db.transaction(async (tx) => {
			// Wer inzwischen ausgeschieden ist, kann auch keinen Zugang mehr erteilen.
			const [b] = await tx.select().from(benutzer).where(eq(benutzer.id, von)).for('update');
			if (!b || b.entferntAm) return null;
			const s = await schluessel_anlegen({ name: 'Home Assistant', bereich: 'haushalt', von, freigaben }, tx);
			return s.klartext;
		});
	} catch (e) {
		if (e instanceof EingabeFehler) return null;
		throw e;
	}
});
