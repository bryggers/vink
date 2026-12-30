/**
 * Was jede Person an sich selbst ändert (Einstellungen › Profil):
 * ein eigenes Bild und, bei einem lokalen Konto, das Passwort.
 */
import { and, eq, ne } from 'drizzle-orm';
import { db } from './db';
import { benutzer, benutzerBild, passwortLink, pushAnmeldung, sitzung, type Benutzer } from './db/schema';
import { bild_holen } from './abgleich';
import { sitzungs_hash } from './auth';
import { sitzungen_verstummen } from './live';
import { eigenes_passwort_pruefen, passwort_hashen, passwort_mangel, wartezeit_text } from './passwort';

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
 * Passwort ändern: nur mit dem alten. Alle anderen Sitzungen dieser Person
 * enden, und ein offener Link zum neuen Passwort gilt nicht mehr. Ihre anderen
 * Geräte bekommen auch keine Mitteilungen mehr: Die hängen nicht an der
 * Sitzung, und wer das Passwort ändert, weil es jemand kennt, wirft ihn damit
 * ganz hinaus. `endpunkt` ist dieses Gerät, es bleibt dabei.
 */
export async function passwort_aendern(b: Benutzer, alt: string, neu: string, eigene_sitzung: string | undefined, endpunkt = '') {
	const [frisch] = await db.select({ hash: benutzer.passwortHash }).from(benutzer).where(eq(benutzer.id, b.id));
	if (!frisch?.hash) throw new PasswortFehler('Dieses Konto meldet sich nicht mit Passwort an.', 'alt');
	const r = await eigenes_passwort_pruefen(b.benutzername, alt, frisch.hash);
	if (!r.ok) {
		throw new PasswortFehler(
			r.warten_ms > 0 ? `Zu viele Fehlversuche. Bitte in ${wartezeit_text(r.warten_ms)} erneut versuchen.` : 'Das bisherige Passwort stimmt nicht.',
			'alt'
		);
	}
	const mangel = passwort_mangel(neu);
	if (mangel) throw new PasswortFehler(mangel, 'neu');
	const passwortHash = await passwort_hashen(neu);
	const weg = await db.transaction(async (tx) => {
		await tx.update(benutzer).set({ passwortHash }).where(eq(benutzer.id, b.id));
		await tx.delete(passwortLink).where(eq(passwortLink.benutzerId, b.id));
		await tx.delete(pushAnmeldung).where(and(eq(pushAnmeldung.benutzerId, b.id), ne(pushAnmeldung.endpunkt, endpunkt)));
		return tx
			.delete(sitzung)
			.where(and(eq(sitzung.benutzerId, b.id), eigene_sitzung ? ne(sitzung.id, sitzungs_hash(eigene_sitzung)) : undefined))
			.returning({ id: sitzung.id });
	});
	sitzungen_verstummen(weg);
	return weg.length;
}
