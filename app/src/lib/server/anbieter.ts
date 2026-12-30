/**
 * Der Weg zum Anbieter für OpenID Connect: ihn finden, sich als App ausweisen und sagen, wonach gefragt wird.
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe.
 */
import * as oidc from 'openid-client';
import { AnmeldeFehler } from './anmeldefehler';
import { anmeldung_konfig, bei_konfig_wechsel, type OidcKonfig } from './anmeldung_konfig';
import { fremde_stelle, woran } from './woran';

export function oidc_konfig(): OidcKonfig {
	const k = anmeldung_konfig().oidc;
	if (!k) throw new AnmeldeFehler('unbekannt', 'OIDC ist nicht eingerichtet (OIDC_ISSUER, OIDC_CLIENT_ID).');
	return k;
}

/** Wo das Secret mitgeht. */
type Ausweis = 'formular' | 'kopfzeile';
let ausweis: Ausweis = 'formular';
/** Nur Gelungenes: War der Anbieter beim ersten Versuch nicht erreichbar, fragt der nächste wieder. */
const konfigurationen = new Map<Ausweis, oidc.Configuration>();
bei_konfig_wechsel(() => {
	konfigurationen.clear();
	ausweis = 'formular';
});

/** Discovery. */
export async function hole_konfiguration(wie: Ausweis = ausweis): Promise<oidc.Configuration> {
	const schon = konfigurationen.get(wie);
	if (schon) return schon;
	const k = oidc_konfig();
	const issuer = new URL(k.issuer);
	try {
		const konfig = await oidc.discovery(
			issuer,
			k.client_id,
			k.client_secret,
			!k.client_secret ? oidc.None() : wie === 'kopfzeile' ? oidc.ClientSecretBasic(k.client_secret) : undefined,
			// Ein Anbieter unter http:// (im eigenen Netz, im Test) ist ausdrücklich so eingetragen; openid-client verlangt sonst https.
			issuer.protocol === 'http:' ? { execute: [oidc.allowInsecureRequests], timeout: 10 } : { timeout: 10 }
		);
		konfigurationen.set(wie, konfig);
		return konfig;
	} catch (ursache) {
		throw new AnmeldeFehler(fremde_stelle(ursache) ? 'zertifikat' : 'issuer', `Discovery unter ${k.issuer} gescheitert: ${woran(ursache)}`, { cause: ursache });
	}
}

/** Hat er die App abgewiesen? Mit dem Secret in der Kopfzeile kommt statt `invalid_client` manchmal nur die Aufforderung, sich auszuweisen. */
const app_abgewiesen = (f: unknown) => {
	const o = f as { error?: unknown; code?: unknown } | null;
	return o?.error === 'invalid_client' || o?.code === 'OAUTH_WWW_AUTHENTICATE_CHALLENGE';
};

/**
 * Fragt den Anbieter als App. Wo er das Secret haben will, steht bei ihm am Client: Die meisten nehmen es im Formular, Authelia ab Werk nur
 * in der Kopfzeile, und dann hieße es, die Zugangsdaten seien falsch. Weist er die App ab, geht dieselbe Frage deshalb einmal auf dem
 * anderen Weg. Womit er antwortet, dabei bleibt es bis zum Neustart.
 */
export async function beim_anbieter<T>(fragen: (konfig: oidc.Configuration) => Promise<T>): Promise<T> {
	const wie = ausweis;
	try {
		return await fragen(await hole_konfiguration(wie));
	} catch (ursache) {
		if (!app_abgewiesen(ursache) || !oidc_konfig().client_secret) throw ursache;
		const anders = wie === 'formular' ? 'kopfzeile' : 'formular';
		try {
			const antwort = await fragen(await hole_konfiguration(anders));
			ausweis = anders;
			return antwort;
		} catch (zweite) {
			if (app_abgewiesen(zweite)) throw ursache;
			// Hier kennt er die App. Es liegt an etwas anderem, etwa einem abgelaufenen Code.
			if (typeof (zweite as { error?: unknown } | null)?.error === 'string') ausweis = anders;
			throw zweite;
		}
	}
}

/**
 * Scopes: fest aus OIDC_SCOPES, sonst das Übliche. Dazu, wenn der Anbieter es anbietet, `offline_access` und, sobald es auf Gruppen ankommt,
 * `groups`: Authelia und Pocket ID nennen sie nur damit, und ohne käme niemand herein.
 *
 * Was er anbietet, darf nicht jeder Client: Authelia lehnt `offline_access` ab, Keycloak `groups`, wenn es dort nicht einzeln erlaubt ist.
 * `versuch` 1 fragt ohne `offline_access`, dann fehlt nur der tägliche Abgleich. 2 fragt ohne `groups`: Keycloak nennt die Gruppen oft auch so,
 * und wer schon ein Konto hat, kommt meist ohne sie herein.
 */
export function scopes_waehlen(k: OidcKonfig, angeboten: string[] | undefined, versuch = 0): string {
	if (k.scopes) return k.scopes.join(' ');
	const s = ['openid', 'profile', 'email'];
	if (versuch !== 2 && k.gruppen.length && angeboten?.includes('groups')) s.push('groups');
	if (versuch !== 1 && angeboten?.includes('offline_access')) s.push('offline_access');
	return s.join(' ');
}

/** Am State ist nachher zu sehen, der wievielte Versuch es war. */
export const neuer_state = (versuch: number): string => `${oidc.randomState()}.${versuch}`;

/** Der nächste Versuch, 0: keiner. Nur auf die Antwort zur eigenen Anfrage: `error` steht in der Adresse, und die kann sich jeder ausdenken. */
export function naechster_versuch(antwort: URLSearchParams, state: string | undefined): number {
	const k = anmeldung_konfig().oidc;
	if (antwort.get('error') !== 'invalid_scope' || !k || k.scopes || !state || antwort.get('state') !== state) return 0;
	const war = Number(/\.(\d)$/.exec(state)?.[1]);
	return war < (k.gruppen.length ? 2 : 1) ? war + 1 : 0;
}

/**
 * Nennt die Userinfo die Person? Von einem gesperrten Konto bleibt bei Authelia nur das `sub`, und wer das übernimmt, heißt danach überall
 * „Unbekannt“.
 */
export const nennt_die_person = (a: Record<string, unknown>): boolean => ['name', 'given_name', 'preferred_username'].some((k) => typeof a[k] === 'string' && a[k]);
