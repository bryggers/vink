import type { RequestHandler } from './$types';
import { metriken_text } from '#lib/server/metriken';

/** Zahlen über Vink für Prometheus. Verlangt einen Schlüssel mit „Nur lesen“ (hooks.server.ts). */
export const GET: RequestHandler = async () =>
	new Response(await metriken_text(), { headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' } });
