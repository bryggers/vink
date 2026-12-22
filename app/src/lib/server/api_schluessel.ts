/**
 * Schlüssel für Absender und Programme: `Authorization: Bearer vink_…`.
 * Im Klartext erscheint einer genau einmal, beim Anlegen; gespeichert ist
 * der SHA-256 (bei 192 Bit Zufall genügt das). Ein Schlüssel öffnet keine
 * Seite, nur `/eingang` und `/api/` (hooks.server.ts).
 *
 * - `melden`: Alarme schicken (`/eingang`, `PUT /api/v1/alarme`) und
 *   `GET /api/v1/info`, damit sich der Schlüssel prüfen lässt.
 * - `lesen`: nur `GET` unter `/api/v1/`, dazu `/metrics`.
 * - `haushalt`: beides und alles Weitere unter `/api/v1/`, etwa für die
 *   Integration in Home Assistant.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { EINGANG_SCHLUESSEL } from '$app/env/private';
import { ist_uuid } from '#lib/uuid';
import { beenden } from './alarme';
import { db } from './db';
import { alarm, apiSchluessel, benutzer } from './db/schema';
import { EingabeFehler } from './fehler';

export const BEREICHE = ['melden', 'lesen', 'haushalt'] as const;
export type SchluesselBereich = (typeof BEREICHE)[number];
export const ist_bereich = (w: unknown): w is SchluesselBereich => BEREICHE.includes(w as SchluesselBereich);

const MUSTER = /^vink_[A-Za-z0-9_-]{32}$/;
/** Mehr braucht kein Haushalt; schützt vor einem Skript, das endlos welche anlegt. */
export const HOECHSTENS = 30;

const hash = (klartext: string) => createHash('sha256').update(klartext).digest('hex');

export async function schluessel_anlegen(o: { name: string; bereich: SchluesselBereich; von?: string | null; fuer?: string | null }) {
	const name = o.name.replace(/\s+/g, ' ').trim();
	if (!name || name.length > 60) throw new EingabeFehler('Bitte einen Namen mit höchstens 60 Zeichen angeben.');
	if (!o.fuer && (await db.$count(apiSchluessel)) >= HOECHSTENS) {
		throw new EingabeFehler(`Mehr als ${HOECHSTENS} Schlüssel gehen nicht. Bitte erst einen widerrufen.`);
	}
	const klartext = `vink_${randomBytes(24).toString('base64url')}`;
	const [z] = await db
		.insert(apiSchluessel)
		.values({ name, hash: hash(klartext), anfang: klartext.slice(0, 9), bereich: o.bereich, fuer: o.fuer ?? null, angelegtVon: o.von ?? null })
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
			fuer: apiSchluessel.fuer,
			von: benutzer.anzeigename,
			angelegtAm: apiSchluessel.angelegtAm,
			zuletztBenutztAm: apiSchluessel.zuletztBenutztAm
		})
		.from(apiSchluessel)
		.leftJoin(benutzer, eq(apiSchluessel.angelegtVon, benutzer.id))
		.orderBy(desc(apiSchluessel.angelegtAm));
}

export const absender_kennung = (schluessel_id: string) => `schluessel:${schluessel_id}`;

/** Widerruft einen Schlüssel. Was sein Absender noch feuern ließ, endet still: Es käme nie mehr eine Entwarnung. */
export async function schluessel_widerrufen(id: string): Promise<boolean> {
	if (!ist_uuid(id)) return false;
	const weg = await db.delete(apiSchluessel).where(eq(apiSchluessel.id, id)).returning({ id: apiSchluessel.id });
	if (weg.length === 0) return false;
	await beenden(eq(alarm.absender, absender_kennung(id)));
	return true;
}

/** Schlüssel, die der Verbund einer App ausgestellt hat, bis auf `ausser`. */
export async function schluessel_fuer_loeschen(fuer: string, ausser?: string) {
	const alte = await db.select({ id: apiSchluessel.id }).from(apiSchluessel).where(eq(apiSchluessel.fuer, fuer));
	for (const s of alte) if (s.id !== ausser) await schluessel_widerrufen(s.id);
}

export type Treffer = { id: string; name: string; bereich: SchluesselBereich; fuer: string | null };

function gleich(a: string, b: string) {
	const x = Buffer.from(hash(a));
	const y = Buffer.from(hash(b));
	return timingSafeEqual(x, y);
}

/** Der feste Schlüssel aus der Umgebung heißt überall so. */
export const FESTER = 'umgebung';

/** Gilt der Schlüssel? Vermerkt höchstens einmal je Minute, wann er zuletzt benutzt wurde. */
export async function schluessel_aufloesen(klartext: string): Promise<Treffer | null> {
	if (EINGANG_SCHLUESSEL && gleich(klartext, EINGANG_SCHLUESSEL)) return { id: FESTER, name: 'EINGANG_SCHLUESSEL', bereich: 'melden', fuer: null };
	if (!MUSTER.test(klartext)) return null;
	const [s] = await db.select().from(apiSchluessel).where(eq(apiSchluessel.hash, hash(klartext)));
	if (!s) return null;
	if (Date.now() - (s.zuletztBenutztAm?.getTime() ?? 0) > 60_000) {
		await db.update(apiSchluessel).set({ zuletztBenutztAm: new Date() }).where(eq(apiSchluessel.id, s.id));
	}
	return { id: s.id, name: s.name, bereich: ist_bereich(s.bereich) ? s.bereich : 'lesen', fuer: s.fuer };
}

/** Der Schlüssel aus `Authorization: Bearer …`, sonst `null`. */
export const aus_kopfzeile = (kopf: string | null) => kopf?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
