/**
 * Eine Formular-Aktion von SvelteKit aus Code aufrufen (Wischen,
 * Rückgängig), ohne Formular auf der Seite. Antwortet mit den Daten der
 * Aktion oder mit der Fehlermeldung, die sie mit `fail()` gab.
 */
import { deserialize } from '$app/forms';

export async function aktion<T = Record<string, unknown>>(
	ziel: string,
	felder: Record<string, string>
): Promise<{ ok: true; daten: T } | { ok: false; fehler: string }> {
	const form = new FormData();
	for (const [k, v] of Object.entries(felder)) form.set(k, v);
	try {
		const antwort = await fetch(ziel, {
			method: 'POST',
			body: form,
			headers: { 'x-sveltekit-action': 'true' }
		});
		const r = deserialize(await antwort.text());
		if (r.type === 'success') return { ok: true, daten: (r.data ?? {}) as T };
		if (r.type === 'failure') return { ok: false, fehler: String(r.data?.fehler ?? 'Das ging nicht.') };
		return { ok: false, fehler: 'Das ging nicht.' };
	} catch {
		return { ok: false, fehler: 'Keine Verbindung zu Vink.' };
	}
}
