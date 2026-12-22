import type { RequestHandler } from './$types';
import { antworten } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { ist_app, nur_fuer_sich, verbund_trennen } from '#lib/server/verbund';

/**
 * Trennt die Verbindung. Mit dem Schlüssel, den Vink der App ausgestellt
 * hat, kommt das von ihr selbst, dann weiß sie es schon. Mit jedem anderen
 * (Home Assistant, ein Skript) sagt Vink ihr Bescheid.
 */
export const DELETE: RequestHandler = antworten(async ({ params, locals }) => {
	if (!ist_app(params.app)) throw new EingabeFehler('Diese App gibt es im Verbund nicht.', 404);
	const s = locals.schluessel;
	nur_fuer_sich(params.app, s);
	await verbund_trennen(params.app, { von_dort: s?.fuer === params.app });
	return { app: params.app, getrennt: true };
});
