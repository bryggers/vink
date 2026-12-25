/**
 * Eine Formular-Aktion von SvelteKit aus Code aufrufen (Wischen,
 * Rückgängig), ohne Formular auf der Seite. Antwortet mit den Daten der
 * Aktion oder mit der Fehlermeldung, die sie mit `fail()` gab.
 *
 * Kommt keine Antwort von Vink selbst, heißt das Ergebnis `unklar`:
 * Losgeschickt ist losgeschickt, vielleicht ist es trotzdem geschehen. Dann
 * lädt die Seite nach und zeigt, was gilt. Ein zweites Mal schickt hier nichts
 * von selbst.
 */
import { deserialize } from '$app/forms';
import { STAND_KOPF, stand_lesen } from './frische';
import { getan } from './nachladen';

/** Etwas länger, als Vink selbst auf Alertmanager oder Pleje wartet (8 s): Dessen Fehlermeldung sagt mehr. */
const FRIST_MS = 9000;

export type Ergebnis<T> = { ok: true; daten: T } | { ok: false; fehler: string; unklar?: true };

/** `null`: Das kam nicht von Vink. Ein Proxy davor antwortet auch mit JSON. */
function lesen<T>(text: string): Ergebnis<T> | null {
	const r = deserialize(text);
	if (r.type === 'success') return { ok: true, daten: (r.data ?? {}) as T };
	if (r.type === 'failure') return { ok: false, fehler: String(r.data?.fehler ?? 'Das ging nicht.') };
	return null;
}

export async function aktion<T = Record<string, unknown>>(ziel: string, felder: Record<string, string>): Promise<Ergebnis<T>> {
	const form = new FormData();
	for (const [k, v] of Object.entries(felder)) form.set(k, v);
	const halt = new AbortController();
	const frist = setTimeout(() => halt.abort(), FRIST_MS);
	let r: Ergebnis<T> | null = null;
	let stand = null;
	try {
		const antwort = await fetch(ziel, { method: 'POST', body: form, headers: { 'x-sveltekit-action': 'true' }, signal: halt.signal });
		r = lesen<T>(await antwort.text());
		stand = stand_lesen(antwort.headers.get(STAND_KOPF));
	} catch {
		// unklar
	}
	clearTimeout(frist);
	getan(stand);
	return r ?? { ok: false, fehler: 'Keine Antwort von Vink. Ob es geklappt hat, ist unklar.', unklar: true };
}
