import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { absender_kennung } from '#lib/server/api_schluessel';
import { webhook_annehmen } from '#lib/server/eingang';
import { eingang_lesen } from '#lib/server/text';

/**
 * Webhook für Alertmanager (`webhook_configs`) und Grafana (Contact Point
 * „Webhook“). Den Schlüssel prüft hooks.server.ts.
 *
 * Antwortet erst, wenn eingetragen und gemeldet ist. Scheitert etwas,
 * kommt 500, war niemand zu erreichen 503, und Alertmanager versucht es noch
 * einmal. Außer Vink versucht es selbst (eingang.ts, `selbst`).
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const roh = await request.text();
	let koerper: unknown;
	try {
		koerper = JSON.parse(roh);
	} catch {
		return json({ fehler: 'Kein JSON.' }, { status: 400 });
	}
	const eingang = eingang_lesen(koerper);
	if (!eingang) return json({ fehler: 'Kein Webhook im Format von Alertmanager.' }, { status: 400 });
	// Fassung 4 heißt, es spricht Alertmanager, und dessen Alarme darf er auch beenden. Er hat einen Schlüssel von Hand, nie einen aus einer Verbindung.
	if (eingang.version === '4' && locals.schluessel!.fuer) return json({ fehler: 'Dieser Schlüssel gehört zu einer Verbindung. Alertmanager braucht einen eigenen.' }, { status: 403 });
	try {
		const { gescheitert, selbst, ...r } = await webhook_annehmen(eingang, roh, absender_kennung(locals.schluessel!.id), request.signal);
		return gescheitert && !selbst ? json({ fehler: 'Eingetragen, aber gerade ist niemand zu erreichen.', ...r }, { status: 503 }) : json(r);
	} catch (fehler) {
		console.error('[eingang] gescheitert:', fehler);
		return json({ fehler: 'Eingang nicht verarbeitet.' }, { status: 500 });
	}
};
