/**
 * Einladungen (Einstellungen › Personen): ein Link /einladung/<token>,
 * sieben Tage gültig und einmal einlösbar. Gespeichert ist nur der
 * SHA-256 des Tokens, wie bei den Schlüsseln; im Klartext
 * sieht man ihn einmal beim Anlegen.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from './db';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { benutzer, einladung, type Einladung } from './db/schema';

export const EINLADUNG_TAGE = 7;
const MUSTER = /^[A-Za-z0-9_-]{32}$/;

/**
 * Bedingung: Wer den Link erzeugt hat, gehört noch dazu. Beim Entfernen wird
 * zwar alles Offene gelöscht, aber eine Anfrage, die da schon an der
 * Anmeldung vorbei war, kann danach noch einen anlegen.
 */
export const urheber_dabei = (von: AnyPgColumn) => sql`not exists (select 1 from benutzer u where u.id = ${von} and u.entfernt_am is not null)`;

export const token_hash = (token: string) => createHash('sha256').update(token).digest('hex');
export const ist_token = (t: string) => MUSTER.test(t);

export async function einladung_anlegen(von: string, jetzt = new Date()) {
	const token = randomBytes(24).toString('base64url');
	const bis = new Date(jetzt.getTime() + EINLADUNG_TAGE * 24 * 60 * 60 * 1000);
	const [e] = await db
		.insert(einladung)
		.values({ tokenHash: token_hash(token), angelegtVon: von, angelegtAm: jetzt, laeuftAbAm: bis })
		.returning({ id: einladung.id });
	return { id: e.id, token, bis };
}

/** Noch nicht eingelöst und nicht abgelaufen, älteste zuerst. */
export async function einladungen_offen() {
	return db
		.select({
			id: einladung.id,
			angelegtAm: einladung.angelegtAm,
			laeuftAbAm: einladung.laeuftAbAm,
			von: benutzer.anzeigename
		})
		.from(einladung)
		.leftJoin(benutzer, eq(einladung.angelegtVon, benutzer.id))
		.where(and(isNull(einladung.eingeloestAm), gt(einladung.laeuftAbAm, new Date())))
		.orderBy(asc(einladung.angelegtAm));
}

/** Jede angemeldete Person darf jede offene Einladung zurückziehen. */
export async function einladung_widerrufen(id: string): Promise<boolean> {
	const weg = await db
		.delete(einladung)
		.where(and(eq(einladung.id, id), isNull(einladung.eingeloestAm)))
		.returning({ id: einladung.id });
	return weg.length > 0;
}

export type EinladungsStand = 'gueltig' | 'benutzt' | 'abgelaufen' | 'unbekannt';

export async function einladung_lesen(
	token: string,
	verbindung: Pick<typeof db, 'select'> = db
): Promise<{ stand: EinladungsStand; einladung?: Einladung }> {
	if (!ist_token(token)) return { stand: 'unbekannt' };
	const [e] = await verbindung.select().from(einladung).where(and(eq(einladung.tokenHash, token_hash(token)), urheber_dabei(einladung.angelegtVon))).limit(1);
	if (!e) return { stand: 'unbekannt' };
	if (e.eingeloestAm) return { stand: 'benutzt', einladung: e };
	if (e.laeuftAbAm.getTime() <= Date.now()) return { stand: 'abgelaufen', einladung: e };
	return { stand: 'gueltig', einladung: e };
}

export const EINLADUNG_TEXTE: Record<Exclude<EinladungsStand, 'gueltig'>, string> = {
	benutzt: 'Diese Einladung wurde schon benutzt. Um eine neue bitten.',
	abgelaufen: 'Diese Einladung ist abgelaufen. Um eine neue bitten.',
	unbekannt: 'Diese Einladung gibt es nicht (mehr). Vielleicht wurde sie zurückgezogen.'
};

/**
 * Löst eine Einladung für `benutzer_id` ein, in einem Schritt: Nur eine
 * offene, nicht abgelaufene Einladung wird markiert. Gibt `false`
 * zurück, wenn es sie so nicht (mehr) gibt – dann muss die Transaktion
 * zurückrollen.
 */
export async function einladung_einloesen(
	verbindung: Pick<typeof db, 'update'>,
	token: string,
	benutzer_id: string
): Promise<boolean> {
	if (!ist_token(token)) return false;
	const treffer = await verbindung
		.update(einladung)
		.set({ eingeloestVon: benutzer_id, eingeloestAm: new Date() })
		.where(
			and(
				eq(einladung.tokenHash, token_hash(token)),
				isNull(einladung.eingeloestAm),
				gt(einladung.laeuftAbAm, sql`now()`),
				urheber_dabei(einladung.angelegtVon)
			)
		)
		.returning({ id: einladung.id });
	return treffer.length > 0;
}
