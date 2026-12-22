import type { RequestHandler } from './$types';
import { antworten, ja_nein, objekt, text_feld } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { ha_annehmen, ha_stand, ist_app, nur_fuer_sich, pleje_annehmen, pleje_stand } from '#lib/server/verbund';

export const GET: RequestHandler = antworten(async () => {
	const [p, h] = await Promise.all([pleje_stand(), ha_stand()]);
	return {
		pleje: { stand: p.stand, url: p.url, gegenseitig: p.gegenseitig, melden: p.melden },
		home_assistant: { stand: h.verbunden ? 'verbunden' : 'aus', url: h.link, ersatzweg: h.ersatzweg }
	};
});

/** Eine andere App meldet sich (Pleje, Home Assistant) oder Home Assistant vermittelt sie (docs/api.md, „Verbund“). */
export const POST: RequestHandler = antworten(async ({ request, url: eigene, locals }) => {
	const d = await objekt(request);
	if (!ist_app(d.app)) throw new EingabeFehler('„app“ kennt nur pleje und home_assistant.');
	nur_fuer_sich(d.app, locals.schluessel);
	const link = text_feld(d.link, 'link');
	const ersetzen = ja_nein(d.ersetzen, 'ersetzen') ?? false;
	if (d.app === 'home_assistant') return ha_annehmen({ link, ersatz_url: text_feld(d.ersatz_url, 'ersatz_url', 1000), ersetzen }, eigene.origin);
	const url = text_feld(d.url, 'url');
	const schluessel = text_feld(d.schluessel, 'schluessel', 1000);
	if (!url || !schluessel) throw new EingabeFehler('„url“ und „schluessel“ werden gebraucht.');
	return pleje_annehmen(
		{
			url,
			schluessel,
			link,
			deine_url: text_feld(d.deine_url, 'deine_url'),
			leihweise: ja_nein(d.leihweise, 'leihweise') ?? false,
			brauche_schluessel: ja_nein(d.brauche_schluessel, 'brauche_schluessel') ?? false,
			ersetzen,
			melden: ja_nein(d.melden, 'melden')
		},
		eigene.origin,
		locals.schluessel?.id
	);
});
