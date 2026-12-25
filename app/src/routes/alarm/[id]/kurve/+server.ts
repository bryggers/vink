/**
 * Die Verlaufskurve zu einem Alarm als JSON, für den Wechsel des
 * Zeitbereichs auf der Detailseite. `null`, wenn es keine gibt.
 */
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { einzeln } from '#lib/server/alarme';
import { kurve } from '#lib/server/kurve';
import { zeitbereich } from '#lib/kurve';

export const GET: RequestHandler = async ({ params, url }) => {
	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) error(404, 'Diesen Alarm gibt es nicht mehr.');
	const a = await einzeln(id);
	if (!a) error(404, 'Diesen Alarm gibt es nicht mehr.');
	return json(await kurve(a, zeitbereich(url.searchParams.get('bereich'))), {
		headers: { 'cache-control': 'private, max-age=30' }
	});
};
