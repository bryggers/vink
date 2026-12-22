/**
 * Was jede Person an sich selbst ändert (Einstellungen › Profil):
 * ein eigenes Bild und, bei einem lokalen Konto, das Passwort.
 */
import { and, eq, ne } from 'drizzle-orm';
import { db } from './db';
import { benutzer, benutzerBild, sitzung, type Benutzer } from './db/schema';
import { bild_holen } from './abgleich';
import { passwort_hashen, passwort_mangel, passwort_pruefen } from './passwort';

/** Der Browser verkleinert auf 512 px; mehr als das braucht kein Profilbild. */
export const BILD_HOECHSTENS = 2 * 1024 * 1024;

/** Ein eigenes Bild ersetzt das vom Anbieter; der Abgleich lässt es stehen. */
export async function eigenes_bild_setzen(benutzer_id: string, mime: string, daten: Uint8Array) {
	const jetzt = new Date();
	await db
		.insert(benutzerBild)
		.values({ benutzerId: benutzer_id, mime, daten, etag: null, geholtAm: jetzt, eigen: true })
		.onConflictDoUpdate({
			target: benutzerBild.benutzerId,
			set: { mime, daten, etag: null, geholtAm: jetzt, eigen: true }
		});
	return jetzt;
}

/**
 * Eigenes Bild weg. Liefert der Anbieter eins, holt Vink es gleich
 * wieder; sonst steht die Initiale da.
 */
export async function eigenes_bild_entfernen(b: Benutzer) {
	await db.delete(benutzerBild).where(and(eq(benutzerBild.benutzerId, b.id), eq(benutzerBild.eigen, true)));
	if (b.oidcSub && b.bildUrl) await bild_holen(b.id, b.bildUrl);
}

export class PasswortFehler extends Error {
	constructor(
		message: string,
		readonly feld: 'alt' | 'neu'
	) {
		super(message);
	}
}

/**
 * Passwort ändern: nur mit dem alten. Alle anderen Sitzungen dieser
 * Person enden, die eigene bleibt – wer das Passwort ändert, weil es
 * jemand kennt, wirft ihn damit hinaus.
 */
export async function passwort_aendern(b: Benutzer, alt: string, neu: string, eigene_sitzung: string | undefined) {
	const [frisch] = await db.select({ hash: benutzer.passwortHash }).from(benutzer).where(eq(benutzer.id, b.id));
	if (!frisch?.hash) throw new PasswortFehler('Dieses Konto meldet sich nicht mit Passwort an.', 'alt');
	if (!(await passwort_pruefen(alt, frisch.hash))) throw new PasswortFehler('Das bisherige Passwort stimmt nicht.', 'alt');
	const mangel = passwort_mangel(neu);
	if (mangel) throw new PasswortFehler(mangel, 'neu');
	await db.update(benutzer).set({ passwortHash: await passwort_hashen(neu) }).where(eq(benutzer.id, b.id));
	const weg = await db
		.delete(sitzung)
		.where(and(eq(sitzung.benutzerId, b.id), ne(sitzung.id, eigene_sitzung ?? '')))
		.returning({ id: sitzung.id });
	return weg.length;
}
