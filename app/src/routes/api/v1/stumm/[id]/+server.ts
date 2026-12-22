import type { RequestHandler } from './$types';
import { ist_uuid } from '#lib/uuid';
import { antworten } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { aufheben, stummschaltungen } from '#lib/server/stummschaltungen';
import { nachziehen } from '#lib/server/wartung';

export const DELETE: RequestHandler = antworten(async ({ params }) => {
	if (!ist_uuid(params.id)) throw new EingabeFehler('Das ist keine gültige Kennung.');
	try {
		if (!(await stummschaltungen()).some((s) => s.id === params.id && s.status.state !== 'expired')) {
			throw new EingabeFehler('Diese Stummschaltung gibt es nicht (mehr).', 404);
		}
		await aufheben(params.id);
	} catch (f) {
		if (f instanceof EingabeFehler) throw f;
		console.error('[stumm] Alertmanager:', (f as Error).message);
		throw new EingabeFehler('Alertmanager ist gerade nicht erreichbar.', 503);
	}
	await nachziehen();
	return { id: params.id, aufgehoben: true };
});
