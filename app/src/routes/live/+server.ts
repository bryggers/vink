import type { RequestHandler } from './$types';
import { ereignisstrom, stand } from '#lib/server/live';
import { strom_zugang } from '#lib/server/strom';

/** Ereigniskanal für offene Seiten (lib/leitung.ts): bei welcher Nummer Vink steht, gleich am Anfang und mit jeder Änderung. */
export const GET: RequestHandler = ({ request, locals }) =>
	ereignisstrom(
		request.signal,
		strom_zugang(locals),
		(e) => (e.art === 'aenderung' ? { name: 'aenderung', daten: stand() } : null),
		() => ({ name: 'stand', daten: stand() })
	);
