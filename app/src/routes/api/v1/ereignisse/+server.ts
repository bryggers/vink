import type { RequestHandler } from './$types';
import { ereignisstrom } from '#lib/server/live';

/** Ereignisse für Home Assistant und andere Programme (docs/api.md, „Ereignisse“). */
export const GET: RequestHandler = ({ request, url }) =>
	ereignisstrom(request.signal, (e) => {
		if (e.art === 'aenderung') return { name: 'alarme', daten: {} };
		const { alarm_ids } = e.daten;
		return { name: 'mitteilung', daten: { ...e.daten, link: `${url.origin}${alarm_ids.length === 1 ? `/alarm/${alarm_ids[0]}` : '/aktiv'}` } };
	});
