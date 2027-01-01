import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { EINGANG_SCHLUESSEL } from '$app/env/private';
import { freigaben_lesen } from '#lib/freigaben';
import { ersatz_ohne_zuordnung, freigaben_sichern, ist_bereich, schluessel_anlegen, schluessel_liste, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { EingabeFehler } from '#lib/server/fehler';

/** Schlüssel für Absender und Programme (lib/server/api_schluessel.ts). Sie gehören der Instanz, nicht einer Person. */
export const load: PageServerLoad = async ({ url }) => ({
	schluessel: (await schluessel_liste()).map((s) => ({
		...s,
		angelegtAm: s.angelegtAm.toISOString(),
		zuletztBenutztAm: s.zuletztBenutztAm?.toISOString() ?? null
	})),
	alter_ersatzweg: await ersatz_ohne_zuordnung(),
	fester: Boolean(EINGANG_SCHLUESSEL),
	adresse: url.origin
});

export const actions: Actions = {
	/** Der Klartext kommt genau einmal zurück und steht danach nirgends mehr. */
	anlegen: async ({ request, locals }) => {
		const d = await request.formData();
		const bereich = d.get('bereich');
		if (!ist_bereich(bereich)) return fail(400, { fehler: 'Bitte wählen, was der Schlüssel darf.' });
		const name = String(d.get('name') ?? '');
		try {
			const freigaben = bereich === 'haushalt' && d.get('wofuer') === 'home_assistant' ? freigaben_lesen(d) : undefined;
			const { klartext } = await schluessel_anlegen({ name, bereich, freigaben, von: locals.benutzer?.id });
			return { klartext };
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	freigaben: async ({ request }) => {
		const d = await request.formData();
		try {
			await freigaben_sichern(String(d.get('id')), String(d.get('vorher')), freigaben_lesen(d), d.get('zuordnen') === 'ja');
			return { gesichert: true };
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	widerrufen: async ({ request }) => {
		const id = String((await request.formData()).get('id') ?? '');
		// Sonst hielte sich die Verbindung für heil, und nichts käme mehr an.
		if ((await schluessel_liste()).some((s) => s.id === id && s.fuer)) return fail(409, { fehler: 'Dieser Schlüssel gehört zu einer Verbindung. Bitte unter Apps trennen.' });
		if (!(await schluessel_widerrufen(id))) return fail(404, { fehler: 'Diesen Schlüssel gibt es nicht mehr.' });
		return { widerrufen: true };
	}
};
