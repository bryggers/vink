/**
 * Gemeinsames für `/api/v1/` (docs/api.md): Antworten und Fehler in einer
 * Form. Wer hinein darf, prüft hooks.server.ts.
 */
import { json, type RequestEvent } from '@sveltejs/kit';
import { EingabeFehler } from './fehler';

/** Wickelt einen Handler ein: Ergebnis als JSON, EingabeFehler mit seinem Status. */
export const antworten =
	<E extends RequestEvent>(f: (e: E) => Promise<unknown>) =>
	async (e: E): Promise<Response> => {
		try {
			return json(await f(e), { headers: { 'cache-control': 'no-store' } });
		} catch (x) {
			if (x instanceof EingabeFehler) return json({ fehler: x.message }, { status: x.status });
			// Wirft der Server beim Lesen, wenn der Körper BODY_SIZE_LIMIT übersteigt.
			if ((x as { status?: unknown } | null)?.status === 413) return json({ fehler: 'Das ist zu viel auf einmal.' }, { status: 413 });
			console.error(`[api] ${e.request.method} ${e.url.pathname}:`, x);
			return json({ fehler: 'Das ging gerade nicht. Einzelheiten stehen im Log von Vink.' }, { status: 500 });
		}
	};

export async function koerper(request: Request): Promise<unknown> {
	const text = await request.text();
	try {
		return JSON.parse(text);
	} catch {
		throw new EingabeFehler('Bitte JSON senden.');
	}
}
