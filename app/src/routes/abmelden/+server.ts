import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { SITZUNGS_COOKIE, sitzung_beenden } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';

/**
 * Abmelden. Nur die Sitzung zu beenden, genügt nicht: Das Gerät bekäme
 * weiter die Mitteilungen der abgemeldeten Person. Die Seite schickt
 * deshalb den Push-Endpunkt dieses Geräts mit (und meldet ihn im Browser
 * ab, lib/push.ts), hier geht die Zeile weg – nur die eigene, wie bei
 * /push/abmelden. Das Refresh-Token wird beim Anbieter widerrufen, wenn er
 * das anbietet. Danach eine Seite „Abgemeldet“ mit einem Knopf statt
 * gleich wieder `/anmelden`: Das meldete sofort wieder an, solange der
 * Anbieter die Person kennt.
 */
export const POST: RequestHandler = async ({ cookies, request, locals }) => {
	const form = await request.formData().catch(() => null);
	const endpunkt = form?.get('endpunkt');
	if (locals.benutzer && typeof endpunkt === 'string' && endpunkt) {
		await db
			.delete(pushAnmeldung)
			.where(and(eq(pushAnmeldung.endpunkt, endpunkt), eq(pushAnmeldung.benutzerId, locals.benutzer.id)));
	}

	const id = cookies.get(SITZUNGS_COOKIE);
	if (id) await sitzung_beenden(id);
	cookies.delete(SITZUNGS_COOKIE, { path: '/' });
	redirect(303, '/abgemeldet');
};
