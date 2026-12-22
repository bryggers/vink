import type { RequestHandler } from './$types';
import { antworten } from '#lib/server/api_v1';
import { instanz_info } from '#lib/server/instanz';

/** Wer hier antwortet. Taugt auch zum Prüfen von Adresse und Schlüssel. */
export const GET: RequestHandler = antworten(async ({ url, locals }) => ({ ...(await instanz_info(url.origin)), bereich: locals.schluessel?.bereich ?? null }));
