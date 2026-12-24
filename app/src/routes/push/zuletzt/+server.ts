import { error, json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';
import { zuletzt_gemeldet } from '#lib/server/push';

/** Was dieses Gerät bekam, solange Vink im Hintergrund lag (lib/angetippt.ts). Nur für das eigene, über den Endpunkt. */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	const { endpunkt, seit_ms } = ((await request.json().catch(() => null)) ?? {}) as { endpunkt?: unknown; seit_ms?: unknown };
	if (typeof endpunkt !== 'string' || !endpunkt) error(400, 'Kein Endpunkt angegeben.');
	if (typeof seit_ms !== 'number' || !(seit_ms >= 0)) error(400, 'Seit wann?');
	const [eigenes] = await db
		.select({ id: pushAnmeldung.id })
		.from(pushAnmeldung)
		.where(and(eq(pushAnmeldung.endpunkt, endpunkt), eq(pushAnmeldung.benutzerId, locals.benutzer.id)));
	if (!eigenes) error(404, 'Dieses Gerät ist nicht angemeldet.');
	return json(zuletzt_gemeldet(endpunkt, seit_ms));
};
