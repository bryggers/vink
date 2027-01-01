/**
 * Schlüssel für Absender und Programme: `Authorization: Bearer vink_…`.
 * Im Klartext erscheint einer genau einmal, beim Anlegen; gespeichert ist
 * der SHA-256 (bei 192 Bit Zufall genügt das). Ein Schlüssel öffnet keine
 * Seite, nur `/eingang` und `/api/` (hooks.server.ts).
 *
 * - `melden`: Alarme schicken (`/eingang`, `PUT /api/v1/alarme`) und
 *   `GET /api/v1/info`, damit sich der Schlüssel prüfen lässt.
 * - `lesen`: nur `GET` unter `/api/v1/`, dazu `/metrics`.
 * - `haushalt`: beides und alles Weitere unter `/api/v1/`, bei Home
 *   Assistant auf die einzelnen Freigaben beschränkt.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { EINGANG_SCHLUESSEL } from '$app/env/private';
import { freigaben_stand, type Freigabe, type Freigaben } from '#lib/freigaben';
import { KLOPFEN_MS } from '#lib/nachbar';
import { ist_uuid } from '#lib/uuid';
import { beenden } from './alarme';
import { db } from './db';
import { alarm, apiSchluessel, benutzer, instanz, verbindung, verbund } from './db/schema';
import { verbindungen_vergessen } from './verbindungen';
import { EingabeFehler, inzwischen_anders } from './fehler';
import { stroeme_schliessen } from './live';
import { speicherbar } from './text';

export const BEREICHE = ['melden', 'lesen', 'haushalt'] as const;
export type SchluesselBereich = (typeof BEREICHE)[number];
export const ist_bereich = (w: unknown): w is SchluesselBereich => BEREICHE.includes(w as SchluesselBereich);
/** Dazu der vom Anklopfen (klopfen.ts): Er taugt nur dazu, sich zu verbinden (hooks.server.ts), und endet nach fünf Minuten. */
export type Bereich = SchluesselBereich | 'klopfen';

const MUSTER = /^vink_[A-Za-z0-9_-]{32}$/;
/** Mehr braucht kein Haushalt; schützt vor einem Skript, das endlos welche anlegt. */
export const HOECHSTENS = 30;

const hash = (klartext: string) => createHash('sha256').update(klartext).digest('hex');

/** Die Datenbank selbst oder eine Transaktion darin. */
export type Tx = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete' | 'execute' | '$count'>;

/** Nummer der Advisory-Sperre um den Verbund („verb“). */
const VERBUND = 0x76657262;

/**
 * Die Verbindung zu Pleje und die Schlüssel dazu ändern sich nur zusammen und
 * nacheinander. Sonst übersieht „Trennen“ ein Pleje, das sich im selben Moment
 * anmeldet, und es behält einen Schlüssel zu einer Verbindung, die es nicht
 * gibt. Die Sperre kommt in der Transaktion zuerst, und bis zu deren Ende
 * fragt niemand Pleje: Sonst wartet einer auf den anderen.
 */
export const verbund_sperren = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(${VERBUND})`);

export async function schluessel_anlegen(o: { name: string; bereich: Bereich; freigaben?: Freigaben; von?: string | null; fuer?: string | null }, tx: Tx = db) {
	const name = speicherbar(o.name).replace(/\s+/g, ' ').trim();
	if (!name || name.length > 60) throw new EingabeFehler('Bitte einen Namen mit höchstens 60 Zeichen angeben.');
	if (!o.fuer && (await tx.$count(apiSchluessel)) >= HOECHSTENS) {
		throw new EingabeFehler(`Mehr als ${HOECHSTENS} Schlüssel gehen nicht. Bitte erst einen widerrufen.`);
	}
	const klartext = `vink_${randomBytes(24).toString('base64url')}`;
	const [z] = await tx
		.insert(apiSchluessel)
		.values({
			name,
			hash: hash(klartext),
			anfang: klartext.slice(0, 9),
			bereich: o.bereich,
			freigaben: o.freigaben,
			fuer: o.fuer ?? null,
			angelegtVon: o.von ?? null,
			// `now()` ist der Beginn der Transaktion: Nach Warten auf die Sperre sähe der Schlüssel älter aus als einer von vorhin.
			angelegtAm: sql`clock_timestamp()`
		})
		.returning({ id: apiSchluessel.id });
	return { id: z.id, klartext };
}

export async function schluessel_liste() {
	return db
		.select({
			id: apiSchluessel.id,
			name: apiSchluessel.name,
			anfang: apiSchluessel.anfang,
			bereich: apiSchluessel.bereich,
			freigaben: apiSchluessel.freigaben,
			fuer: apiSchluessel.fuer,
			von: benutzer.anzeigename,
			angelegtAm: apiSchluessel.angelegtAm,
			zuletztBenutztAm: apiSchluessel.zuletztBenutztAm
		})
		.from(apiSchluessel)
		.leftJoin(benutzer, eq(apiSchluessel.angelegtVon, benutzer.id))
		.where(ne(apiSchluessel.bereich, 'klopfen'))
		.orderBy(desc(apiSchluessel.angelegtAm));
}

// Ein früher von Home Assistant eingerichteter Webhook ist nur an seiner Adresse zu erkennen.
// Erst beim Umstellen eines vollen Schlüssels kann ihn jemand ausdrücklich zuordnen.
const ohne_zuordnung = and(
	eq(verbindung.dienst, 'ersatz'),
	isNull(verbindung.ersatzSchluessel),
	sql`${verbindung.url} = (select ${verbund.ersatzUrl} from ${verbund} where ${verbund.app} = 'home_assistant')`
);
export const ersatz_ohne_zuordnung = async () => (await db.$count(verbindung, ohne_zuordnung)) > 0;

export async function freigaben_sichern(id: string, vorher: string, freigaben: Freigaben, zuordnen = false) {
	if (!ist_uuid(id)) throw new EingabeFehler('Ungültige Kennung.');
	const ersatz_geaendert = await db.transaction(async (tx) => {
		const [s] = await tx.select().from(apiSchluessel).where(eq(apiSchluessel.id, id)).for('update');
		if (!s) throw new EingabeFehler('Diesen Schlüssel gibt es nicht mehr.', 404);
		if (s.bereich !== 'haushalt' || s.fuer) throw new EingabeFehler('Für diesen Schlüssel gibt es keine Freigaben.', 403);
		if (freigaben_stand(s.freigaben) !== vorher) throw inzwischen_anders();
		await tx.update(apiSchluessel).set({ freigaben }).where(eq(apiSchluessel.id, id));
		if (s.freigaben === null) {
			const [alt] = await tx.select({ dienst: verbindung.dienst }).from(verbindung).where(ohne_zuordnung).for('update');
			if (!!alt !== zuordnen) throw inzwischen_anders();
			if (alt) await tx.update(verbindung).set({ ersatzSchluessel: id }).where(ohne_zuordnung);
		}
		if (freigaben.ersatzweg) return zuordnen;
		const weg = await tx.delete(verbindung).where(eq(verbindung.ersatzSchluessel, id)).returning({ dienst: verbindung.dienst });
		return weg.length > 0;
	});
	stroeme_schliessen(absender_kennung(id));
	if (ersatz_geaendert) verbindungen_vergessen('ersatz');
}

/** Zwischen Einlass und Öffnen des Stroms können sich die Freigaben geändert haben. */
export async function strom_erlaubt(s: Treffer) {
	const [jetzt] = await db.select({ freigaben: apiSchluessel.freigaben }).from(apiSchluessel).where(eq(apiSchluessel.id, s.id));
	return !!jetzt && freigaben_stand(jetzt.freigaben) === freigaben_stand(s.freigaben ?? null);
}

export const darf = (s: Treffer | undefined, was: Freigabe) => s?.freigaben == null || s.freigaben[was] === true;

export function verlangen(s: Treffer | undefined, was: Freigabe) {
	if (!darf(s, was)) throw new EingabeFehler('Diese Aktion ist für den Schlüssel nicht freigegeben.', 403);
}

export const absender_kennung = (schluessel_id: string) => `schluessel:${schluessel_id}`;

/** Löscht Schlüssel und gibt zurück, welche es waren. Für sie gilt danach `verstummen()`, nach dem Ende der Transaktion. */
const weg = async (welche: SQL | undefined, tx: Tx) => (await tx.delete(apiSchluessel).where(welche).returning({ id: apiSchluessel.id })).map((s) => s.id);

/** Schlüssel sind gelöscht: Wer damit gerade zuhört, hört nichts mehr. Was ihr Absender noch feuern ließ, endet still: Es käme nie mehr eine Entwarnung. */
export async function verstummen(ids: string[]) {
	for (const id of ids) {
		stroeme_schliessen(absender_kennung(id));
		await beenden(eq(alarm.absender, absender_kennung(id)), { still: true });
	}
}

/** Der Schlüssel vom Anklopfen hat ausgedient. Unter derselben Sperre, unter der Pleje sich einträgt: Danach kommt es damit nicht mehr herein. */
export const klopfschluessel_verwerfen = (id: string) =>
	db.transaction(async (tx) => {
		await verbund_sperren(tx);
		await weg(eq(apiSchluessel.id, id), tx);
	});
/** Beim Start: Was von einem Anklopfen übrig ist. Wer klopfte, weiß davon nichts mehr. */
export const klopfschluessel_loeschen = () => weg(eq(apiSchluessel.bereich, 'klopfen'), db);

export async function schluessel_widerrufen(id: string): Promise<boolean> {
	if (!ist_uuid(id)) return false;
	const ids = await weg(eq(apiSchluessel.id, id), db);
	// Mit dem Schlüssel löscht die Datenbank auch seinen Ersatzweg.
	if (ids.length) verbindungen_vergessen('ersatz');
	await verstummen(ids);
	return ids.length > 0;
}

export const schluessel_da = async (id: string, tx: Tx = db) => (await tx.$count(apiSchluessel, eq(apiSchluessel.id, id))) > 0;

/*
 * Schlüssel, die der Verbund einer App ausgestellt hat (`fuer`). Kurz kann es
 * mehrere geben: Vink meldet sich bei Pleje an und gibt einen mit, und im
 * selben Moment holt sich Pleje selbst einen. Welchen es behält, erfährt Vink
 * erst, wenn es ihn benutzt. Deshalb endet hier nie einer, den die App noch
 * halten könnte:
 *
 * - Hat sie `id` angenommen, enden die älteren (`aeltere_loeschen`).
 * - Benutzt sie einen, enden die davor, außer denen von eben.
 * - Was seit einem Tag stumm ist, während ein anderer benutzt wird, endet
 *   beim täglichen Aufräumen.
 */
const fuer_widerrufen = async (welche: SQL | undefined) => verstummen(await weg(welche, db));

/** Beim Trennen und Ablösen: alle, die diese App hat, bis auf `ausser`. Danach `verstummen()`. */
export const schluessel_fuer_loeschen = (fuer: string, tx: Tx, ausser?: string) => weg(and(eq(apiSchluessel.fuer, fuer), ausser ? sql`${apiSchluessel.id} <> ${ausser}` : undefined), tx);

/** Genau diesen. Danach `verstummen()`. */
export const schluessel_loeschen = (id: string, tx: Tx) => weg(eq(apiSchluessel.id, id), tx);

/** Verglichen wird in der Datenbank: Als `Date` verlöre der Zeitpunkt die Mikrosekunden. */
const aelter_als = (id: string) => sql`${apiSchluessel.angelegtAm} < (select s.angelegt_am from api_schluessel s where s.id = ${id})`;

/** Die App hat `id` angenommen: Was davor kam, hält sie nicht mehr. Danach `verstummen()`. */
export const aeltere_loeschen = (fuer: string, id: string, tx: Tx) => weg(and(eq(apiSchluessel.fuer, fuer), aelter_als(id)), tx);

/** Täglich (verbund.ts): was neben einem benutzten liegen geblieben ist. */
export const verbund_schluessel_aufraeumen = () =>
	fuer_widerrufen(
		and(
			isNotNull(apiSchluessel.fuer),
			sql`coalesce(${apiSchluessel.zuletztBenutztAm}, ${apiSchluessel.angelegtAm}) < (select max(s.zuletzt_benutzt_am) from api_schluessel s where s.fuer = ${apiSchluessel.fuer}) - interval '1 day'`
		)
	);

/*
 * Womit meldet sich der verbundene Alertmanager? Bewiesen ist es, wenn ein Alarm damit ankam, der zugleich in seiner Liste stand (eingang.ts).
 * Erst wenn das von einem feststeht, kann ein anderer Schlüssel zu jemand anderem gehören. Nach einem Wechsel des Schlüssels beweist es der neue
 * mit dem nächsten Alarm, nach einem Wechsel des Alertmanagers beginnt es von vorn.
 */
export async function am_schluessel(): Promise<string[]> {
	const da = await db.select({ id: apiSchluessel.id }).from(apiSchluessel).where(eq(apiSchluessel.alertmanager, true));
	const [i] = await db.select({ fester: instanz.festerIstAm }).from(instanz);
	return [...da.map((s) => s.id), ...(i?.fester ? [FESTER] : [])].map(absender_kennung);
}
export async function am_schluessel_merken(absender: string): Promise<void> {
	const id = absender.slice(absender_kennung('').length);
	if (id === FESTER) await db.insert(instanz).values({ id: 1, festerIstAm: true }).onConflictDoUpdate({ target: instanz.id, set: { festerIstAm: true } });
	else if (ist_uuid(id)) await db.update(apiSchluessel).set({ alertmanager: true }).where(eq(apiSchluessel.id, id));
}
export async function am_schluessel_vergessen(): Promise<void> {
	await db.update(instanz).set({ festerIstAm: false });
	await db.update(apiSchluessel).set({ alertmanager: false }).where(eq(apiSchluessel.alertmanager, true));
}

export type Treffer = { id: string; name: string; bereich: Bereich; fuer: string | null; freigaben?: Freigaben | null };

function gleich(a: string, b: string) {
	const x = Buffer.from(hash(a));
	const y = Buffer.from(hash(b));
	return timingSafeEqual(x, y);
}

/** Der feste Schlüssel aus der Umgebung heißt überall so. */
export const FESTER = 'umgebung';

/**
 * Gilt der Schlüssel? Vermerkt höchstens einmal je Minute, wann er zuletzt
 * benutzt wurde. `probe`: Die andere App fragt nur nach, ob er gilt, bevor
 * sie ihn speichert; das heißt noch nicht, dass sie ihn behält.
 */
export async function schluessel_aufloesen(klartext: string, { probe = false } = {}): Promise<Treffer | null> {
	if (EINGANG_SCHLUESSEL && gleich(klartext, EINGANG_SCHLUESSEL)) return { id: FESTER, name: 'EINGANG_SCHLUESSEL', bereich: 'melden', fuer: null };
	if (!MUSTER.test(klartext)) return null;
	const [s] = await db.select().from(apiSchluessel).where(eq(apiSchluessel.hash, hash(klartext)));
	if (!s) return null;
	if (s.bereich === 'klopfen') return Date.now() - s.angelegtAm.getTime() < KLOPFEN_MS ? { id: s.id, name: s.name, bereich: 'klopfen', fuer: s.fuer } : null;
	if (Date.now() - (s.zuletztBenutztAm?.getTime() ?? 0) > 60_000) {
		await db.update(apiSchluessel).set({ zuletztBenutztAm: new Date() }).where(eq(apiSchluessel.id, s.id));
		if (s.fuer && !probe) await fuer_widerrufen(and(eq(apiSchluessel.fuer, s.fuer), aelter_als(s.id), sql`${apiSchluessel.angelegtAm} < now() - interval '2 minutes'`));
	}
	return { id: s.id, name: s.name, bereich: ist_bereich(s.bereich) ? s.bereich : 'lesen', fuer: s.fuer, freigaben: s.freigaben };
}

/** Der Schlüssel aus `Authorization: Bearer …`, sonst `null`. */
export const aus_kopfzeile = (kopf: string | null) => kopf?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
