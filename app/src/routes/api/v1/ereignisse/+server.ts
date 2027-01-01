import type { RequestHandler } from './$types';
import { darf } from '#lib/server/api_schluessel';
import { ereignisstrom } from '#lib/server/live';
import { strom_zugang } from '#lib/server/strom';

/** Ereignisse für Home Assistant und andere Programme (docs/api.md, „Ereignisse“). */
export const GET: RequestHandler = ({ request, url, locals }) =>
	ereignisstrom(request.signal, strom_zugang(locals), (e) => {
		if (e.art === 'aenderung') return { name: 'alarme', daten: {} };
		const { alarm_ids, art, schwere, feuernd, behoben } = e.daten;
		if (!darf(locals.schluessel, 'details')) return { name: 'mitteilung', daten: { art, schwere, feuernd, behoben, alarm_ids } };
		return { name: 'mitteilung', daten: { ...e.daten, link: `${url.origin}${alarm_ids.length === 1 ? `/alarm/${alarm_ids[0]}` : '/aktiv'}` } };
	});
