import type { RequestHandler } from './$types';
import { ereignisstrom } from '#lib/server/live';
import { strom_zugang } from '#lib/server/strom';

/** Ereigniskanal für offene Seiten: Sie laden neu, sobald ein Alarm kommt oder geht. */
export const GET: RequestHandler = ({ request, locals }) =>
	ereignisstrom(request.signal, strom_zugang(locals), (e) => (e.art === 'aenderung' ? { name: 'aenderung', daten: {} } : null));
