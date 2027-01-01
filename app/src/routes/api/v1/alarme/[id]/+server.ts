import type { RequestHandler } from './$types';
import { einzeln } from '#lib/server/alarme';
import { verlangen } from '#lib/server/api_schluessel';
import { alarm_json, antworten, ganze_zahl } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';

export const GET: RequestHandler = antworten(async (e) => {
	const a = await einzeln(ganze_zahl(e.params.id, 'id', 1, 2 ** 31 - 1));
	if (!a) throw new EingabeFehler('Diesen Alarm gibt es nicht (mehr).', 404);
	if (a.zustand !== 'feuert') verlangen(e.locals.schluessel, 'verlauf');
	return { alarm: alarm_json(a, e) };
});
