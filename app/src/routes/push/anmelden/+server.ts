import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';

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

	await db
		.insert(pushAnmeldung)
		.values({
			benutzerId: locals.benutzer.id,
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
				benutzerId: locals.benutzer.id,
				p256dh,
				auth,
				geraetename,
				zuletztBenutztAm: new Date()
			}
		});

	return json({ erfolg: true });
};
