import type { RequestHandler } from './$types';
import { antworten } from '#lib/server/api_v1';
import { instanz_info } from '#lib/server/instanz';
import { klopft_bei } from '#lib/server/klopfen';

/** Wer hier antwortet. Taugt auch zum Prüfen von Adresse und Schlüssel. Bei dem vom Anklopfen steht dabei, bei wem es klopft. */
export const GET: RequestHandler = antworten(async ({ url, locals: { schluessel: s } }) => ({
	...(await instanz_info(url.origin)),
	bereich: s?.bereich ?? null,
	...(s?.freigaben ? { freigaben: s.freigaben } : {}),
	...(s?.bereich === 'klopfen' ? { klopft_bei: klopft_bei(s.id) } : {})
}));
