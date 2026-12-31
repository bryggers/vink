/** Eigene Bereiche (Einstellungen › Bereiche, Tabelle `bereich`). Was sie bedeuten, steht in lib/bereiche.ts. */
import { asc, eq, sql } from 'drizzle-orm';
import type { Bereich } from '#lib/bereiche';
import { db } from './db';
import { bereich } from './db/schema';
import { EingabeFehler } from './fehler';
import { speicherbar } from './text';

export async function eigene_bereiche(): Promise<Bereich[]> {
	const zeilen = await db.select().from(bereich).orderBy(asc(bereich.rang), asc(bereich.id));
	return zeilen.map((z) => ({
		schluessel: String(z.id),
		name: z.name,
		gruppen: z.gruppen,
		label: z.labelName && z.labelWert ? { name: z.labelName, wert: z.labelWert } : null
	}));
}

export type BereichEingabe = { name: string; gruppen: string[]; label: { name: string; wert: string } | null };

function pruefen(e: BereichEingabe): BereichEingabe {
	const name = speicherbar(e.name).replace(/\s+/g, ' ').trim();
	if (!name || name.length > 40) throw new EingabeFehler('Bitte einen Namen mit höchstens 40 Zeichen angeben.');
	const gruppen = [...new Set(e.gruppen.map((g) => speicherbar(g).trim()).filter(Boolean))];
	const label = e.label && (e.label.name.trim() || e.label.wert.trim()) ? { name: e.label.name.trim(), wert: speicherbar(e.label.wert).trim() } : null;
	if (label && (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(label.name) || !label.wert)) {
		throw new EingabeFehler('Ein Label braucht einen Namen (Buchstaben, Ziffern, Unterstrich) und einen Wert.');
	}
	if (gruppen.length === 0 && !label) throw new EingabeFehler('Wähle mindestens eine Gruppe oder gib ein Label mit Wert ein.');
	return { name, gruppen, label };
}

/** Eine Gruppe gehört höchstens einem Bereich: Sie wandert dorthin, wo sie zuletzt gewählt wurde. */
async function anderswo_entfernen(gruppen: string[], ausser: number) {
	for (const z of await db.select().from(bereich)) {
		if (z.id === ausser) continue;
		const rest = z.gruppen.filter((g) => !gruppen.includes(g));
		if (rest.length !== z.gruppen.length) await db.update(bereich).set({ gruppen: rest }).where(eq(bereich.id, z.id));
	}
}

let zuletzt: Promise<unknown> = Promise.resolve();
/** Ohne `id` neu, sonst geändert. Gibt die Kennung zurück. Eins nach dem anderen, damit von zwei Tipps auf „Sichern“ kein leerer Zwilling bleibt. */
export function bereich_sichern(id: number | null, eingabe: BereichEingabe): Promise<number> {
	const dran = zuletzt.then(() => sichern(id, eingabe));
	zuletzt = dran.catch(() => undefined);
	return dran;
}

async function sichern(id: number | null, eingabe: BereichEingabe): Promise<number> {
	const e = pruefen(eingabe);
	const zwilling = id === null && (await eigene_bereiche()).find((b) => b.name === e.name && b.gruppen.join('\n') === e.gruppen.join('\n') && b.label?.name === e.label?.name && b.label?.wert === e.label?.wert);
	if (zwilling) return Number(zwilling.schluessel);
	const werte = { name: e.name, gruppen: e.gruppen, labelName: e.label?.name ?? null, labelWert: e.label?.wert ?? null };
	let kennung: number;
	if (id === null) {
		const [z] = await db
			.insert(bereich)
			.values({ ...werte, rang: sql`(select coalesce(max(rang), 0) + 1 from bereich)` })
			.returning({ id: bereich.id });
		kennung = z.id;
	} else {
		const [z] = await db.update(bereich).set(werte).where(eq(bereich.id, id)).returning({ id: bereich.id });
		if (!z) throw new EingabeFehler('Diesen Bereich gibt es nicht mehr.', 404);
		kennung = z.id;
	}
	await anderswo_entfernen(e.gruppen, kennung);
	return kennung;
}

export async function bereich_loeschen(id: number): Promise<boolean> {
	return (await db.delete(bereich).where(eq(bereich.id, id)).returning({ id: bereich.id })).length > 0;
}

/** Eine Stelle nach oben oder unten, in der Reihenfolge der Liste. */
export async function bereich_verschieben(id: number, um: -1 | 1) {
	const reihenfolge = (await db.select({ id: bereich.id }).from(bereich).orderBy(asc(bereich.rang), asc(bereich.id))).map((z) => z.id);
	const i = reihenfolge.indexOf(id);
	const j = i + um;
	if (i < 0 || j < 0 || j >= reihenfolge.length) return;
	[reihenfolge[i], reihenfolge[j]] = [reihenfolge[j], reihenfolge[i]];
	for (const [rang, z] of reihenfolge.entries()) await db.update(bereich).set({ rang }).where(eq(bereich.id, z));
}
