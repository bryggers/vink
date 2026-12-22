import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { sitzung_anlegen, sitzungs_cookie_setzen } from '#lib/server/auth';
import { EINLADUNG_TEXTE, einladung_lesen } from '#lib/server/einladung';
import { konto_mit_einladung, KontoFehler } from '#lib/server/konten';

/**
 * Einladungslink aus Einstellungen › Personen. Mit lokalen Konten legt
 * die Person hier ihr Konto an; mit OIDC führt der Knopf zum Anbieter,
 * und der Rückruf ordnet die Identität dieser Einladung zu – auch wenn
 * OIDC_ANMELDUNG=eingeladen sonst niemanden Neues hereinlässt.
 */
export const load: PageServerLoad = async ({ params, locals }) => {
	const { stand } = await einladung_lesen(params.token);
	const k = anmeldung_konfig();
	return {
		meldung: stand === 'gueltig' ? null : EINLADUNG_TEXTE[stand],
		angemeldet: locals.benutzer?.anzeigename ?? null,
		lokal: k.lokal,
		oidc: k.oidc ? { name: k.oidc.name, weg: `/anmelden/oidc?einladung=${encodeURIComponent(params.token)}` } : null
	};
};

export const actions: Actions = {
	default: async ({ request, params, cookies, url, locals }) => {
		if (locals.benutzer) redirect(303, '/');
		const d = await request.formData();
		const eingabe = {
			anzeigename: String(d.get('anzeigename') ?? ''),
			benutzername: String(d.get('benutzername') ?? ''),
			passwort: String(d.get('passwort') ?? '')
		};
		let person;
		try {
			person = await konto_mit_einladung(params.token, eingabe);
		} catch (f) {
			if (f instanceof KontoFehler) {
				return fail(400, {
					anzeigename: eingabe.anzeigename,
					benutzername: eingabe.benutzername,
					fehler: f.message,
					feld: f.feld ?? null
				});
			}
			throw f;
		}
		const { id } = await sitzung_anlegen(person.id);
		sitzungs_cookie_setzen(cookies, url, id);
		console.log(`[einladung] ${person.benutzername} hat ein Konto angelegt.`);
		redirect(303, '/');
	}
};
