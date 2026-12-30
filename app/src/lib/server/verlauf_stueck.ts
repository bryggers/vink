/**
 * Die Seite „Verlauf“ stückweise, neueste zuerst: Alarme und Mitteilungen der letzten 30 Tage. Der Rest kommt beim Rollen
 * nach, für eine Suche alles auf einmal (lib/nachschub.svelte.ts).
 */
import { and, desc, gte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Stueck } from '#lib/nachschub';
import { db } from './db';
import { alarm, meldung } from './db/schema';

export const TAGE = 30;
/** So viele Zeilen kommen auf einmal, und so viele höchstens, wenn der ganze Rest gefragt ist. */
export const ZEILEN = 60;
export const HOECHSTENS = 2000;

/** Zeit und Nummer einer Zeile als Text, der sich ordnen lässt. Bis auf die Mikrosekunde: Gerundet fiele an der Naht eine heraus. */
const stelle = (zeit: PgColumn, id: PgColumn) => sql<string>`to_char(${zeit} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || lpad(${id}::text, 10, '0')`;
export const ist_stelle = (s: string | null): s is string => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z_\d{10}$/.test(s ?? '') && !Number.isNaN(Date.parse(s!.split('_')[0]));
const dort = (s: string) => {
	const [zeit, id] = s.split('_');
	return sql`(${zeit}::timestamptz, ${id}::bigint)`;
};

/** `vor`: hinter welcher Stelle es weitergeht. `bis`: alles bis dorthin, `null`: bis zum Ende. */
export type Wo = { vor?: string; bis?: string | null };

/** `noch`: was außerdem dazugehört, obwohl es früher begann. */
async function stueck<Z extends { stelle: string }>({ vor, bis }: Wo, zeit: PgColumn, id: PgColumn, noch: (ab: Date) => SQL | undefined, lesen: (wo: SQL | undefined, zahl: number) => Promise<Z[]>): Promise<Stueck<Z>> {
	const zahl = bis === undefined ? ZEILEN : HOECHSTENS;
	const ab = new Date(Date.now() - TAGE * 86_400_000);
	const zeilen = await lesen(and(or(gte(zeit, ab), noch(ab)), vor ? sql`(${zeit}, ${id}) < ${dort(vor)}` : undefined, bis ? sql`(${zeit}, ${id}) >= ${dort(bis)}` : undefined), zahl + 1);
	return zeilen.length > zahl ? { zeilen: zeilen.slice(0, zahl), weiter: zeilen[zahl - 1].stelle } : { zeilen, weiter: bis ?? null };
}

export const alarme_stueck = (wo: Wo = {}) =>
	// Eine Aufgabe aus Pleje ist oft länger überfällig: Was in den 30 Tagen noch lief, steht auch da.
	stueck(wo, alarm.beginn, alarm.id, (ab) => or(ne(alarm.zustand, 'behoben'), gte(alarm.ende, ab)), async (filter, zahl) => {
		const { id, name, schwere, zustand, beginn, ende, labels, annotationen } = alarm;
		const zeilen = await db
			.select({ id, name, schwere, zustand, beginn, ende, labels, annotationen, stelle: stelle(beginn, id) })
			.from(alarm)
			.where(filter)
			.orderBy(desc(beginn), desc(id))
			.limit(zahl);
		return zeilen.map((a) => ({ ...a, beginn: a.beginn.toISOString(), ende: a.ende?.toISOString() ?? null }));
	});

export const mitteilungen_stueck = (wo: Wo = {}) =>
	stueck(wo, meldung.empfangenAm, meldung.id, () => undefined, async (filter, zahl) => {
		const { id, empfangenAm, schwere, titel, text, zugestellt, ersatz, still, stumm } = meldung;
		const zeilen = await db
			.select({ id, empfangenAm, schwere, titel, text, zugestellt, ersatz, still, stumm, stelle: stelle(empfangenAm, id) })
			.from(meldung)
			.where(filter)
			.orderBy(desc(empfangenAm), desc(id))
			.limit(zahl);
		return zeilen.map((m) => ({ ...m, empfangenAm: m.empfangenAm.toISOString() }));
	});

export type AlarmZeile = Awaited<ReturnType<typeof alarme_stueck>>['zeilen'][number];
export type MitteilungZeile = Awaited<ReturnType<typeof mitteilungen_stueck>>['zeilen'][number];
