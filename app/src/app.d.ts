import type { Benutzer } from '#lib/server/db/schema';

declare global {
	namespace App {
		interface Locals {
			benutzer?: Benutzer;
			/** Gesetzt, wenn die Anfrage mit einem Schlüssel kam (/api/, /eingang). */
			schluessel?: { id: string; name: string; bereich: 'melden' | 'lesen' | 'haushalt' };
		}
		interface Error {
			message: string;
			/** Die Anfrage kam nicht durch (hooks.client.ts). */
			netz?: boolean;
		}
		interface PageState {
			/** Einstellungsblatt offen (flaches Routing, EinstellungenBlatt.svelte). */
			einstellungen?: boolean;
		}
	}
}

export {};
