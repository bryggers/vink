/**
 * Welche Anmeldewege eingerichtet sind, aus den Umgebungsvariablen
 * (src/env.ts) zusammengesetzt und geprüft.
 *
 * - OIDC: an, sobald OIDC_ISSUER und OIDC_CLIENT_ID gesetzt sind.
 * - Lokale Konten: LOKALE_KONTEN, ohne Angabe an, solange OIDC aus ist.
 *
 * Die einzelnen Werte prüft schon env.ts. Hier steht, was nur
 * zusammen geht; ein Fehler bricht den Start ab (hooks.server.ts › init).
 */
import {
	LOKALE_KONTEN,
	OIDC_ANMELDUNG,
	OIDC_CLIENT_ID,
	OIDC_CLIENT_SECRET,
	OIDC_EMAILS,
	OIDC_GRUPPEN,
	OIDC_ISSUER,
	OIDC_NAME,
	OIDC_SCOPES
} from '$app/env/private';

export type OidcKonfig = {
	issuer: string;
	client_id: string;
	/** Leer = öffentlicher Client, nur PKCE. */
	client_secret?: string;
	/** Beschriftung des Knopfs. */
	name: string;
	/** Fest vorgegeben; sonst wählt auth.ts nach der Discovery. */
	scopes?: string[];
	/** Wer ein neues Konto anlegen darf (lib/server/konten.ts). */
	anmeldung: 'eingeladen' | 'alle';
	gruppen: string[];
	emails: string[];
};

export type AnmeldeKonfig = {
	oidc: OidcKonfig | null;
	lokal: boolean;
};

export type AnmeldeWerte = {
	OIDC_ISSUER?: string;
	OIDC_CLIENT_ID?: string;
	OIDC_CLIENT_SECRET?: string;
	OIDC_NAME?: string;
	OIDC_SCOPES?: string[];
	OIDC_ANMELDUNG?: 'eingeladen' | 'alle';
	OIDC_GRUPPEN?: string[];
	OIDC_EMAILS?: string[];
	LOKALE_KONTEN?: boolean;
};

/** Setzt die Konfiguration aus geprüften Einzelwerten zusammen. Wirft mit einer Anleitung. */
export function konfig_bilden(w: AnmeldeWerte): AnmeldeKonfig {
	if (w.OIDC_ISSUER && !w.OIDC_CLIENT_ID) {
		throw new Error('OIDC_ISSUER ist gesetzt, OIDC_CLIENT_ID fehlt. Beide setzen oder beide leer lassen.');
	}
	if (w.OIDC_CLIENT_ID && !w.OIDC_ISSUER) {
		throw new Error('OIDC_CLIENT_ID ist gesetzt, OIDC_ISSUER fehlt. Beide setzen oder beide leer lassen.');
	}
	const oidc: OidcKonfig | null =
		w.OIDC_ISSUER && w.OIDC_CLIENT_ID
			? {
					issuer: w.OIDC_ISSUER,
					client_id: w.OIDC_CLIENT_ID,
					client_secret: w.OIDC_CLIENT_SECRET || undefined,
					name: w.OIDC_NAME || 'SSO',
					scopes: w.OIDC_SCOPES?.length ? w.OIDC_SCOPES : undefined,
					anmeldung: w.OIDC_ANMELDUNG ?? 'eingeladen',
					gruppen: w.OIDC_GRUPPEN ?? [],
					emails: w.OIDC_EMAILS ?? []
				}
			: null;
	const lokal = w.LOKALE_KONTEN ?? oidc === null;
	if (!oidc && !lokal) {
		throw new Error(
			'Keine Anmeldung möglich: LOKALE_KONTEN=aus und kein OIDC eingerichtet. LOKALE_KONTEN=an setzen oder OIDC_ISSUER und OIDC_CLIENT_ID angeben.'
		);
	}
	return { oidc, lokal };
}

let aktuell: AnmeldeKonfig | undefined;
const beim_wechsel: Array<() => void> = [];

export function anmeldung_konfig(): AnmeldeKonfig {
	aktuell ??= konfig_bilden({
		OIDC_ISSUER,
		OIDC_CLIENT_ID,
		OIDC_CLIENT_SECRET,
		OIDC_NAME,
		OIDC_SCOPES,
		OIDC_ANMELDUNG,
		OIDC_GRUPPEN,
		OIDC_EMAILS,
		LOKALE_KONTEN
	});
	return aktuell;
}

/** Für Tests: eine andere Konfiguration setzen. Zwischenspeicher (Discovery) gehen mit. */
export function konfig_setzen(k: AnmeldeKonfig | undefined) {
	aktuell = k;
	for (const f of beim_wechsel) f();
}

/** Für Module, die etwas aus der Konfiguration zwischenspeichern. */
export function bei_konfig_wechsel(f: () => void) {
	beim_wechsel.push(f);
}
