import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';

/** Wer (wieder) angemeldet ist, hat hier nichts verloren. */
export const load: PageServerLoad = ({ locals }) => {
	if (locals.benutzer) redirect(303, '/aktiv');
	const k = anmeldung_konfig();
	return { anbieter: k.lokal ? null : (k.oidc?.name ?? null) };
};
