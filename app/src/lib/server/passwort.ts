/**
 * Lokale Konten: Passwörter mit Argon2id und eine Bremse gegen Raten.
 *
 * - Argon2id mit den Mindestwerten von OWASP (19 MiB, zwei Durchläufe,
 *   ein Faden), 16 Byte Zufallssalz, gespeichert im PHC-Format
 *   (`$argon2id$v=19$m=19456,t=2,p=1$…`). Steigen die Werte später, gelten
 *   alte Hashes weiter; die Parameter stehen in jedem Hash.
 * - Ein unbekannter Name kostet so viel Zeit wie ein falsches Passwort
 *   (Vergleich gegen einen festen Hash), sonst verriete die Antwortzeit,
 *   welche Namen es gibt.
 * - Fehlversuche zählt der Server im Speicher, je Benutzername und je
 *   Adresse. Nach fünf (je Adresse zwanzig) ist 15 Minuten Pause, jede
 *   weitere Sperre dauert doppelt so lang. Ein Neustart setzt das zurück;
 *   für einen Haushalt oder ein kleines Team genügt das.
 */
import { randomBytes } from 'node:crypto';
import { argon2Verify, argon2id } from 'hash-wasm';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { absender } from './absender';
import { db } from './db';
import { benutzer, type Benutzer } from './db/schema';

export const MINDESTLAENGE = 10;
/** Mehr nimmt Argon2 zwar an, aber niemand tippt das; schützt vor Riesenanfragen. */
export const HOECHSTLAENGE = 1024;

export async function passwort_hashen(passwort: string): Promise<string> {
	return argon2id({
		password: passwort.normalize('NFC'),
		salt: randomBytes(16),
		parallelism: 1,
		iterations: 2,
		memorySize: 19456,
		hashLength: 32,
		outputType: 'encoded'
	});
}

export async function passwort_pruefen(passwort: string, hash: string): Promise<boolean> {
	try {
		return await argon2Verify({ password: passwort.normalize('NFC'), hash });
	} catch {
		return false;
	}
}

/** Was an einem neuen Passwort nicht passt, sonst `null`. */
export function passwort_mangel(passwort: string): string | null {
	if (passwort.length < MINDESTLAENGE) return `Das Passwort braucht mindestens ${MINDESTLAENGE} Zeichen.`;
	if (passwort.length > HOECHSTLAENGE) return 'Das Passwort ist zu lang.';
	return null;
}

let blindhash: Promise<string> | undefined;
/** Fester Hash für unbekannte Namen, einmal je Prozess erzeugt. */
const blind = () => (blindhash ??= passwort_hashen(randomBytes(18).toString('base64')));

/* ------------------------------------------------------------------ */
/* Bremse                                                              */
/* ------------------------------------------------------------------ */

type Zaehler = { fehl: number; gesperrt_bis: number; stufe: number; zuletzt: number };

export const SPERRE_MS = 15 * 60 * 1000;
/** Je Name und Absender. */
const GRENZE_NAME = 5;
const GRENZE_ADRESSE = 20;
/** Je Name von überall. Weit höher: Sonst sperrte, wer nur den Namen kennt, die Person mit fünf Versuchen auch zu Hause aus. */
const GRENZE_UEBERALL = 50;
/** So lange ohne Fehlversuch, dann ist alles vergessen. */
const VERGESSEN_MS = 24 * 60 * 60 * 1000;
/** Wer mit immer neuen Namen oder Adressen kommt, soll nicht den Speicher füllen. Dann geht der älteste Zähler, nie alle auf einmal. */
const HOECHSTENS = 10_000;
/** Länger ist kein Benutzername. Die Bremse merkt sich jeden, und ohne Grenze wären das ein paar Megabyte je Anfrage. */
const NAME_HOECHSTENS = 200;

const zaehler = new Map<string, Zaehler>();

/** Getrennt gezählt: Wer von außen Passwörter rät, soll nicht die sperren, die drinnen ihres ändern wollen. */
const k_anmelden = (name: string) => `name:${name.trim().toLowerCase()}`;
const k_eigenes = (name: string) => `eigenes:${name.trim().toLowerCase()}`;

/** Nach einem neu gesetzten Passwort gilt keine Sperre mehr für den Namen. */
export function bremse_freigeben(name: string) {
	for (const k of [...zaehler.keys()]) if (k === k_anmelden(name) || (k.startsWith('von:') && k.endsWith(` ${k_anmelden(name)}`))) zaehler.delete(k);
	zaehler.delete(k_eigenes(name));
}

/** Für Tests. */
export function bremse_zuruecksetzen() {
	zaehler.clear();
}
export const bremse_groesse = () => zaehler.size;

function holen(schluessel: string, jetzt: number): Zaehler {
	let z = zaehler.get(schluessel);
	if (z && jetzt - z.zuletzt > VERGESSEN_MS && z.gesperrt_bis < jetzt) {
		zaehler.delete(schluessel);
		z = undefined;
	}
	z ??= { fehl: 0, gesperrt_bis: 0, stufe: 0, zuletzt: jetzt };
	// Hinten einreihen: Vorn stehen dann immer die, an denen am längsten niemand etwas versucht hat.
	zaehler.delete(schluessel);
	if (zaehler.size >= HOECHSTENS) for (const [k, x] of zaehler) if (x.gesperrt_bis < jetzt) { zaehler.delete(k); break; }
	zaehler.set(schluessel, z);
	return z;
}

/** Zählt einen Versuch als gescheitert. Zurück kommt, was ihn wieder zurücknimmt. */
function fehlversuch(schluessel: string, grenze: number, jetzt: number): () => void {
	const z = holen(schluessel, jetzt);
	const stufe = z.stufe;
	z.zuletzt = jetzt;
	z.fehl++;
	if (z.fehl < grenze) return () => void (z.fehl = Math.max(0, z.fehl - 1));
	const bis = (z.gesperrt_bis = jetzt + SPERRE_MS * 2 ** z.stufe);
	z.stufe = Math.min(z.stufe + 1, 6);
	z.fehl = 0;
	return () => {
		if (z.gesperrt_bis !== bis) return;
		z.gesperrt_bis = 0;
		z.stufe = stufe;
		z.fehl += grenze - 1;
	};
}

/** Millisekunden, die die Sperre noch dauert, oder 0. */
function gesperrt(schluessel: string, jetzt: number): number {
	const z = zaehler.get(schluessel);
	return z && z.gesperrt_bis > jetzt ? z.gesperrt_bis - jetzt : 0;
}

/** "einer Minute", "15 Minuten", "2 Stunden" – für „Bitte in … erneut versuchen“. */
export function wartezeit_text(ms: number): string {
	const min = Math.ceil(ms / 60_000);
	if (min < 90) return min === 1 ? 'einer Minute' : `${min}\u00a0Minuten`;
	return `${Math.round(min / 60)}\u00a0Stunden`;
}

/**
 * Prüft hinter der Bremse. Gesperrt wird vor dem Hash, damit eine Sperre
 * nicht auch noch Rechenzeit kostet.
 *
 * Auch gezählt wird vorher, und bei Erfolg zurückgenommen: Zählte ein
 * Versuch erst nach dem Hash, kämen hundert gleichzeitige alle an der
 * Sperre vorbei. Wirft `pruefen`, weil die Datenbank nicht antwortet, war
 * das kein falsches Passwort und zählt auch nicht.
 */
async function gebremst(
	k_name: string,
	adresse: string | null,
	jetzt: number,
	pruefen: () => Promise<boolean>
): Promise<{ ok: true } | { ok: false; warten_ms: number }> {
	const von = adresse === null ? null : absender(adresse);
	// Beim eigenen Passwort zählt nur der Name.
	const zaehlt: [string, number][] = von === null ? [[k_name, GRENZE_NAME]] : [[`von:${von} ${k_name}`, GRENZE_NAME], [k_name, GRENZE_UEBERALL], [`adresse:${von}`, GRENZE_ADRESSE]];
	const sperre = () => Math.max(...zaehlt.map(([k]) => gesperrt(k, jetzt)));
	const warten = sperre();
	if (warten > 0) return { ok: false, warten_ms: warten };
	const zurueck = zaehlt.map(([k, grenze]) => fehlversuch(k, grenze, jetzt));
	const zuruecknehmen = () => zurueck.forEach((f) => f());
	let stimmt: boolean;
	try {
		stimmt = await pruefen();
	} catch (f) {
		// Die Datenbank antwortet nicht: Das war kein falsches Passwort.
		zuruecknehmen();
		throw f;
	}
	if (!stimmt) return { ok: false, warten_ms: sperre() };
	zuruecknehmen();
	for (const [k] of zaehlt) if (k.endsWith(k_name)) zaehler.delete(k);
	return { ok: true };
}

/** Das eigene Passwort noch einmal abfragen, etwa vor dem Ändern: gebremst wie beim Anmelden. */
export const eigenes_passwort_pruefen = (benutzername: string, passwort: string, hash: string, jetzt = Date.now()) =>
	gebremst(k_eigenes(benutzername), null, jetzt, () => passwort_pruefen(passwort.slice(0, HOECHSTLAENGE), hash));

export type AnmeldeErgebnis =
	| { ok: true; benutzer: Benutzer }
	| { ok: false; grund: 'falsch' }
	| { ok: false; grund: 'gesperrt'; warten_ms: number };

/** Benutzername und Passwort prüfen. */
export async function lokal_anmelden(
	name: string,
	passwort: string,
	adresse: string,
	jetzt = Date.now()
): Promise<AnmeldeErgebnis> {
	const n = name.trim().toLowerCase();
	if (n.length > NAME_HOECHSTENS) return { ok: false, grund: 'falsch' };
	let b: Benutzer | undefined;
	const r = await gebremst(k_anmelden(n), adresse, jetzt, async () => {
		if (n && passwort.length <= HOECHSTLAENGE) {
			[b] = await db
				.select()
				.from(benutzer)
				.where(
					and(
						sql`lower(${benutzer.benutzername}) = ${n}`,
						isNotNull(benutzer.passwortHash),
						// Entfernt: wie ein unbekannter Name.
						isNull(benutzer.entferntAm)
					)
				)
				.limit(1);
		}
		const stimmt = await passwort_pruefen(passwort.slice(0, HOECHSTLAENGE), b?.passwortHash ?? (await blind()));
		return b !== undefined && stimmt;
	});
	if (!r.ok) return r.warten_ms > 0 ? { ok: false, grund: 'gesperrt', warten_ms: r.warten_ms } : { ok: false, grund: 'falsch' };
	await db.update(benutzer).set({ zuletztGesehenAm: new Date(jetzt) }).where(eq(benutzer.id, b!.id));
	return { ok: true, benutzer: b! };
}

/** Benutzernamen lokaler Konten: Buchstaben, Ziffern, Punkt, Strich. */
export function benutzername_mangel(name: string): string | null {
	if (!/^[\p{L}\p{N}._-]{2,40}$/u.test(name)) {
		return 'Der Benutzername braucht 2 bis 40 Zeichen: Buchstaben, Ziffern, Punkt, Binde- oder Unterstrich.';
	}
	return null;
}

/** Ist der Name schon von einem lokalen Konto belegt? */
export async function benutzername_vergeben(
	name: string,
	verbindung: Pick<typeof db, 'select'> = db
): Promise<boolean> {
	const [b] = await verbindung
		.select({ id: benutzer.id })
		.from(benutzer)
		.where(and(sql`lower(${benutzer.benutzername}) = ${name.toLowerCase()}`, isNotNull(benutzer.passwortHash)))
		.limit(1);
	return !!b;
}
