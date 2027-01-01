import type { RequestHandler } from './$types';
import { ist_uuid } from '#lib/uuid';
import { verlangen } from '#lib/server/api_schluessel';
import { antworten } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { aufheben } from '#lib/server/stummschaltungen';
import { ist_wartung, nachziehen } from '#lib/server/wartung';

export const DELETE: RequestHandler = antworten(async ({ params, locals }) => {
	verlangen(locals.schluessel, 'stumm');
	if (!ist_uuid(params.id)) throw new EingabeFehler('Das ist keine gültige Kennung.');
	try {
		const aufgehoben = await aufheben(params.id, undefined, (s) => {
			if (ist_wartung(s)) verlangen(locals.schluessel, 'wartung');
		});
		if (!aufgehoben) throw new EingabeFehler('Diese Stummschaltung gibt es nicht (mehr).', 404);
	} catch (f) {
		if (f instanceof EingabeFehler) throw f;
		console.error('[stumm] Alertmanager:', (f as Error).message);
		throw new EingabeFehler('Alertmanager ist gerade nicht erreichbar.', 503);
	}
	await nachziehen();
	return { id: params.id, aufgehoben: true };
});
