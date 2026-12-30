import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { naechster_versuch } from '#lib/server/anbieter';
import {
	anmeldung_abschliessen,
	sitzung_anlegen,
	sitzungs_cookie_setzen,
	weiter_lesen
} from '#lib/server/auth';
import { abgleichen } from '#lib/server/abgleich';
import { fehler_ins_log, grund_von, type FehlerGrund } from '#lib/server/anmeldefehler';
import { oidc_zulassen } from '#lib/server/konten';

const zur_fehlerseite = (grund: FehlerGrund): never => redirect(303, `/anmelden/fehler?grund=${grund}`);

export const GET: RequestHandler = async ({ url, cookies }) => {
	// Abbrüche und Ablehnungen meldet der Anbieter über Parameter, nicht über den Status.
	const oidc_fehler = url.searchParams.get('error');
	if (oidc_fehler) {
		const beschreibung = url.searchParams.get('error_description') ?? '';
		// Kommt aus der Adresse, also von irgendwem: als eine Zeile und nicht endlos.
		console.error('[anmeldung] Der Anbieter hat abgelehnt:', JSON.stringify(`${oidc_fehler} ${beschreibung}`.trim().slice(0, 300)));
		const versuch = naechster_versuch(url.searchParams, cookies.get('vink_state'));
		if (versuch) {
			console.log(
				versuch === 1
					? '[anmeldung] Noch einmal ohne offline_access. Bis der Client es beim Anbieter darf, gleicht Vink Name und Bild nur bei der Anmeldung ab.'
					: '[anmeldung] Noch einmal ohne groups. Nennt der Anbieter die Gruppen nicht auch so, kommt niemand Neues herein, bis der Client es dort darf.'
			);
			const einladung = cookies.get('vink_einladung');
			redirect(303, `/anmelden/oidc?${new URLSearchParams({ versuch: String(versuch), weiter: weiter_lesen(cookies.get('vink_weiter')), ...(einladung ? { einladung } : {}) })}`);
		}
		zur_fehlerseite(grund_von({ error: oidc_fehler, error_description: beschreibung }));
	}

	const code_verifier = cookies.get('vink_pkce');
	const state = cookies.get('vink_state');
	const weiter = weiter_lesen(cookies.get('vink_weiter'));
	const einladung = cookies.get('vink_einladung') ?? null;

	if (!code_verifier || !state) {
		// Häufigster Fall: Der Anmeldeversuch ist älter als 10 Minuten,
		// oder jemand hat den Rückruf direkt aufgerufen.
		console.error('[anmeldung] PKCE- oder State-Cookie fehlt.');
		zur_fehlerseite('abgelaufen');
	}

	let ansprueche;
	try {
		ansprueche = await anmeldung_abschliessen(url, code_verifier!, state!);
	} catch (ursache) {
		await fehler_ins_log('Token-Tausch gescheitert', ursache);
		zur_fehlerseite(grund_von(ursache));
	}

	let person;
	try {
		person = await oidc_zulassen(ansprueche!, einladung);
	} catch (ursache) {
		await fehler_ins_log('Nicht zugelassen', ursache);
		zur_fehlerseite(grund_von(ursache));
	}

	const { id } = await sitzung_anlegen(person!.id, ansprueche!.refresh_token);
	// Das Bild gleich holen, damit die Plakette beim ersten Blick stimmt.
	// Scheitert das, bleibt die Initiale, und morgen geht es noch einmal.
	await abgleichen(person!, { nur_bild: true });

	for (const name of ['vink_pkce', 'vink_state', 'vink_weiter', 'vink_einladung']) {
		cookies.delete(name, { path: '/' });
	}
	sitzungs_cookie_setzen(cookies, url, id);

	console.log(`[anmeldung] ${person!.benutzername} angemeldet.`);
	redirect(303, weiter);
};
