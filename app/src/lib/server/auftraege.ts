/**
 * Ein Tipp geschieht einmal. Der Browser gibt jedem eine Kennung mit (lib/aktion.ts).
 * Kommt derselbe zweimal an, weil unterwegs jemand die Anfrage wiederholt, bekommt
 * auch der zweite die Antwort des ersten, und getan wird nichts mehr: weder
 * gleichzeitig noch nach einem Neustart, und auch nicht, wenn es inzwischen jemand
 * zurückgenommen hat.
 */
import { eq } from 'drizzle-orm';
import { db } from './db';
import { auftrag } from './db/schema';

type Antwort = { status: number | null; antwort: string | null; kopf?: Headers };
const laeuft = new Map<string, Promise<Antwort>>();

async function ausfuehren(id: string, tun: () => Promise<Response>): Promise<Antwort> {
	const [neu] = await db.insert(auftrag).values({ id }).onConflictDoNothing().returning({ id: auftrag.id });
	if (!neu) return (await db.select().from(auftrag).where(eq(auftrag.id, id)))[0];
	const r = await tun();
	const ergebnis = { status: r.status, antwort: await r.text() };
	// Getan ist es. Lässt es sich nicht merken, ist das kein Grund, etwas anderes zu sagen.
	await db.update(auftrag).set(ergebnis).where(eq(auftrag.id, id)).catch((f) => console.error('[auftrag] nicht gemerkt:', (f as Error).message));
	return { ...ergebnis, kopf: r.headers };
}

export async function nur_einmal(id: string, tun: () => Promise<Response>): Promise<Response> {
	const dran = laeuft.get(id) ?? ausfuehren(id, tun).finally(() => laeuft.delete(id));
	laeuft.set(id, dran);
	const { status, antwort, kopf } = await dran;
	// Ohne Antwort ging Vink mittendrin aus. Ob es geschehen ist, weiß dann niemand, und so liest es der Browser auch.
	return new Response(antwort, { status: status ?? 503, headers: kopf ?? { 'content-type': 'application/json' } });
}
