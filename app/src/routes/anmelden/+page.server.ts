import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { sitzung_anlegen, sitzungs_cookie_setzen, weiter_lesen } from '#lib/server/auth';
import { ist_leer } from '#lib/server/konten';
import { lokal_anmelden, wartezeit_text } from '#lib/server/passwort';

/**
 * Die Anmeldeseite zeigt nur, was eingerichtet ist:
 * - noch niemand angelegt → /einrichten
 * - nur OIDC → gleich weiter zum Anbieter (/anmelden/oidc)
 * - lokale Konten → Benutzername und Passwort, mit OIDC darunter ein Knopf
 */
export const load: PageServerLoad = async ({ url, locals }) => {
	const weiter = weiter_lesen(url.searchParams.get('weiter'));
	if (locals.benutzer) redirect(303, weiter);
	if (await ist_leer()) redirect(303, '/einrichten');

	const k = anmeldung_konfig();
	const oidc_weg = `/anmelden/oidc${weiter === '/' ? '' : `?weiter=${encodeURIComponent(weiter)}`}`;
	if (!k.lokal && k.oidc) redirect(303, oidc_weg);
	return {
		weiter,
		lokal: k.lokal,
		oidc: k.oidc ? { name: k.oidc.name, weg: oidc_weg } : null
	};
};

/** Die Adresse für die Bremse; im Test oder hinter seltsamen Proxys gibt es manchmal keine. */
function adresse_von(getClientAddress: () => string): string {
	try {
		return getClientAddress();
	} catch {
		return 'unbekannt';
	}
}

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		if (!anmeldung_konfig().lokal) return fail(404);
		const d = await request.formData();
		const name = String(d.get('benutzername') ?? '');
		const passwort = String(d.get('passwort') ?? '');
		const weiter = weiter_lesen(String(d.get('weiter') ?? ''));
		if (!name.trim() || !passwort) {
			return fail(400, { name, fehler: 'Bitte Benutzername und Passwort eingeben.' });
		}

		const e = await lokal_anmelden(name, passwort, adresse_von(getClientAddress));
		if (!e.ok) {
			if (e.grund === 'gesperrt') {
				return fail(429, {
					name,
					fehler: `Zu viele Fehlversuche. Bitte in ${wartezeit_text(e.warten_ms)} noch einmal versuchen.`
				});
			}
			return fail(400, { name, fehler: 'Benutzername oder Passwort stimmt nicht.' });
		}

		const { id } = await sitzung_anlegen(e.benutzer.id);
		sitzungs_cookie_setzen(cookies, url, id);
		console.log(`[anmeldung] ${e.benutzer.benutzername} angemeldet (lokal).`);
		redirect(303, weiter);
	}
};
