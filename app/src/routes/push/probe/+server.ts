import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { an_benutzer, push_bereit } from '#lib/server/push';

/**
 * Probemitteilung an die eigenen Geräte. Wer auf „Probe“ tippt, will
 * wissen, ob sie angekommen ist – deshalb wird hier gewartet.
 */
export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	if (!push_bereit()) error(503, 'Mitteilungen sind auf dem Server nicht eingerichtet.');

	const zugestellt = await an_benutzer(locals.benutzer.id, {
		titel: 'Probe',
		text: 'Alarme kommen auf diesem Weg an.',
		pfad: '/einstellungen',
		marke: 'probe',
		schwere: 'info'
	});

	return json({ zugestellt });
};
