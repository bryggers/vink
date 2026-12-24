import { error, json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';

/**
 * Was dieses Gerät gemeldet bekommt: alle Alarme oder nur kritische,
 * mit oder ohne Entwarnung, Nachtruhe. Nur die eigene Zeile, über den Endpunkt.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	const e = ((await request.json().catch(() => null)) ?? {}) as {
		endpunkt?: unknown;
		umfang?: string;
		entwarnungen?: boolean;
		/** Nachtruhe: beide Stunden 0–23, oder beide null für aus. */
		ruhe?: { von: number; bis: number } | null;
	};
	if (typeof e.endpunkt !== 'string' || !e.endpunkt) error(400, 'Kein Endpunkt angegeben.');
	const setzen: { umfang?: string; entwarnungen?: boolean; ruheVon?: number | null; ruheBis?: number | null; ruheVerpasst?: number } = {};
	const stunde = (x: unknown) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 23;
	if (e.ruhe === null) Object.assign(setzen, { ruheVon: null, ruheBis: null, ruheVerpasst: 0 });
	else if (e.ruhe && stunde(e.ruhe.von) && stunde(e.ruhe.bis)) Object.assign(setzen, { ruheVon: e.ruhe.von, ruheBis: e.ruhe.bis });
	if (e.umfang === 'alle' || e.umfang === 'kritisch') setzen.umfang = e.umfang;
	if (typeof e.entwarnungen === 'boolean') setzen.entwarnungen = e.entwarnungen;
	if (Object.keys(setzen).length === 0) error(400, 'Nichts zu ändern.');

	const r = await db
		.update(pushAnmeldung)
		.set(setzen)
		.where(and(eq(pushAnmeldung.endpunkt, e.endpunkt), eq(pushAnmeldung.benutzerId, locals.benutzer.id)))
		.returning({ id: pushAnmeldung.id });
	if (r.length === 0) error(404, 'Dieses Gerät ist nicht angemeldet.');
	return json({ erfolg: true });
};
