import type { Frische } from '#lib/frische';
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
			/** Wie frisch die Antwort auf diese Anfrage sein wird. Jede Seite mit Alarmen gibt es weiter. */
			frische: Frische;
			/** Die Seite zweifelt an dem, was sie zeigt, etwa nach dem Aufwachen: nichts aus einem Zwischenspeicher nehmen, was entwarnt. */
			zweifel?: boolean;
		}
		interface PageData {
			frische?: Frische;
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
	interface Window {
		/** Holt einen Tipp nach, der kam, bevor die App übernommen hatte (app.html). */
		nachholen?: () => Promise<void>;
	}
}

export {};
