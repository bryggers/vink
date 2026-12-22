import type { RequestHandler } from './$types';
import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db';

/** Für Überwachung und Healthcheck: „ok“, solange die Datenbank antwortet. */
export const GET: RequestHandler = async () => {
	try {
		await db.execute(sql`select 1`);
		return new Response('ok\n', { headers: { 'content-type': 'text/plain' } });
	} catch {
		return new Response('datenbank nicht erreichbar\n', {
			status: 503,
			headers: { 'content-type': 'text/plain' }
		});
	}
};
