import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { alarme_stueck, ist_stelle, mitteilungen_stueck } from '#lib/server/verlauf_stueck';

/** Wie es unten im Verlauf weitergeht. Mit `bis` alles bis zu dieser Stelle, leer: bis zum Ende. */
export const GET: RequestHandler = async ({ url }) => {
	const [vor, bis] = ['vor', 'bis'].map((n) => url.searchParams.get(n));
	if (!ist_stelle(vor) || (bis && !ist_stelle(bis))) error(400, 'So geht der Verlauf nicht weiter.');
	const wo = { vor, bis: bis === null ? undefined : bis || null };
	return json(await (url.searchParams.get('ansicht') === 'mitteilungen' ? mitteilungen_stueck(wo) : alarme_stueck(wo)));
};
