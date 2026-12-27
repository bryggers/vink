/**
 * Eine Formular-Aktion von SvelteKit aus Code aufrufen (Wischen,
 * Rückgängig), ohne Formular auf der Seite. Antwortet mit den Daten der
 * Aktion oder mit der Fehlermeldung, die sie mit `fail()` gab.
 *
 * Kommt keine Antwort von Vink selbst, heißt das Ergebnis `unklar`:
 * Losgeschickt ist losgeschickt, vielleicht ist es trotzdem geschehen. Dann
 * lädt die Seite nach und zeigt, was gilt. Ein zweites Mal schickt hier nichts
 * von selbst. Tut es unterwegs jemand anderes, erkennt Vink den Tipp an seiner
 * Kennung wieder. Dafür merkt es sich die Antwort einen Tag lang: Ein Passwort
 * oder ein Schlüssel gehört nicht hinein.
 */
import { deserialize } from '$app/forms';
import { AUFTRAG_KOPF, STAND_KOPF, stand_lesen } from './frische';
import { getan } from './nachladen';
import { neue_uuid } from './uuid';

/** Etwas länger, als Vink selbst auf Alertmanager oder Pleje wartet (8 s): Dessen Fehlermeldung sagt mehr. */
const FRIST_MS = 9000;
/** Beim Verbinden und Anklopfen fragen sich zwei Apps gegenseitig, das dauert auch einmal länger. */
const MIT_PLEJE = /^\/einstellungen\/apps\?\/(verbinden|klopfen(_erlauben|_zurueck)?)$/;
const MIT_PLEJE_MS = 25_000;

export type Ergebnis<T> = { ok: true; daten: T } | { ok: false; fehler: string; unklar?: true };

/** `null`: Daraus geht nicht hervor, was geschehen ist. */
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
	const frist = setTimeout(() => halt.abort(), MIT_PLEJE.test(ziel) ? MIT_PLEJE_MS : FRIST_MS);
	let r: Ergebnis<T> | null = null;
	let stand = null;
	try {
		const antwort = await fetch(ziel, { method: 'POST', body: form, headers: { 'x-sveltekit-action': 'true', [AUFTRAG_KOPF]: neue_uuid() }, signal: halt.signal });
		const text = await antwort.text();
		stand = stand_lesen(antwort.headers.get(STAND_KOPF));
		// Ohne diesen Kopf kam es nicht von Vink. Ein Proxy davor antwortet auch mit JSON, und von Vink weiß er nichts.
		if (stand) r = lesen<T>(text);
	} catch {
		// unklar
	}
	clearTimeout(frist);
	getan(stand);
	return r ?? { ok: false, fehler: 'Vink antwortet nicht. Ob es ankam, ist noch unklar.', unklar: true };
}
