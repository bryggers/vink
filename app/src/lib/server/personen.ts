/**
 * Personen verwalten (Einstellungen › Personen): entfernen und
 * zurückholen, und ein Link zum Neusetzen des Passworts eines lokalen
 * Kontos.
 *
 * Wie beim Einladen darf das jede angemeldete Person, für jede andere:
 * Vink kennt keine Verwaltung, alle sehen dieselben Alarme.
 *
 * Entfernen löscht die Person nicht, `benutzer.entfernt_am` wird gesetzt.
 * Weg sind Sitzungen (Refresh-Tokens werden beim Anbieter widerrufen),
 * Mitteilungen auf ihren Geräten und alle offenen Links, die sie kennen
 * kann: der zum eigenen Passwort, Einladungen und Passwort-Links, die sie
 * für andere erzeugt hat. Sonst käme sie damit wieder herein. Anmelden
 * geht danach weder mit Passwort (passwort.ts) noch über OIDC (konten.ts);
 * eine Einladung oder „Zurückholen“ nimmt sie wieder auf. Schlüssel für
 * Programme gehören der Instanz und bleiben.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { db } from './db';
import { benutzer, einladung, passwortLink, pushAnmeldung, sitzung, type Benutzer } from './db/schema';
import { anmeldung_konfig } from './anmeldung_konfig';
import { sitzung_beenden_hash } from './auth';
import { urheber_dabei } from './einladung';
import { sitzungen_verstummen } from './live';
import { bremse_freigeben, passwort_hashen, passwort_mangel } from './passwort';

export class PersonFehler extends Error {
	constructor(
		message: string,
		readonly status: 400 | 404 = 400
	) {
		super(message);
		this.name = 'PersonFehler';
	}
}

async function person(id: string): Promise<Benutzer> {
	const [b] = await db.select().from(benutzer).where(eq(benutzer.id, id)).limit(1);
	if (!b) throw new PersonFehler('Diese Person gibt es nicht mehr.', 404);
	return b;
}

/**
 * Macht aus einem Benutzernamen den Namen, der auch unter Einstellungen ›
 * Personen steht. In einer Stummschaltung steht der Benutzername, dort lesen
 * ihn auch Alertmanager und Programme. Was keiner Person gehört, bleibt stehen,
 * etwa „Home Assistant“, und auch ein Benutzername, den zwei tragen (lokal und
 * über OIDC geht das): Dann ist nicht klar, wer es war.
 */
export async function anzeigenamen(): Promise<(benutzername: string) => string> {
	const namen = new Map<string, string | null>();
	for (const p of await db.select({ benutzername: benutzer.benutzername, anzeigename: benutzer.anzeigename }).from(benutzer)) {
		const da = namen.get(p.benutzername);
		namen.set(p.benutzername, da === undefined || da === p.anzeigename ? p.anzeigename : null);
	}
	return (b) => namen.get(b) ?? b;
}

/* ------------------------------------------------------------------ */
/* Entfernen und zurückholen                                           */
/* ------------------------------------------------------------------ */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Sperrt beide Zeilen, immer in derselben Reihenfolge, und sieht nach, ob
 * `von` noch dazugehört: Bei zwei Personen, die sich im selben Moment
 * gegenseitig entfernen, wartet eine und sieht dann, dass sie es nicht mehr
 * tut. Kommt in jeder Transaktion zuerst, vor den Links der Person: Sonst
 * wartet einer auf den anderen.
 */
async function beide_sperren(tx: Tx, id: string, von: string): Promise<Benutzer> {
	const beide = await tx.select().from(benutzer).where(inArray(benutzer.id, [id, von])).orderBy(asc(benutzer.id)).for('update');
	const b = beide.find((x) => x.id === id);
	if (!b) throw new PersonFehler('Diese Person gibt es nicht mehr.', 404);
	if (beide.find((x) => x.id === von)?.entferntAm !== null) throw new PersonFehler('Du gehörst selbst nicht mehr dazu.');
	return b;
}

/**
 * Entfernt `id`. Sich selbst entfernt man nicht (sonst stünde man
 * womöglich allein ausgesperrt da), und wer selbst schon entfernt ist,
 * entfernt niemanden mehr. So bleibt immer mindestens eine Person übrig.
 */
export async function person_entfernen(id: string, von: string, jetzt = new Date()): Promise<Benutzer> {
	if (id === von) throw new PersonFehler('Sich selbst kann man nicht entfernen.');
	const { b, sitzungen } = await db.transaction(async (tx) => {
		const b = await beide_sperren(tx, id, von);
		if (b.entferntAm) return { b, sitzungen: null };

		await tx.update(benutzer).set({ entferntAm: jetzt }).where(eq(benutzer.id, id));
		await tx.delete(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, id));
		await tx.delete(passwortLink).where(or(eq(passwortLink.benutzerId, id), and(eq(passwortLink.angelegtVon, id), isNull(passwortLink.eingeloestAm))));
		await tx.delete(einladung).where(and(eq(einladung.angelegtVon, id), isNull(einladung.eingeloestAm)));
		return { b, sitzungen: await tx.select({ id: sitzung.id }).from(sitzung).where(eq(sitzung.benutzerId, id)) };
	});
	if (!sitzungen) return b;
	sitzungen_verstummen(sitzungen);
	// Einzeln beenden, damit die Refresh-Tokens beim Anbieter widerrufen
	// werden. Schon vorher sperrt `sitzung_pruefen()` jede Sitzung einer
	// entfernten Person, auch wenn hier etwas schiefgeht.
	for (const s of sitzungen) await sitzung_beenden_hash(s.id);
	console.log(`[personen] ${b.benutzername} entfernt (${sitzungen.length} Sitzung(en) beendet).`);
	return { ...b, entferntAm: jetzt };
}

export async function person_zurueckholen(id: string, von: string): Promise<Benutzer> {
	const b = await db.transaction(async (tx) => {
		const b = await beide_sperren(tx, id, von);
		if (b.entferntAm) await tx.update(benutzer).set({ entferntAm: null }).where(eq(benutzer.id, id));
		return b;
	});
	if (!b.entferntAm) return b;
	console.log(`[personen] ${b.benutzername} zurückgeholt.`);
	return { ...b, entferntAm: null };
}

/* ------------------------------------------------------------------ */
/* Link zum neuen Passwort                                             */
/* ------------------------------------------------------------------ */

export const PASSWORT_LINK_STUNDEN = 24;
const MUSTER = /^[A-Za-z0-9_-]{32}$/;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Für ein lokales Konto einer anderen Person. Ein neuer Link ersetzt
 * einen noch offenen älteren: Es gilt immer nur der zuletzt erzeugte.
 */
export async function passwort_link_anlegen(fuer: string, von: string, jetzt = new Date()) {
	if (fuer === von) throw new PersonFehler('Das eigene Passwort änderst du unter Einstellungen › Profil.');
	const b = await person(fuer);
	if (b.entferntAm) throw new PersonFehler(`${b.anzeigename} ist entfernt.`);
	if (!b.passwortHash) throw new PersonFehler(`${b.anzeigename} meldet sich nicht mit Passwort an.`);

	const token = randomBytes(24).toString('base64url');
	const bis = new Date(jetzt.getTime() + PASSWORT_LINK_STUNDEN * 60 * 60 * 1000);
	await db.transaction(async (tx) => {
		// Beide Zeilen braucht auch der neue Link. Ob `von` noch dazugehört, prüft er beim Öffnen.
		await tx.select({ id: benutzer.id }).from(benutzer).where(inArray(benutzer.id, [fuer, von])).orderBy(asc(benutzer.id)).for('update');
		await tx.delete(passwortLink).where(eq(passwortLink.benutzerId, fuer));
		await tx
			.insert(passwortLink)
			.values({ tokenHash: hash(token), benutzerId: fuer, angelegtVon: von, angelegtAm: jetzt, laeuftAbAm: bis });
	});
	return { token, bis, anzeigename: b.anzeigename };
}

export type LinkStand = 'gueltig' | 'benutzt' | 'abgelaufen' | 'unbekannt';

export const LINK_TEXTE: Record<Exclude<LinkStand, 'gueltig'>, string> = {
	benutzt: 'Mit diesem Link wurde das Passwort schon neu gesetzt. Für ein weiteres Mal um einen neuen Link bitten.',
	abgelaufen: 'Dieser Link ist abgelaufen. Um einen neuen bitten.',
	unbekannt: 'Diesen Link gibt es nicht mehr. Vielleicht wurde inzwischen ein neuer erzeugt.'
};

export async function passwort_link_lesen(token: string): Promise<{
	stand: LinkStand;
	person?: { anzeigename: string; benutzername: string };
	von?: string | null;
	bis?: Date;
}> {
	if (!MUSTER.test(token)) return { stand: 'unbekannt' };
	const [l] = await db
		.select({
			link: passwortLink,
			anzeigename: benutzer.anzeigename,
			benutzername: benutzer.benutzername,
			lokal: benutzer.passwortHash,
			entfernt: benutzer.entferntAm,
			von: sql<string | null>`(select anzeigename from benutzer v where v.id = ${passwortLink.angelegtVon})`
		})
		.from(passwortLink)
		.innerJoin(benutzer, eq(passwortLink.benutzerId, benutzer.id))
		.where(and(eq(passwortLink.tokenHash, hash(token)), urheber_dabei(passwortLink.angelegtVon)))
		.limit(1);
	// Ein Link meldet danach an: Sind lokale Konten inzwischen aus, gilt er nicht mehr.
	if (!l || l.entfernt || !l.lokal || !anmeldung_konfig().lokal) return { stand: 'unbekannt' };
	if (l.link.eingeloestAm) return { stand: 'benutzt' };
	if (l.link.laeuftAbAm.getTime() <= Date.now()) return { stand: 'abgelaufen' };
	return {
		stand: 'gueltig',
		person: { anzeigename: l.anzeigename, benutzername: l.benutzername },
		von: l.von,
		bis: l.link.laeuftAbAm
	};
}

/**
 * Setzt das neue Passwort und löst den Link ein, in einem Schritt. Alle
 * Sitzungen der Person enden (wer das Passwort vergessen hat, weiß nicht,
 * wer es sonst noch kennt); die Seite meldet sie danach auf diesem Gerät
 * neu an. Wirft `PersonFehler`, wenn der Link nicht (mehr) gilt.
 */
export async function passwort_neu_setzen(token: string, passwort: string, endpunkt = ''): Promise<Benutzer> {
	if (!MUSTER.test(token)) throw new PersonFehler(LINK_TEXTE.unbekannt, 404);
	const mangel = passwort_mangel(passwort);
	if (mangel) throw new PersonFehler(mangel);
	// Vor dem Rechnen: Sonst hielten erfundene Links den Server beschäftigt.
	const { stand } = await passwort_link_lesen(token);
	if (stand !== 'gueltig') throw new PersonFehler(LINK_TEXTE[stand], stand === 'unbekannt' ? 404 : 400);
	const neu = await passwort_hashen(passwort);

	let weg: { id: string }[] = [];
	const b = await db.transaction(async (tx) => {
		await tx.select({ id: benutzer.id }).from(benutzer).where(inArray(benutzer.id, tx.select({ id: passwortLink.benutzerId }).from(passwortLink).where(eq(passwortLink.tokenHash, hash(token))))).for('update');
		const [l] = await tx
			.update(passwortLink)
			.set({ eingeloestAm: new Date() })
			.where(
				and(
					eq(passwortLink.tokenHash, hash(token)),
					isNull(passwortLink.eingeloestAm),
					gt(passwortLink.laeuftAbAm, sql`now()`),
					urheber_dabei(passwortLink.angelegtVon)
				)
			)
			.returning({ benutzerId: passwortLink.benutzerId });
		if (!l) return null;
		const [p] = await tx
			.update(benutzer)
			.set({ passwortHash: neu })
			.where(and(eq(benutzer.id, l.benutzerId), isNull(benutzer.entferntAm), isNotNull(benutzer.passwortHash)))
			.returning();
		// Inzwischen entfernt: Den Link nicht verbrauchen, alles zurück.
		if (!p) throw new PersonFehler(LINK_TEXTE.unbekannt, 404);
		weg = await tx.delete(sitzung).where(eq(sitzung.benutzerId, p.id)).returning({ id: sitzung.id });
		await tx.delete(pushAnmeldung).where(and(eq(pushAnmeldung.benutzerId, p.id), ne(pushAnmeldung.endpunkt, endpunkt)));
		return p;
	});
	if (!b) {
		const { stand } = await passwort_link_lesen(token);
		throw new PersonFehler(stand === 'gueltig' ? LINK_TEXTE.abgelaufen : LINK_TEXTE[stand]);
	}
	sitzungen_verstummen(weg);
	// Wer sich vorher ausgesperrt hat, soll nicht noch warten müssen.
	bremse_freigeben(b.benutzername);
	console.log(`[personen] ${b.benutzername} hat das Passwort über einen Link neu gesetzt.`);
	return b;
}
