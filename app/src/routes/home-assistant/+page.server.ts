import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { freigaben_lesen } from '#lib/freigaben';
import { serveradresse } from '#lib/server/ha_kopplung';
import { integration } from '#lib/server/ha_integration';

export const load: PageServerLoad = ({ url, locals, setHeaders }) => {
	if (!locals.benutzer) error(401, 'Melde dich zuerst an.');
	setHeaders({ 'cache-control': 'private, no-store' });
	const code = url.searchParams.get('code');
	return { adresse: serveradresse(url), anfrage: code ? integration.ansehen(code) : null, mitCode: code !== null };
};

export const actions: Actions = {
	default: async (e) => {
		const von = e.locals.benutzer;
		if (!von) return fail(401, { fehler: 'Melde dich zuerst an.' });
		const form = await e.request.formData();
		const wahl = form.get('wahl');
		const id = String(form.get('id'));
		const zahl = String(form.get('zahl'));
		if (wahl !== 'ja' && wahl !== 'nein') return fail(400, { fehler: 'Bitte wähle Erlauben oder Ablehnen.' });
		if (!integration.entscheiden(id, zahl, wahl === 'ja' ? von.id : null, freigaben_lesen(form))) {
			return fail(410, { fehler: 'Diese Anfrage gilt nicht mehr. Beginne in Home Assistant noch einmal.' });
		}
		return { erlaubt: wahl === 'ja' };
	}
};
