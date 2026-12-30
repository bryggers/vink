/**
 * Name, E-Mail und Bild vom OIDC-Anbieter, täglich abgeglichen.
 *
 * 1. Der Server holt das Bild und legt die Bytes in `benutzer_bild`.
 *    Vink liefert es selbst unter /benutzerbild/[id] aus.
 * 2. Einmal am Tag (beim ersten Seitenaufruf nach 24 h, im Hintergrund)
 *    holt Vink per Refresh-Token die Userinfo und gleicht Name, E-Mail
 *    und Bild ab. Ein neues Bild beim Anbieter ist spätestens am nächsten
 *    Tag da, ohne neue Anmeldung. Ohne Refresh-Token (kein
 *    offline_access) bleibt es beim Stand der letzten Anmeldung.
 *
 * Nur für Personen mit `oidc_sub` und nur, wenn OIDC eingerichtet ist.
 * Ein selbst hochgeladenes Bild (`benutzer_bild.eigen`) bleibt immer
 * stehen. Nichts hier wirft nach außen: Ein Abgleich, der scheitert,
 * darf keine Seite kaputt machen. Er steht dann im Log und wird
 * frühestens nach einer Stunde wiederholt.
 */
import * as oidc from 'openid-client';
import { and, desc, eq, gt, isNotNull, isNull, lt } from 'drizzle-orm';
import { db } from './db';
import { benutzer, benutzerBild, sitzung } from './db/schema';
import type { Benutzer } from './db/schema';
import { beim_anbieter, hole_konfiguration, nennt_die_person } from './anbieter';
import { ansprueche_lesen } from './auth';
import { bild_abrufen, hoechstens_lesen } from './bild_abruf';
import { anmeldung_konfig } from './anmeldung_konfig';
import { sitzungen_verstummen } from './live';

export const ABGLEICH_ABSTAND_MS = 24 * 60 * 60 * 1000;
/** Nach einem gescheiterten Abgleich so lange warten. */
export const WIEDERHOLUNG_MS = 60 * 60 * 1000;
const HOECHSTGROESSE = 5 * 1024 * 1024;
const ERLAUBTE_TYPEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Laufende Abgleiche je Benutzer, damit parallele Aufrufe nicht doppelt holen. */
const laufend = new Map<string, Promise<unknown>>();
/**
 * Letzter Versuch je Benutzer. Ein gelungener Abgleich setzt
 * `abgeglichen_am`, ein gescheiterter nicht – ohne diese Marke galt er
 * dann sofort wieder als fällig, und Refresh, Userinfo und Bildabruf
 * liefen pausenlos. Im Speicher genügt: Nach einem Neustart
 * gibt es einen Versuch mehr.
 */
const versucht = new Map<string, number>();

export type BildErgebnis = 'neu' | 'unveraendert' | 'entfernt' | 'fehler';

export { bild_adresse } from './benutzerbild';

/**
 * Holt das Bild hinter `url` und legt es ab. Mit `etag` fragt es nur
 * nach Änderungen (If-None-Match, 304). Ohne `url` wird ein altes Bild
 * entfernt – dann zeigt die Plakette die Initiale. Ein eigenes Bild
 * (selbst hochgeladen) wird weder geholt noch überschrieben noch gelöscht.
 */
export async function bild_holen(
	benutzer_id: string,
	url: string | null,
	abruf: typeof fetch = fetch
): Promise<BildErgebnis> {
	const [vorhanden] = await db
		.select({ etag: benutzerBild.etag, eigen: benutzerBild.eigen })
		.from(benutzerBild)
		.where(eq(benutzerBild.benutzerId, benutzer_id));
	if (vorhanden?.eigen) return 'unveraendert';

	if (!url) {
		const geloescht = await db
			.delete(benutzerBild)
			.where(and(eq(benutzerBild.benutzerId, benutzer_id), eq(benutzerBild.eigen, false)))
			.returning({ id: benutzerBild.benutzerId });
		return geloescht.length > 0 ? 'entfernt' : 'unveraendert';
	}

	try {
		const kopf: Record<string, string> = vorhanden?.etag ? { 'if-none-match': vorhanden.etag } : {};
		const antwort = await bild_abrufen(url, anmeldung_konfig().oidc?.issuer ?? null, { kopf, abruf });
		if (antwort.status === 304) return 'unveraendert';
		if (!antwort.ok) {
			console.error(`[avatar] ${url} antwortet mit HTTP ${antwort.status}.`);
			return 'fehler';
		}
		const mime = (antwort.headers.get('content-type') ?? '').split(';')[0].trim();
		if (!ERLAUBTE_TYPEN.includes(mime)) {
			console.error(`[avatar] ${url} ist kein Bild (${mime || 'ohne Typ'}).`);
			return 'fehler';
		}
		const daten = await hoechstens_lesen(antwort, HOECHSTGROESSE);
		if (!daten?.byteLength) {
			console.error(`[avatar] ${url} ${daten ? 'ist leer' : `ist größer als ${HOECHSTGROESSE / 1024 / 1024} MB`}.`);
			return 'fehler';
		}

		// Ohne ETag holt Vink das Bild jeden Tag neu (nicht jeder Anbieter
		// schickt einen). Die Adresse im Browser soll sich dann
		// nur ändern, wenn sich das Bild geändert hat – sonst lädt jedes
		// Gerät täglich ein "neues" Bild.
		const [alt] = await db
			.select({ daten: benutzerBild.daten })
			.from(benutzerBild)
			.where(eq(benutzerBild.benutzerId, benutzer_id));
		if (alt && gleich(alt.daten, daten)) return 'unveraendert';

		const etag = antwort.headers.get('etag');
		await db
			.insert(benutzerBild)
			.values({ benutzerId: benutzer_id, mime, daten, etag, geholtAm: new Date() })
			.onConflictDoUpdate({
				target: benutzerBild.benutzerId,
				set: { mime, daten, etag, geholtAm: new Date() },
				// Kam inzwischen ein eigenes Bild, bleibt es.
				setWhere: eq(benutzerBild.eigen, false)
			});
		return 'neu';
	} catch (ursache) {
		console.error(`[avatar] ${url} nicht erreichbar:`, (ursache as Error).message);
		return 'fehler';
	}
}

function gleich(a: Uint8Array, b: Uint8Array) {
	if (a.byteLength !== b.byteLength) return false;
	for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
	return true;
}

/**
 * Hat der Anbieter das Refresh-Token endgültig abgelehnt? `invalid_grant`
 * heißt: abgelaufen, widerrufen oder das Konto ist gesperrt. Ein
 * Netzfehler oder ein 5xx ist etwas anderes und wird wiederholt.
 */
function abgelehnt(ursache: unknown): boolean {
	return (ursache as { error?: unknown } | null)?.error === 'invalid_grant';
}

/**
 * Gleicht Name, E-Mail und Bild mit der Userinfo des Anbieters ab und
 * speichert ein neues Refresh-Token zurück (rotierende Token). Mit
 * `nur_bild` (direkt nach der Anmeldung, die Ansprüche sind frisch) wird
 * nur das Bild geholt.
 *
 * Welches Token: das der jüngsten noch gültigen Sitzung. Irgendeins zu
 * nehmen, ginge schief: Bei zwei Geräten verfiele das andere beim
 * Anbieter, und käme später die Zeile mit dem toten Token zuerst,
 * scheiterte der Abgleich jeden Tag. Lehnt der Anbieter ein Token ab, wird
 * es aus der Sitzung gelöscht und das nächste versucht. Scheitert die
 * Userinfo aus anderem Grund, gilt der Abgleich als gescheitert, auch
 * wenn das Bild kam: Name und E-Mail sind dann noch nicht abgeglichen.
 */
export async function abgleichen(
	b: Benutzer,
	{ nur_bild = false, abruf = fetch }: { nur_bild?: boolean; abruf?: typeof fetch } = {}
): Promise<boolean> {
	if (!b.oidcSub || !anmeldung_konfig().oidc) return true;
	let bild_url = b.bildUrl;
	let userinfo_gescheitert = false;

	if (!nur_bild) {
		const kandidaten = await db
			.select({ id: sitzung.id, refreshToken: sitzung.refreshToken })
			.from(sitzung)
			.where(
				and(
					eq(sitzung.benutzerId, b.id),
					isNotNull(sitzung.refreshToken),
					gt(sitzung.laeuftAbAm, new Date())
				)
			)
			.orderBy(desc(sitzung.laeuftAbAm));

		if (kandidaten.length === 0) {
			console.log(`[abgleich] ${b.benutzername}: kein Refresh-Token, nur das Bild wird neu geholt.`);
		}

		for (const s of kandidaten) {
			try {
				const tokens = await beim_anbieter((konfig) => oidc.refreshTokenGrant(konfig, s.refreshToken!));
				if (tokens.refresh_token && tokens.refresh_token !== s.refreshToken) {
					await db
						.update(sitzung)
						.set({ refreshToken: tokens.refresh_token })
						.where(eq(sitzung.id, s.id));
				}
				const roh = (await oidc.fetchUserInfo(await hole_konfiguration(), tokens.access_token, b.oidcSub!)) as Record<string, unknown>;
				if (!nennt_die_person(roh)) {
					console.error(`[abgleich] ${b.benutzername}: Der Anbieter nennt keinen Namen, vielleicht ist das Konto dort gesperrt. Es bleibt beim letzten Stand.`);
					break;
				}
				const a = ansprueche_lesen(roh);
				bild_url = a.bild_url;
				await db
					.update(benutzer)
					.set({ anzeigename: a.anzeigename, email: a.email, bildUrl: a.bild_url })
					.where(eq(benutzer.id, b.id));
				break;
			} catch (ursache) {
				if (abgelehnt(ursache)) {
					// Ein totes Token bleibt nicht liegen (auch nicht im Dump).
					// Die Sitzung selbst gilt weiter: `invalid_grant` kommt auch
					// bei einem bloß abgelaufenen Token, und dann soll niemand
					// rausfliegen.
					await db.update(sitzung).set({ refreshToken: null }).where(eq(sitzung.id, s.id));
					console.error(`[abgleich] ${b.benutzername}: Refresh-Token abgelehnt, aus der Sitzung entfernt.`);
					continue;
				}
				// Fällt der Anbieter aus, bleibt das gespeicherte Bild einfach stehen.
				console.error(
					`[abgleich] ${b.benutzername}: Userinfo nicht abrufbar:`,
					(ursache as Error).message
				);
				userinfo_gescheitert = true;
				break;
			}
		}
	}

	const ergebnis = await bild_holen(b.id, bild_url, abruf);
	if (ergebnis === 'fehler' || userinfo_gescheitert) return false;
	await db.update(benutzer).set({ abgeglichenAm: new Date() }).where(eq(benutzer.id, b.id));
	return true;
}

/**
 * Beim Seitenaufruf: fällig? Dann im Hintergrund, ohne die Antwort
 * aufzuhalten. Gibt den Auftrag zurück, wenn einer startet (für Tests).
 */
export function abgleich_wenn_faellig(
	b: Benutzer,
	abruf: typeof fetch = fetch
): Promise<unknown> | undefined {
	if (!b.oidcSub || !anmeldung_konfig().oidc) return;
	const jetzt = Date.now();
	const zuletzt = b.abgeglichenAm?.getTime() ?? 0;
	if (jetzt - zuletzt < ABGLEICH_ABSTAND_MS || laufend.has(b.id)) return;
	if (jetzt - (versucht.get(b.id) ?? 0) < WIEDERHOLUNG_MS) return;
	versucht.set(b.id, jetzt);
	const auftrag = abgleichen(b, { abruf })
		.catch((e) => console.error('[abgleich]', e))
		.finally(() => laufend.delete(b.id));
	laufend.set(b.id, auftrag);
	return auftrag;
}

/**
 * Abgelaufene Sitzungen löschen. `sitzung_pruefen()` räumt
 * nur auf, wenn das Cookie noch einmal kommt – es läuft aber zugleich
 * mit der Zeile ab. Ohne das hier blieben die Zeilen samt Refresh-Token
 * für immer liegen.
 */
export async function sitzungen_aufraeumen(): Promise<number> {
	const weg = await db
		.delete(sitzung)
		.where(lt(sitzung.laeuftAbAm, new Date()))
		.returning({ id: sitzung.id });
	sitzungen_verstummen(weg);
	if (weg.length > 0) console.log(`[sitzung] ${weg.length} abgelaufene Sitzung(en) gelöscht.`);
	return weg.length;
}

/*
 * Alle Benutzer, nicht nur, wer gerade Vink öffnet. Sonst würde das Bild
 * einer Person erst geholt, wenn sie selbst Vink öffnet, und die anderen
 * sähen so lange die Initiale. Vink schaut deshalb höchstens einmal pro
 * Stunde (beim nächsten Seitenaufruf irgendeiner Person) nach, wer fällig
 * ist, und gleicht diese im Hintergrund ab. Ohne Refresh-Token wird nur das Bild von der
 * gespeicherten Adresse geholt. Bei derselben Gelegenheit gehen die
 * abgelaufenen Sitzungen weg.
 */
const ALLE_ABSTAND_MS = 60 * 60 * 1000;
let alle_zuletzt = 0;

export function alle_wenn_faellig(): void {
	if (Date.now() - alle_zuletzt < ALLE_ABSTAND_MS) return;
	alle_zuletzt = Date.now();
	void (async () => {
		await sitzungen_aufraeumen();
		if (!anmeldung_konfig().oidc) return;
		for (const b of await db.select().from(benutzer).where(and(isNotNull(benutzer.oidcSub), isNull(benutzer.entferntAm)))) abgleich_wenn_faellig(b);
	})().catch((e) => console.error('[abgleich] alle:', e));
}
