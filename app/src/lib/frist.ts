/**
 * Ein Formular mit `use:enhance` wartet nicht ewig auf eine Antwort (aus Styr, 2026-12-27).
 *
 * Hängt die Leitung, etwa weil das VPN aus ist, stand „Anmelden“ sonst über eine Minute
 * grau da, ohne ein Wort. Abbrechen allein genügt nicht: Einen Abbruch verschweigt
 * SvelteKit, und der Rückruf käme nie. Mit einem eigenen Grund ginge es, nur reicht Safari
 * den nicht weiter. Deshalb scheitert der Abruf hier selbst, wie ohne Netz.
 *
 *   use:enhance={(e) => { befristen(e); return async ({ result }) => … }}
 *
 * Weiß nichts von der App darum herum.
 */

/** Länger wartet niemand. Was der Server selbst noch fragt, muss darin Platz haben. */
const FRIST_MS = 15_000;

/** Die Abrufe mit Frist, zu erkennen an dem Signal, das `use:enhance` ihnen mitgibt. */
const fristen = new WeakMap<AbortSignal, { ms: number; controller: AbortController; pruefen?: Pruefung }>();
let fetch_achtet_darauf = false;

/** Styr erkennt am Kennzeichen und am Inhalt auch Fehlerseiten des Proxys vor der App. */
type Pruefung = (antwort: Response, text: string) => void;

export function befristen({ controller }: { controller: AbortController }, ms = FRIST_MS, pruefen?: Pruefung): void {
	fristen.set(controller.signal, { ms, controller, pruefen });
	if (fetch_achtet_darauf) return;
	fetch_achtet_darauf = true;
	const holen = window.fetch.bind(window);
	window.fetch = async (was, wie) => {
		const frist = wie?.signal && fristen.get(wie.signal);
		if (!frist) return holen(was, wie);
		let uhr: ReturnType<typeof setTimeout> | undefined;
		// Samt dem Inhalt: Auch der kann ausbleiben, wenn der Kopf schon da ist.
		const ganz = holen(was, wie).then(async (a) => {
			if (a.redirected) return a;
			const text = await a.text();
			frist.pruefen?.(a, text);
			return new Response(text, a);
		});
		const zu_lang = new Promise<never>((_, nein) => (uhr = setTimeout(() => nein(new TypeError('Keine Antwort')), frist.ms)));
		try {
			return await Promise.race([ganz, zu_lang]);
		} catch (f) {
			ganz.catch(() => undefined);
			frist.controller.abort();
			throw f;
		} finally {
			clearTimeout(uhr);
		}
	};
}
