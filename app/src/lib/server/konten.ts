/**
 * Wer ein Konto bekommt: das erste beim leeren Start (/einrichten),
 * weitere über Einladungen (/einladung/[token]) und, wenn eingerichtet,
 * über OIDC (OIDC_ANMELDUNG, OIDC_GRUPPEN, OIDC_EMAILS).
 *
 * Das erste Konto legt nur an, wer die Sperre `ERSTES_KONTO` hält und
 * dabei eine leere Tabelle sieht. Zwei gleichzeitige Versuche beim
 * Einrichten ergeben so genau ein Konto, der zweite wird abgewiesen.
 */
import { count, eq, sql } from 'drizzle-orm';
import { db } from './db';
import { benutzer, type Benutzer } from './db/schema';
import { anmeldung_konfig, type OidcKonfig } from './anmeldung_konfig';
import { AnmeldeFehler } from './anmeldefehler';
import { benutzer_uebernehmen, type Ansprueche } from './auth';
import { einladung_einloesen, einladung_lesen, EINLADUNG_TEXTE } from './einladung';
import { benutzername_mangel, benutzername_vergeben, passwort_hashen, passwort_mangel } from './passwort';

/** Schlüssel der Advisory-Sperre ums Anlegen von Konten ("vink"). */
const ERSTES_KONTO = 0x76696e6b;

/** Eine Meldung für die Person vor dem Formular. */
export class KontoFehler extends Error {
	constructor(
		message: string,
		readonly feld?: 'anzeigename' | 'benutzername' | 'passwort'
	) {
		super(message);
		this.name = 'KontoFehler';
	}
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const sperren = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(${ERSTES_KONTO})`);
const anzahl = async (v: Pick<typeof db, 'select'>) => (await v.select({ n: count() }).from(benutzer))[0].n;

export async function ist_leer(): Promise<boolean> {
	return (await anzahl(db)) === 0;
}

const EINGERICHTET = 'Vink ist schon eingerichtet. Bitte anmelden.';

export type NeuesKonto = { anzeigename: string; benutzername: string; passwort: string };

function konto_pruefen(k: NeuesKonto): NeuesKonto {
	const anzeigename = k.anzeigename.trim();
	const benutzername = k.benutzername.trim();
	if (!anzeigename) throw new KontoFehler('Bitte einen Namen eintragen.', 'anzeigename');
	if (anzeigename.length > 60) throw new KontoFehler('Der Name ist zu lang.', 'anzeigename');
	const mangel_name = benutzername_mangel(benutzername);
	if (mangel_name) throw new KontoFehler(mangel_name, 'benutzername');
	const mangel = passwort_mangel(k.passwort);
	if (mangel) throw new KontoFehler(mangel, 'passwort');
	return { anzeigename, benutzername, passwort: k.passwort };
}

/** Postgres meldet einen doppelten Eintrag im eindeutigen Index mit 23505. */
const doppelt = (f: unknown) =>
	(f as { code?: string })?.code === '23505' || (f as { cause?: { code?: string } })?.cause?.code === '23505';

async function lokal_einfuegen(tx: Tx, k: NeuesKonto, hash: string): Promise<Benutzer> {
	if (await benutzername_vergeben(k.benutzername, tx)) {
		throw new KontoFehler('Diesen Benutzernamen gibt es schon.', 'benutzername');
	}
	try {
		const [b] = await tx
			.insert(benutzer)
			.values({
				benutzername: k.benutzername,
				anzeigename: k.anzeigename,
				passwortHash: hash,
				zuletztGesehenAm: new Date()
			})
			.returning();
		return b;
	} catch (f) {
		if (doppelt(f)) throw new KontoFehler('Diesen Benutzernamen gibt es schon.', 'benutzername');
		throw f;
	}
}

/** /einrichten mit lokalen Konten: das erste Konto. */
export async function erstes_konto_anlegen(eingabe: NeuesKonto): Promise<Benutzer> {
	if (!anmeldung_konfig().lokal) throw new KontoFehler('Lokale Konten sind ausgeschaltet (LOKALE_KONTEN).');
	const k = konto_pruefen(eingabe);
	// Vor dem Rechnen: Sonst hielte diese Seite den Server beschäftigt, auch wenn sie längst nicht mehr gilt.
	if (!(await ist_leer())) throw new KontoFehler(EINGERICHTET);
	const hash = await passwort_hashen(k.passwort);
	return db.transaction(async (tx) => {
		await sperren(tx);
		if ((await anzahl(tx)) > 0) throw new KontoFehler(EINGERICHTET);
		return lokal_einfuegen(tx, k, hash);
	});
}

/** /einladung/[token] mit lokalen Konten. */
export async function konto_mit_einladung(token: string, eingabe: NeuesKonto): Promise<Benutzer> {
	if (!anmeldung_konfig().lokal) throw new KontoFehler('Lokale Konten sind ausgeschaltet (LOKALE_KONTEN).');
	const { stand } = await einladung_lesen(token);
	if (stand !== 'gueltig') throw new KontoFehler(EINLADUNG_TEXTE[stand]);
	const k = konto_pruefen(eingabe);
	const hash = await passwort_hashen(k.passwort);
	return db.transaction(async (tx) => {
		const b = await lokal_einfuegen(tx, k, hash);
		// Gleichzeitig eingelöst oder gerade abgelaufen: alles zurück.
		if (!(await einladung_einloesen(tx, token, b.id))) throw new KontoFehler(EINLADUNG_TEXTE.benutzt);
		return b;
	});
}

/* ------------------------------------------------------------------ */
/* OIDC                                                                */
/* ------------------------------------------------------------------ */

/** Darf diese Person über OIDC ein neues Konto anlegen, ohne Einladung? */
export function oidc_darf_anlegen(k: Pick<OidcKonfig, 'anmeldung' | 'gruppen' | 'emails'>, a: Ansprueche): boolean {
	if (k.gruppen.length === 0 && k.emails.length === 0) return k.anmeldung === 'alle';
	if (k.gruppen.some((g) => a.gruppen.includes(g))) return true;
	const email = a.email?.toLowerCase();
	if (email && a.email_bestaetigt) {
		return k.emails.some((e) => (e.startsWith('@') ? email.endsWith(e) : email === e));
	}
	return false;
}

/**
 * Nach dem Rückruf vom Anbieter: Wer schon ein Konto mit diesem sub hat,
 * darf immer. Sonst legt eine Einladung, ein leeres Vink oder die Regel
 * aus OIDC_ANMELDUNG/OIDC_GRUPPEN/OIDC_EMAILS ein Konto an. Wirft
 * `AnmeldeFehler('verboten' | 'einladung')`.
 */
export async function oidc_zulassen(a: Ansprueche, einladung_token: string | null = null): Promise<Benutzer> {
	const [vorhanden] = await db
		.select({ id: benutzer.id, entfernt: benutzer.entferntAm })
		.from(benutzer)
		.where(eq(benutzer.oidcSub, a.sub))
		.limit(1);
	if (vorhanden && !vorhanden.entfernt) return benutzer_uebernehmen(a);
	if (vorhanden) {
		// Entfernt. Auch OIDC_ANMELDUNG=alle lässt sie
		// nicht wieder herein; nur eine Einladung nimmt sie wieder auf.
		if (!einladung_token) {
			throw new AnmeldeFehler('entfernt', `${a.benutzername} wurde entfernt.`);
		}
		return db.transaction(async (tx) => {
			// Erst einlösen: Gehörte sie da schon wieder dazu, gälte auch eine Einladung, die sie sich selbst ausgestellt hat.
			if (!(await einladung_einloesen(tx, einladung_token, vorhanden.id))) {
				throw new AnmeldeFehler('einladung', `Einladung für ${a.benutzername} gilt nicht mehr.`);
			}
			await tx.update(benutzer).set({ entferntAm: null }).where(eq(benutzer.id, vorhanden.id));
			return benutzer_uebernehmen(a, tx);
		});
	}

	const k = anmeldung_konfig().oidc;
	return db.transaction(async (tx) => {
		await sperren(tx);
		if (einladung_token) {
			const b = await benutzer_uebernehmen(a, tx);
			if (!(await einladung_einloesen(tx, einladung_token, b.id))) {
				throw new AnmeldeFehler('einladung', `Einladung für ${a.benutzername} gilt nicht mehr.`);
			}
			return b;
		}
		if ((await anzahl(tx)) === 0 || (k && oidc_darf_anlegen(k, a))) return benutzer_uebernehmen(a, tx);
		throw new AnmeldeFehler(
			'verboten',
			`${a.benutzername} (${a.email ?? 'ohne E-Mail'}, Gruppen: ${a.gruppen.join(', ') || 'keine'}) hat kein Konto und keine Einladung.`
		);
	});
}
