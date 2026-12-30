import { error, json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung } from '#lib/server/db/schema';

type Eingang = {
	anmeldung?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
	geraetename?: unknown;
};
const wort = (x: unknown) => (typeof x === 'string' ? x : '');

/** Dorthin schickt Vink später von selbst Anfragen: nur zu einem Dienst im Netz mit richtigem Namen, nie zu Nachbarn im Haus. */
function ist_push_dienst(adresse: string): boolean {
	if (!URL.canParse(adresse)) return false;
	const { protocol, hostname, username, port } = new URL(adresse);
	return protocol === 'https:' && !username && !port && /\.[a-z]{2,}$/.test(hostname) && !/\.(?:local|localhost|internal|lan|home|arpa|ts\.net|fritz\.box)$/.test(hostname);
}

/**
 * Trägt ein Gerät für Mitteilungen ein.
 *
 * Ein Eintrag je Gerät, nicht je Person. Der Endpunkt ist eindeutig;
 * meldet sich dasselbe Gerät erneut an (neue Schlüssel nach einem
 * Browser-Update), wird die Zeile aufgefrischt statt verdoppelt.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');

	const eingang = ((await request.json().catch(() => null)) ?? {}) as Eingang;
	const endpunkt = wort(eingang.anmeldung?.endpoint);
	const p256dh = wort(eingang.anmeldung?.keys?.p256dh);
	const auth = wort(eingang.anmeldung?.keys?.auth);
	const geraetename = wort(eingang.geraetename).slice(0, 60) || null;

	if (!endpunkt || !p256dh || !auth) error(400, 'Unvollständige Anmeldung.');
	if (!ist_push_dienst(endpunkt)) error(400, 'Das ist kein Push-Dienst.');

	const ich = locals.benutzer.id;
	const dabei = await db.transaction(async (tx) => {
		// Eine Anfrage kann schon an der Anmeldung vorbei sein, wenn jemand entfernt wird. Sein Gerät bekäme sonst weiter alles.
		const [b] = await tx.select({ entferntAm: benutzer.entferntAm }).from(benutzer).where(eq(benutzer.id, ich)).for('share');
		if (!b || b.entferntAm) return false;
		await tx
			.insert(pushAnmeldung)
			.values({
				benutzerId: ich,
				endpunkt,
				p256dh,
				auth,
				geraetename,
				zuletztBenutztAm: new Date()
			})
			.onConflictDoUpdate({
				target: pushAnmeldung.endpunkt,
				set: {
					// Auch die Person wird gesetzt: Auf einem geteilten Gerät gehört
					// die Anmeldung der, die zuletzt angemeldet war.
					benutzerId: ich,
					p256dh,
					auth,
					geraetename,
					zuletztBenutztAm: new Date()
				}
			});
		return true;
	});
	if (!dabei) error(401, 'Nicht angemeldet.');

	return json({ erfolg: true });
};
