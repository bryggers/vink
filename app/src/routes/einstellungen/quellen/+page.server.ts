import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { abgleich_stand, abgleichen } from '#lib/server/alarme';
import { takt } from '#lib/server/eingang';
import { EingabeFehler } from '#lib/server/fehler';
import { melden } from '#lib/server/live';
import { quellen_stand } from '#lib/server/quellen';
import { ersatz_name, ist_dienst, trennen, verbinden, verbindung_zeigen, type Dienst } from '#lib/server/verbindungen';

export const load: PageServerLoad = async ({ depends, locals: { frische } }) => {
	depends('app:alarme');
	const [stand, alertmanager, regeln, messwerte, ersatz] = await Promise.all([
		quellen_stand(),
		verbindung_zeigen('alertmanager'),
		verbindung_zeigen('regeln'),
		verbindung_zeigen('messwerte'),
		verbindung_zeigen('ersatz')
	]);
	return {
		frische,
		stand,
		verbindungen: { alertmanager, regeln, messwerte, ersatz },
		ersatz_name: ersatz_name(),
		/** Warum der Abgleich zuletzt scheiterte, für die Fußnote. */
		abgleich_fehler: abgleich_stand()?.fehler ?? null
	};
};

async function aktion(request: Request, tun: (d: Dienst, form: FormData) => Promise<Record<string, unknown>>) {
	const form = await request.formData();
	const d = form.get('dienst');
	if (!ist_dienst(d)) return fail(400, { fehler: 'Diese Verbindung kennt Vink nicht.' });
	try {
		const r = await tun(d, form);
		if (d === 'alertmanager') {
			await abgleichen();
			await takt();
		}
		melden();
		return r;
	} catch (f) {
		if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
		throw f;
	}
}

export const actions: Actions = {
	/** Prüft die Gegenseite und sichert nur, wenn sie antwortet. */
	verbinden: ({ request }) =>
		aktion(request, async (d, form) => ({
			befund: await verbinden(d, {
				url: String(form.get('url') ?? ''),
				token: String(form.get('token') ?? '') || null,
				link: String(form.get('link') ?? '') || null
			})
		})),
	trennen: ({ request }) => aktion(request, async (d) => ({ getrennt: await trennen(d) }))
};
