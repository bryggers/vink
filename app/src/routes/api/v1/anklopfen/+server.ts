import type { RequestHandler } from './$types';
import { ist_zahl } from '#lib/nachbar';
import { antworten, objekt, text_feld } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { abgesagt, es_klopft, ist_nachbar, ist_partner } from '#lib/server/klopfen';
import { adresse_glatt } from '#lib/verbund';

/** Ohne Anmeldung (hooks.server.ts). Mehr als den Namen, und ob Vink aufmachte, wenn es von `von` klopft, erfährt hier niemand. */
export const GET: RequestHandler = antworten(async ({ url }) => ({ app: 'vink', nachbar: ist_nachbar(adresse_glatt(url.searchParams.get('von') ?? '')) }));

async function lesen(request: Request) {
	const d = await objekt(request);
	const schluessel = text_feld(d.schluessel, 'schluessel', 200);
	if (!ist_partner(d.app) || !schluessel) throw new EingabeFehler('Gebraucht werden „app“ (pleje) und „schluessel“.');
	return { d, app: d.app, schluessel };
}

export const POST: RequestHandler = antworten(async ({ request }) => {
	const { d, app, schluessel } = await lesen(request);
	const url = adresse_glatt(text_feld(d.url, 'url') ?? '');
	if (!url || !ist_zahl(d.zahl)) throw new EingabeFehler('Gebraucht werden „url“ und eine zweistellige „zahl“.');
	const { bis } = await es_klopft({ app, url, schluessel, zahl: d.zahl, wer: text_feld(d.wer, 'wer', 80) });
	return { app: 'vink', bis: new Date(bis).toISOString() };
});

/** Daraus wird nichts: Pleje klopft nicht mehr, oder dort macht niemand auf. */
export const DELETE: RequestHandler = antworten(async ({ request }) => {
	const { d, app, schluessel } = await lesen(request);
	return { app: 'vink', erledigt: await abgesagt(app, schluessel, d.gescheitert === true) };
});
