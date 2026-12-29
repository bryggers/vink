/** Was beim Anklopfen (klopfen.ts) an Vink anders ist als an Pleje und Styr. */
import { eq, isNull } from 'drizzle-orm';
import type { Partner } from '#lib/klopfen';
import { NAMEN } from '#lib/nachbar';
import { klopfschluessel_verwerfen, schluessel_anlegen } from './api_schluessel';
import { db } from './db';
import { benutzer, pushAnmeldung } from './db/schema';
import { EingabeFehler } from './fehler';
import type { Einlass, Welche } from './klopfen';
import { melden } from './live';
import { batterien_bereithalten } from './pleje';
import { an_benutzer } from './push';
import { bekannte_adressen, einlassen, pleje_verbindung, verbund_trennen } from './verbund';

export const hier = {
	app: 'vink',
	partner: ['pleje'],
	Fehler: EingabeFehler,
	adressen: bekannte_adressen,
	verbindung: (_app: Partner) => pleje_verbindung(),
	/** Er taugt nur zum Verbinden (api_schluessel.ts). */
	schluessel: (app: Partner, von: string) => schluessel_anlegen({ name: NAMEN[app], bereich: 'klopfen', fuer: app, von }),
	verwerfen: klopfschluessel_verwerfen,
	einlassen: (_app: Partner, z: Einlass, _von: string) => einlassen(z),
	/** Nur diese Verbindung, nicht, was inzwischen vielleicht dasteht. */
	trennen: (app: Partner, welche: Welche) => verbund_trennen(app, null, welche),
	/** Offene Seiten sehen nach. */
	melden,
	/** Zuerst dem, der drüben getippt hat: Er sitzt davor. Heißt hier niemand so, oder hat er keine Mitteilungen an, allen. */
	async bescheid(_app: Partner, was: { titel: string; text: string; marke: string }, wer: string | null) {
		const alle = await db.selectDistinct({ id: benutzer.id, name: benutzer.benutzername }).from(pushAnmeldung).innerJoin(benutzer, eq(pushAnmeldung.benutzerId, benutzer.id)).where(isNull(benutzer.entferntAm));
		const er = alle.filter((b) => b.name.toLowerCase() === wer?.toLowerCase());
		await Promise.all((er.length ? er : alle).map((b) => an_benutzer(b.id, { ...was, pfad: '/aktiv' })));
	},
	/** Beim nächsten Alarm soll Zelltyp und Vorrat schon bereitliegen. */
	danach: (_app: Partner) => void batterien_bereithalten().catch(() => undefined)
} as const;
