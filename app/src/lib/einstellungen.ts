/**
 * Die Einstellungen als Blatt vom Profilbild aus (iPhone).
 *
 * Das Blatt ist „flaches Routing“ von SvelteKit: `pushState` legt einen
 * Eintrag im Verlauf an, ohne die Seite zu wechseln. Die Zurück-Geste
 * schließt es deshalb. Die Adresse /einstellungen bleibt als eigene
 * Seite bestehen (iPad, Mac, Lesezeichen).
 */
import { page } from '$app/state';
import { goto, invalidate, preloadData } from '$app/navigation';
import type { PageData } from '../routes/einstellungen/$types';

export type EinstellungenDaten = PageData;

/** Am iPhone (auch quer) das Blatt, am iPad und Mac die Seite – wie die Tab-Leiste. */
export const als_blatt = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767.98px), (max-height: 499.98px)').matches;

export const blatt_offen = () => !!page.state.einstellungen;

/** Bis der Verlauf zurück ist, vergehen ein paar Bilder. Ein zweiter Tipp darin verließe sonst die Seite. */
let unterwegs = false;
/** Schließen über den Verlauf: die Zurück-Geste tut dasselbe. */
export function blatt_schliessen() {
	if (!page.state.einstellungen || unterwegs) return;
	unterwegs = true;
	const da = () => (unterwegs = false);
	window.addEventListener('popstate', () => setTimeout(da), { once: true });
	setTimeout(da, 1000);
	history.back();
}

/** Was im Blatt steht. `wieder`: Es war schon einmal offen, dann nicht den Stand von damals. `null`: gerade nicht zu holen. */
export async function einstellungen_laden(wieder: boolean): Promise<EinstellungenDaten | null> {
	// Was SvelteKit schon vorgeladen hat, stammt vielleicht auch vom letzten Mal: verwerfen.
	if (wieder) await invalidate('app:einstellungen', true);
	const r = await preloadData('/einstellungen');
	if (r.type === 'loaded') return r.data as EinstellungenDaten;
	// Die Sitzung ist vorbei: Das führt zur Anmeldung. Auf sich selbst leitet lib/seitenwechsel.ts um, wenn das Netz weg ist.
	if (r.type === 'redirect' && !r.location.startsWith('/einstellungen')) await goto(r.location);
	return null;
}
