import { fail, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { EingabeFehler, gescheitert } from '#lib/server/fehler';
import { ablehnen, erlauben, ist_partner, klopfen, zuruecknehmen } from '#lib/server/klopfen';
import { batterien_bereithalten } from '#lib/server/pleje';
import { ha_stand, ha_zugang, ist_app, pleje_stand, pleje_verbinden, verbund_trennen } from '#lib/server/verbund';

export const load: PageServerLoad = async ({ url }) => {
	const [pleje, home_assistant, zugang] = await Promise.all([pleje_stand(), ha_stand(), ha_zugang()]);
	return { pleje, home_assistant, zugang, adresse: url.origin };
};

/** Anklopfen statt Schlüssel kopieren (lib/server/klopfen.ts). */
const am_klopfen = (tun: (e: RequestEvent, app: 'pleje', d: { nr: number; url: string }) => Promise<unknown>) => async (e: RequestEvent) => {
	const form = await e.request.formData();
	const app = form.get('app');
	if (!ist_partner(app)) return fail(400, { fehler: 'Diese App kennt Vink nicht.' });
	try {
		return (await tun(e, app, { nr: Number(form.get('nr')), url: String(form.get('url') ?? '') })) ?? { ok: true };
	} catch (f) {
		return gescheitert(f, 'Das ging nicht.');
	}
};

export const actions: Actions = {
	klopfen: am_klopfen((e, app, { url }) => klopfen(app, url, e.locals.benutzer!)),
	klopfen_zurueck: am_klopfen((_, app) => zuruecknehmen(app)),
	klopfen_erlauben: am_klopfen((e, app, { nr }) => erlauben(app, nr, e.locals.benutzer!)),
	klopfen_ablehnen: am_klopfen((_, app, { nr }) => ablehnen(app, nr)),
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
		// Dort steht Vink weiter drin, bis jemand auch dort trennt.
		const weiss_es = await verbund_trennen(app);
		return { getrennt: true, ...(weiss_es ? {} : { grund: 'Getrennt. Pleje hat es nicht bestätigt. Trenne dort auch.' }) };
	}
};
