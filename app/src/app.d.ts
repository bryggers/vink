import type { Treffer } from '#lib/server/api_schluessel';
import type { Benutzer } from '#lib/server/db/schema';

declare global {
	namespace App {
		interface Locals {
			benutzer?: Benutzer;
			/** Hash der Sitzung, mit der jemand hereinkam. Fehlt bei Schlüsseln und der Schein-Anmeldung. */
			sitzung?: string;
			/** Gesetzt, wenn die Anfrage mit einem Schlüssel kam (/api/, /eingang). */
			schluessel?: Treffer;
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
