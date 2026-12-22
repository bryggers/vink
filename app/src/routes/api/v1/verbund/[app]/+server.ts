import type { RequestHandler } from './$types';
import { antworten } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { ist_app, verbund_trennen } from '#lib/server/verbund';

/**
 * Trennt die Verbindung. Mit einem Schlüssel kommt das von der anderen App,
 * dann weiß sie es schon. Der Schlüssel, den Vink für Pleje ausstellt, darf
 * nur melden – und sich selbst abmelden, aber niemanden sonst.
 */
export const DELETE: RequestHandler = antworten(async ({ params, locals }) => {
	if (!ist_app(params.app)) throw new EingabeFehler('Diese App gibt es im Verbund nicht.', 404);
	const s = locals.schluessel;
	if (s && s.bereich !== 'haushalt' && s.fuer !== params.app) throw new EingabeFehler('Dieser Schlüssel darf nur seine eigene Verbindung trennen.', 403);
	await verbund_trennen(params.app, { von_dort: Boolean(s) });
	return { app: params.app, getrennt: true };
});
