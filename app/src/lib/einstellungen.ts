/**
 * Die Einstellungen als Blatt vom Profilbild aus (iPhone).
 *
 * Das Blatt ist „flaches Routing“ von SvelteKit: `pushState` legt einen
 * Eintrag im Verlauf an, ohne die Seite zu wechseln. Die Zurück-Geste
 * schließt es deshalb. Die Adresse /einstellungen bleibt als eigene
 * Seite bestehen (iPad, Mac, Lesezeichen).
 */
import { page } from '$app/state';
import type { PageData } from '../routes/einstellungen/$types';

export type EinstellungenDaten = PageData;

/** Am iPhone (auch quer) das Blatt, am iPad und Mac die Seite – wie die Tab-Leiste. */
export const als_blatt = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767.98px), (max-height: 499.98px)').matches;

export const blatt_offen = () => !!page.state.einstellungen;

/** Schließen über den Verlauf: die Zurück-Geste tut dasselbe. */
export function blatt_schliessen() {
	if (page.state.einstellungen) history.back();
}
