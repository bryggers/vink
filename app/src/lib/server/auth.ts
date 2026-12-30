/**
 * Anmeldung per OpenID Connect und die Sitzungen von Vink.
 *
 * Vink spricht den Anbieter selbst an (Authorization Code mit PKCE),
 * statt hinter einem Proxy zu stehen: Es nutzt die Identität inhaltlich,
 * die Home-Screen-App braucht lange, selbst gesteuerte Sitzungen, und
 * Push läuft am Anbieter vorbei (docs/architektur.md, „Anmeldung“).
 * Lokale Konten (lib/server/passwort.ts) landen in denselben Sitzungen.
 */
import { createHash } from 'node:crypto';
import * as oidc from 'openid-client';
import { eq } from 'drizzle-orm';
import type { Cookies } from '@sveltejs/kit';
import { db } from './db';
import { benutzer, sitzung } from './db/schema';
import type { Benutzer } from './db/schema';
import { anmeldung_konfig, bei_konfig_wechsel, type OidcKonfig } from './anmeldung_konfig';
import { AnmeldeFehler } from './anmeldefehler';
import { sitzungen_verstummen } from './live';

export const SITZUNGS_COOKIE = 'vink_sitzung';
/** 90 Tage, bei Benutzung verlängert. Wer angemeldet ist, bleibt es, auch wenn der Anbieter gerade nicht erreichbar ist. */
export const SITZUNGSDAUER_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Cookies nur über HTTPS schicken, wenn die Anfrage über HTTPS kam. So
 * geht ein erster Start unter http://<adresse>:3000, und hinter einem
 * TLS-Proxy (ORIGIN=https://…) bleibt `secure` an.
 */
export function cookie_optionen(url: URL, max_age_s: number) {
	return {
		path: '/',
		httpOnly: true,
		secure: url.protocol === 'https:',
		sameSite: 'lax' as const,
		maxAge: max_age_s
	};
}

export function sitzungs_cookie_setzen(cookies: Cookies, url: URL, id: string) {
	cookies.set(SITZUNGS_COOKIE, id, cookie_optionen(url, SITZUNGSDAUER_MS / 1000));
}

/* ------------------------------------------------------------------ */
/* OIDC                                                                */
/* ------------------------------------------------------------------ */

export function oidc_konfig(): OidcKonfig {
	const k = anmeldung_konfig().oidc;
	if (!k) throw new AnmeldeFehler('unbekannt', 'OIDC ist nicht eingerichtet (OIDC_ISSUER, OIDC_CLIENT_ID).');
	return k;
}

/**
 * Discovery, nur gelungen zwischengespeichert: War der Anbieter beim
 * ersten Versuch nicht erreichbar, fragt der nächste Versuch wieder.
 */
let konfiguration: oidc.Configuration | undefined;
bei_konfig_wechsel(() => (konfiguration = undefined));

export async function hole_konfiguration(): Promise<oidc.Configuration> {
	if (konfiguration) return konfiguration;
	const k = oidc_konfig();
	const issuer = new URL(k.issuer);
	try {
		konfiguration = await oidc.discovery(
			issuer,
			k.client_id,
			k.client_secret,
			k.client_secret ? undefined : oidc.None(),
			// Ein Anbieter unter http:// (im eigenen Netz, im Test) ist
			// ausdrücklich so eingetragen; openid-client verlangt sonst https.
			issuer.protocol === 'http:' ? { execute: [oidc.allowInsecureRequests], timeout: 10 } : { timeout: 10 }
		);
	} catch (ursache) {
		throw new AnmeldeFehler('issuer', `Discovery unter ${k.issuer} gescheitert: ${(ursache as Error).message}`, {
			cause: ursache
		});
	}
	return konfiguration;
}

/** Scopes: fest aus OIDC_SCOPES, sonst das Übliche und offline_access, wenn angeboten. */
export function scopes_waehlen(k: OidcKonfig, angeboten: string[] | undefined): string {
	if (k.scopes) return k.scopes.join(' ');
	const s = ['openid', 'profile', 'email'];
	if (angeboten?.includes('offline_access')) s.push('offline_access');
	return s.join(' ');
}

/** Schritt 1: Wohin schicken wir den Browser? */
export async function anmeldung_beginnen(rueckruf_url: string) {
	const konfig = await hole_konfiguration();
	const code_verifier = oidc.randomPKCECodeVerifier();
	const code_challenge = await oidc.calculatePKCECodeChallenge(code_verifier);
	const state = oidc.randomState();

	const ziel = oidc.buildAuthorizationUrl(konfig, {
		redirect_uri: rueckruf_url,
		scope: scopes_waehlen(oidc_konfig(), konfig.serverMetadata().scopes_supported),
		code_challenge,
		code_challenge_method: 'S256',
		state
	});

	return { ziel: ziel.href, code_verifier, state };
}

/** Schritt 2: Der Anbieter schickt zurück, wir holen die Ansprüche ab. */
export async function anmeldung_abschliessen(aktuelle_url: URL, code_verifier: string, erwarteter_state: string) {
	const konfig = await hole_konfiguration();
	const tokens = await oidc.authorizationCodeGrant(konfig, aktuelle_url, {
		pkceCodeVerifier: code_verifier,
		expectedState: erwarteter_state
	});

	let roh = tokens.claims() as Record<string, unknown> | undefined;
	if (!roh?.sub) throw new AnmeldeFehler('unbekannt', 'Der Anbieter hat kein sub geliefert.');
	// Manche Anbieter legen Name, E-Mail oder Gruppen nur in die Userinfo.
	if (!roh.preferred_username || !roh.name || !('groups' in roh)) {
		try {
			roh = { ...(await oidc.fetchUserInfo(konfig, tokens.access_token, String(roh.sub))), ...roh };
		} catch (ursache) {
			console.error('[anmeldung] Userinfo nicht abrufbar, weiter mit dem ID-Token:', (ursache as Error).message);
		}
	}

	return {
		...ansprueche_lesen(roh),
		refresh_token: tokens.refresh_token ?? null
	};
}

export type Ansprueche = ReturnType<typeof ansprueche_lesen>;

/** Aus ID-Token oder Userinfo das, was Vink vom Benutzer braucht. */
export function ansprueche_lesen(a: Record<string, unknown>) {
	const sub = String(a.sub);
	const vorname = typeof a.given_name === 'string' ? a.given_name : null;
	return {
		sub,
		benutzername: String(a.preferred_username ?? a.email ?? sub),
		anzeigename: String(a.name ?? vorname ?? a.preferred_username ?? 'Unbekannt'),
		email: typeof a.email === 'string' && a.email ? a.email : null,
		/** Nur ein ausdrückliches `false` zählt als unbestätigt. */
		email_bestaetigt: a.email_verified !== false,
		// Eine einzelne Gruppe schicken manche Anbieter als Text statt als Liste.
		gruppen: Array.isArray(a.groups) ? a.groups.map(String) : typeof a.groups === 'string' ? [a.groups] : [],
		bild_url: bild_aus_anspruch(a.picture)
	};
}

/**
 * `picture` fehlt bei vielen Anbietern oder Konten – dann bleibt es bei
 * der Initiale oder einem eigenen Bild. Nur http(s) kommt durch, damit
 * nichts anderes (data:, javascript:) abgerufen wird.
 */
function bild_aus_anspruch(wert: unknown): string | null {
	if (typeof wert !== 'string' || wert.trim() === '') return null;
	try {
		const url = new URL(wert);
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * Legt eine Person mit diesem sub an oder frischt sie auf. Der Anbieter
 * führt Name, E-Mail und Bild; Vink hält eine Kopie für die
 * Fremdschlüssel. Wer hinein darf, entscheidet vorher lib/server/konten.ts.
 */
export async function benutzer_uebernehmen(
	ansprueche: Pick<Ansprueche, 'sub' | 'benutzername' | 'anzeigename' | 'email' | 'bild_url'>,
	verbindung: Pick<typeof db, 'insert'> = db
): Promise<Benutzer> {
	const [eintrag] = await verbindung
		.insert(benutzer)
		.values({
			oidcSub: ansprueche.sub,
			benutzername: ansprueche.benutzername,
			anzeigename: ansprueche.anzeigename,
			email: ansprueche.email,
			bildUrl: ansprueche.bild_url,
			zuletztGesehenAm: new Date()
		})
		.onConflictDoUpdate({
			target: benutzer.oidcSub,
			set: {
				benutzername: ansprueche.benutzername,
				anzeigename: ansprueche.anzeigename,
				email: ansprueche.email,
				// Auch null wird geschrieben: Entfernt der Anbieter das Bild,
				// verschwindet es hier mit der nächsten Anmeldung.
				bildUrl: ansprueche.bild_url,
				zuletztGesehenAm: new Date()
			}
		})
		.returning();

	return eintrag;
}

/** Für die Schein-Anmeldung in `npm run dev` (hooks.server.ts). */
export async function benutzer_nach_namen(name: string): Promise<Benutzer | null> {
	const [b] = await db.select().from(benutzer).where(eq(benutzer.benutzername, name)).limit(1);
	return b ?? null;
}

/* ------------------------------------------------------------------ */
/* Sitzungen                                                           */
/* ------------------------------------------------------------------ */

/**
 * In der Datenbank steht nur der SHA-256 der Sitzung, sie selbst nur im
 * Cookie. Wer die Datenbank oder eine Sicherung liest, ist damit noch
 * nicht angemeldet. Bei 244 Bit Zufall genügt ein einfacher Hash.
 */
export const sitzungs_hash = (sitzungs_id: string) => createHash('sha256').update(sitzungs_id).digest('hex');

/** Gibt es sie noch? Mit dem Hash, wie er in der Datenbank steht. */
export const sitzung_da = async (hash: string) => (await db.$count(sitzung, eq(sitzung.id, hash))) > 0;

/** `id` ist die Sitzung fürs Cookie. */
export async function sitzung_anlegen(
	benutzer_id: string,
	refresh_token: string | null = null
): Promise<{
	id: string;
	laeuft_ab_am: Date;
}> {
	const id = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '');
	const laeuft_ab_am = new Date(Date.now() + SITZUNGSDAUER_MS);
	await db
		.insert(sitzung)
		.values({ id: sitzungs_hash(id), benutzerId: benutzer_id, laeuftAbAm: laeuft_ab_am, refreshToken: refresh_token });
	return { id, laeuft_ab_am };
}

/**
 * Prueft die Sitzung und verlaengert sie, hoechstens einmal am Tag. So
 * laeuft sie erst nach 90 Tagen ohne Benutzung ab.
 */
export async function sitzung_pruefen(
	sitzungs_id: string
): Promise<{ benutzer: Benutzer; verlaengert_bis?: Date } | null> {
	const hash = sitzungs_hash(sitzungs_id);
	const treffer = await db
		.select({ sitzung, benutzer })
		.from(sitzung)
		.innerJoin(benutzer, eq(sitzung.benutzerId, benutzer.id))
		.where(eq(sitzung.id, hash))
		.limit(1);

	if (treffer.length === 0) return null;

	const eintrag = treffer[0];
	// Entfernt: lib/server/personen.ts löscht die
	// Sitzungen ohnehin, das hier sperrt auch eine, die dabei durchrutscht.
	if (eintrag.sitzung.laeuftAbAm.getTime() < Date.now() || eintrag.benutzer.entferntAm) {
		await db.delete(sitzung).where(eq(sitzung.id, hash));
		return null;
	}

	// Nicht erst ab der Hälfte: Je nach Zeitpunkt reichte eine Pause sonst nur für 45 statt 90 Tage.
	if (eintrag.sitzung.laeuftAbAm.getTime() < Date.now() + SITZUNGSDAUER_MS - 24 * 60 * 60_000) {
		const neu = new Date(Date.now() + SITZUNGSDAUER_MS);
		// Scheitert das, etwa auf voller Platte, gilt die Anmeldung trotzdem weiter.
		const ging = await db.update(sitzung).set({ laeuftAbAm: neu }).where(eq(sitzung.id, hash)).then(() => true, () => false);
		if (ging) return { benutzer: eintrag.benutzer, verlaengert_bis: neu };
	}

	return { benutzer: eintrag.benutzer };
}

/**
 * Abmelden: Sitzung löschen und ihr Refresh-Token beim
 * Anbieter widerrufen, wenn er dafür einen Endpunkt nennt. Der Widerruf
 * ist ein Versuch – ist der Anbieter nicht erreichbar, ist die Sitzung
 * trotzdem weg.
 */
export const sitzung_beenden = (sitzungs_id: string) => sitzung_beenden_hash(sitzungs_hash(sitzungs_id));

/** Dasselbe für eine Sitzung, wie sie in der Datenbank steht. */
export async function sitzung_beenden_hash(hash: string) {
	const [weg] = await db
		.delete(sitzung)
		.where(eq(sitzung.id, hash))
		.returning({ refreshToken: sitzung.refreshToken });
	sitzungen_verstummen([{ id: hash }]);
	if (!weg?.refreshToken || !anmeldung_konfig().oidc) return;
	try {
		const konfig = await hole_konfiguration();
		if (!konfig.serverMetadata().revocation_endpoint) return;
		await Promise.race([
			oidc.tokenRevocation(konfig, weg.refreshToken, { token_type_hint: 'refresh_token' }),
			new Promise((_, nein) => setTimeout(() => nein(new Error('keine Antwort nach 3 s')), 3000))
		]);
	} catch (ursache) {
		console.error('[abmelden] Refresh-Token nicht widerrufen:', (ursache as Error).message);
	}
}

/**
 * Wohin nach der Anmeldung: nur ein Pfad in Vink, nie eine fremde
 * Adresse ("//host", "/\host" wären für den Browser eine).
 */
export function weiter_lesen(wert: string | null | undefined, standard = '/'): string {
	if (!wert?.startsWith('/')) return standard;
	// So lesen, wie es der Browser täte: Aus „//x“, „/\x“ und „/<Tab>/x“ macht er einen fremden Host.
	const hier = 'http://vink.invalid';
	if (!URL.canParse(wert, hier)) return standard;
	const u = new URL(wert, hier);
	return u.origin === hier ? u.pathname + u.search + u.hash : standard;
}
