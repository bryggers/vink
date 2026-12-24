import { error, json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';

/**
 * Trägt ein Gerät wieder aus. Gelöscht wird über den Endpunkt und nur die
 * eigene Zeile – sonst könnte man anderen die Mitteilungen abstellen.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');

	const { endpunkt } = ((await request.json().catch(() => null)) ?? {}) as { endpunkt?: unknown };
	if (typeof endpunkt !== 'string' || !endpunkt) error(400, 'Kein Endpunkt angegeben.');

	await db
		.delete(pushAnmeldung)
		.where(
			and(
				eq(pushAnmeldung.endpunkt, endpunkt),
				eq(pushAnmeldung.benutzerId, locals.benutzer.id)
			)
		);

	return json({ erfolg: true });
};
