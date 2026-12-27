import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { gefunden, ist_partner, lage } from '#lib/server/klopfen';

/** Für „Apps“: ohne `app`, wer nebenan antwortet, mit `app`, wie es um das eigene Klopfen steht. */
export const GET: RequestHandler = async ({ url }) => json(ist_partner(url.searchParams.get('app')) ? await lage('pleje') : { gefunden: await gefunden() }, { headers: { 'cache-control': 'no-store' } });
