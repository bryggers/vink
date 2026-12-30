import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { sitzung_anlegen, sitzungs_cookie_setzen } from '#lib/server/auth';
import { LINK_TEXTE, passwort_link_lesen, passwort_neu_setzen, PersonFehler } from '#lib/server/personen';

/**
 * Link zum neuen Passwort, erzeugt von einer anderen Person unter
 * Einstellungen › Personen. Ohne Anmeldung erreichbar (hooks.server.ts):
 * Wer ihn öffnet, kommt ja gerade nicht hinein. Nach dem Setzen enden
 * alle Sitzungen der Person, und sie ist auf diesem Gerät angemeldet.
 */
export const load: PageServerLoad = async ({ params, locals }) => {
	const l = await passwort_link_lesen(params.token);
	return {
		meldung: l.stand === 'gueltig' ? null : LINK_TEXTE[l.stand],
		person: l.person ?? null,
		von: l.von ?? null,
		bis: l.bis?.toISOString() ?? null,
		angemeldet: locals.benutzer?.anzeigename ?? null
	};
};

export const actions: Actions = {
	default: async ({ request, params, cookies, url }) => {
		const d = await request.formData();
		const feld = (name: string) => String(d.get(name) ?? '');
		let person;
		try {
			person = await passwort_neu_setzen(params.token, feld('passwort'), feld('endpunkt'));
		} catch (f) {
			if (f instanceof PersonFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
		const { id } = await sitzung_anlegen(person.id);
		sitzungs_cookie_setzen(cookies, url, id);
		redirect(303, '/');
	}
};
