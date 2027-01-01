import type { RequestHandler } from './$types';
import { darf } from '#lib/server/api_schluessel';
import { antworten, ja_nein, objekt, text_feld } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { mit_klopfschluessel } from '#lib/server/klopfen';
import { melden } from '#lib/server/live';
import { ha_annehmen, ha_stand, ist_app, nur_fuer_sich, pleje_annehmen, pleje_stand } from '#lib/server/verbund';

/** Mit dem Schlüssel, den Vink ihm gab, sieht Pleje nur die eigene Verbindung. */
export const GET: RequestHandler = antworten(async ({ locals }) => {
	const s = locals.schluessel;
	const pleje = darf(s, 'pleje');
	const ha = s?.fuer !== 'pleje' && darf(s, 'ersatzweg');
	if (!pleje && !ha) throw new EingabeFehler('Für diesen Schlüssel ist keine Verbindung freigegeben.', 403);
	const [p, h] = await Promise.all([pleje ? pleje_stand() : null, ha ? ha_stand() : null]);
	return {
		...(p ? { pleje: { stand: p.stand, url: p.url, gegenseitig: p.gegenseitig, melden: p.melden, instanz_id: p.stand === 'verbunden' ? p.instanz_id : null } } : {}),
		...(h ? { home_assistant: { stand: h.verbunden ? 'verbunden' : 'aus', url: h.link, ersatzweg: h.ersatzweg } } : {})
	};
});

/** Eine andere App meldet sich (Pleje, Home Assistant) oder Home Assistant vermittelt sie (docs/api.md, „Verbund“). */
export const POST: RequestHandler = antworten(async ({ request, url: eigene, locals }) => {
	const d = await objekt(request);
	if (!ist_app(d.app)) throw new EingabeFehler('„app“ kennt nur pleje und home_assistant.');
	nur_fuer_sich(d.app, locals.schluessel);
	const link = text_feld(d.link, 'link');
	const ersetzen = ja_nein(d.ersetzen, 'ersetzen') ?? false;
	if (d.app === 'home_assistant') return ha_annehmen({ link, ersatz_url: text_feld(d.ersatz_url, 'ersatz_url', 1000), ersetzen }, eigene.origin, locals.schluessel?.id);
	const url = text_feld(d.url, 'url');
	const schluessel = text_feld(d.schluessel, 'schluessel', 1000);
	if (!url || !schluessel) throw new EingabeFehler('„url“ und „schluessel“ werden gebraucht.');
	const s = locals.schluessel;
	// Nur Pleje selbst holt einen eigenen Schlüssel ab. Home Assistant vermittelt.
	if (s?.freigaben && d.brauche_schluessel === true) throw new EingabeFehler('Dieser Schlüssel darf keine weiteren Schlüssel anfordern.', 403);
	const klopft = s?.bereich === 'klopfen';
	const angebot = {
		url,
		schluessel,
		link,
		deine_url: text_feld(d.deine_url, 'deine_url'),
		leihweise: ja_nein(d.leihweise, 'leihweise') ?? false,
		brauche_schluessel: ja_nein(d.brauche_schluessel, 'brauche_schluessel') ?? false,
		// Mit dem Schlüssel, den Vink ihm gab, bleibt es bei diesem Pleje. Wer ihn in die Hände bekäme, führte „Pleje öffnen“ sonst woandershin.
		ersetzen: ersetzen && s?.fuer !== 'pleje',
		melden: ja_nein(d.melden, 'melden'),
		// Hier hat jemand auf „Verbinden“ getippt und drüben jemand auf „Erlauben“. Mehr als das gibt dieser Schlüssel nicht her.
		...(klopft ? { deine_url: null, leihweise: false, brauche_schluessel: true, ersetzen: false, melden: null } : {})
	};
	const eintragen = (dort: string) => pleje_annehmen({ ...angebot, url: dort }, eigene.origin, s?.id);
	const r = await (klopft ? mit_klopfschluessel('pleje', s.id, schluessel, eintragen) : eintragen(url));
	// Offene Seiten erfahren es gleich. Vielleicht steht dort noch die Frage, ob Pleje darf (klopfen.ts).
	melden();
	return r;
});
