import type { RequestHandler } from './$types';
import { ereignisstrom } from '#lib/server/live';

/** Ereigniskanal für offene Seiten: Sie laden neu, sobald ein Alarm kommt oder geht. */
export const GET: RequestHandler = ({ request }) => ereignisstrom(request.signal, (e) => (e.art === 'aenderung' ? { name: 'aenderung', daten: {} } : null));
