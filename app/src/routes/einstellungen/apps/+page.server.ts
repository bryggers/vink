import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { EingabeFehler } from '#lib/server/fehler';
import { batterien_bereithalten } from '#lib/server/pleje';
import { ha_stand, ist_app, pleje_stand, pleje_verbinden, verbund_trennen } from '#lib/server/verbund';

export const load: PageServerLoad = async ({ depends, url }) => {
	depends('app:verbund');
	const [pleje, home_assistant] = await Promise.all([pleje_stand(), ha_stand()]);
	return { pleje, home_assistant, adresse: url.origin };
};

export const actions: Actions = {
	/** Prüft, sichert und meldet Vink dabei auch bei Pleje an. */
	verbinden: async ({ request, url }) => {
		const form = await request.formData();
		try {
			const r = await pleje_verbinden(
				{
					url: String(form.get('url') ?? ''),
					schluessel: String(form.get('schluessel') ?? '').trim() || null,
					melden: form.get('melden') === '1'
				},
				url.origin
			);
			// Beim nächsten Alarm soll Zelltyp und Vorrat schon bereitliegen.
			void batterien_bereithalten().catch(() => undefined);
			return r;
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	trennen: async ({ request }) => {
		const app = (await request.formData()).get('app');
		if (!ist_app(app)) return fail(400, { fehler: 'Diese App kennt Vink nicht.' });
		await verbund_trennen(app);
		return { getrennt: true };
	}
};
