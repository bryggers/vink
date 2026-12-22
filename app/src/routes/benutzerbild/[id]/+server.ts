import type { RequestHandler } from './$types';
import { error, json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzerBild } from '#lib/server/db/schema';
import { bild_adresse } from '#lib/server/benutzerbild';
import { bild_koepfe, bildtyp, bildtyp_aus_bytes } from '#lib/server/bildtyp';
import { BILD_HOECHSTENS, eigenes_bild_entfernen, eigenes_bild_setzen } from '#lib/server/profil';
import { ist_uuid } from '#lib/uuid';

/**
 * Das Benutzerbild aus Vinks eigener Datenbank: vom Anbieter abgeglichen
 * (lib/server/abgleich.ts) oder selbst hochgeladen (lib/server/profil.ts).
 * Nur mit Sitzung erreichbar (hooks.server.ts). Die Adresse trägt den
 * Zeitpunkt (?v=…), deshalb darf der Browser lange cachen.
 */
export const GET: RequestHandler = async ({ params }) => {
	if (!ist_uuid(params.id)) error(404, 'Kein Bild.');
	const [b] = await db
		.select({ mime: benutzerBild.mime, daten: benutzerBild.daten })
		.from(benutzerBild)
		.where(eq(benutzerBild.benutzerId, params.id));
	if (!b) error(404, 'Kein Bild.');
	return new Response(Buffer.from(b.daten), {
		headers: { ...bild_koepfe(b.mime, b.daten.byteLength), 'cache-control': 'private, max-age=31536000, immutable' }
	});
};

/** Eigenes Bild hochladen, nur das eigene. Die Bytes kommen schon verkleinert (lib/bild.ts). */
export const POST: RequestHandler = async ({ params, request, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	if (locals.benutzer.id !== params.id) error(403, 'Nur das eigene Bild.');
	if (!bildtyp(request.headers.get('content-type'))) error(415, 'Das ist kein Bild.');
	const daten = new Uint8Array(await request.arrayBuffer());
	if (daten.byteLength === 0) error(400, 'Das Bild ist leer.');
	if (daten.byteLength > BILD_HOECHSTENS) error(413, 'Das Bild ist zu groß.');
	const typ = bildtyp_aus_bytes(daten);
	if (!typ) error(415, 'Das ist kein Bild.');
	const geholt = await eigenes_bild_setzen(params.id, typ, daten);
	return json({ bildUrl: bild_adresse(params.id, geholt) });
};

/** Eigenes Bild entfernen; ein Bild vom Anbieter kommt dann wieder. */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	if (locals.benutzer.id !== params.id) error(403, 'Nur das eigene Bild.');
	await eigenes_bild_entfernen(locals.benutzer);
	const [b] = await db
		.select({ geholtAm: benutzerBild.geholtAm })
		.from(benutzerBild)
		.where(eq(benutzerBild.benutzerId, params.id));
	return json({ bildUrl: bild_adresse(params.id, b?.geholtAm) });
};
