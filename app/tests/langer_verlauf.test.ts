/** Der Verlauf nach Jahren: Er kommt stückweise, und trotzdem fehlt nichts, auch wenn viel im selben Augenblick geschah. */
import { desc, ne, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { haeufigkeit } from '#lib/server/alarme';
import { db } from '#lib/server/db';
import { alarm, meldung } from '#lib/server/db/schema';
import { HOECHSTENS, ZEILEN, alarme_stueck, ist_stelle, mitteilungen_stueck, type Wo } from '#lib/server/verlauf_stueck';
import { GET } from '../src/routes/verlauf/mehr/+server';
import { load } from '../src/routes/verlauf/+page.server';
import { leeren } from './hilfe';

beforeEach(leeren);
const vor_minuten = (n: number) => new Date(Date.now() - n * 60_000);

/** `zahl` Alarme, alle zehn Minuten einer. Jeder siebte Augenblick hat drei, einer davon nur Mikrosekunden später. */
async function alarme(zahl: number, abstand = 10) {
	const zeilen = Array.from({ length: zahl }, (_, i) => ({ i, beginn: vor_minuten(i * abstand) }));
	for (let i = 0; i < zahl; i += 500)
		await db.insert(alarm).values(
			zeilen.slice(i, i + 500).map(({ i, beginn }) => ({ fingerabdruck: `f${i}`, name: `Alarm ${i}`, zustand: 'behoben', beginn: i % 7 < 3 ? vor_minuten(Math.floor(i / 7) * 7 * abstand) : beginn, ende: beginn, labels: { ort: 'Keller' }, annotationen: { summary: `Nummer ${i}` } }))
		);
	await db.execute(sql`update alarm set beginn = beginn + interval '7 microseconds' where id % 5 = 0`);
}
const mitteilungen = (zahl: number) =>
	db.insert(meldung).values(Array.from({ length: zahl }, (_, i) => ({ empfangenAm: vor_minuten(Math.floor(i / 4)), status: 'firing', gruppe: 'g', name: 'n', schwere: 'info', titel: `Titel ${i}`, text: 'Text', anzahl: 1 })));

/** So oft holen, bis nichts mehr kommt, wie die Seite beim Rollen. */
async function alle<Z>(holen: (wo?: Wo) => Promise<{ zeilen: Z[]; weiter: string | null }>) {
	const stuecke = [await holen()];
	while (stuecke.at(-1)!.weiter) stuecke.push(await holen({ vor: stuecke.at(-1)!.weiter! }));
	return stuecke;
}
const nummern = (zeilen: { id: number }[]) => zeilen.map((z) => z.id);

describe('Der Verlauf stückweise', () => {
	it('zusammen ist es alles aus 30 Tagen, neueste zuerst, jedes einmal', async () => {
		await alarme(400);
		await db.insert(alarm).values({ fingerabdruck: 'alt', name: 'Alt', zustand: 'behoben', beginn: vor_minuten(31 * 1440), labels: {}, annotationen: {} });
		const stuecke = await alle(alarme_stueck);
		expect(stuecke.map((s) => s.zeilen.length)).toEqual([60, 60, 60, 60, 60, 60, 40]);
		const ganz = await db.select({ id: alarm.id }).from(alarm).where(ne(alarm.fingerabdruck, 'alt')).orderBy(desc(alarm.beginn), desc(alarm.id));
		expect(nummern(stuecke.flatMap((s) => s.zeilen))).toEqual(nummern(ganz));
	});
	it('was früher begann und in den 30 Tagen noch lief, steht am Ende auch da', async () => {
		await alarme(70);
		const lang = (fingerabdruck: string, tage: number, ende: Date | null, zustand = 'behoben') => ({ fingerabdruck, name: fingerabdruck, zustand, beginn: vor_minuten(tage * 1440), ende, labels: {}, annotationen: {} });
		await db.insert(alarm).values([lang('Sieb überfällig', 49, vor_minuten(5)), lang('Fenster offen', 90, null, 'feuert'), lang('Längst vorbei', 60, vor_minuten(40 * 1440))]);
		const stuecke = await alle(alarme_stueck);
		expect(stuecke.map((s) => s.zeilen.length)).toEqual([60, 12]);
		expect(stuecke[1].zeilen.slice(-2).map((z) => z.name)).toEqual(['Sieb überfällig', 'Fenster offen']);
		// Und am Alarm steht „In 30 Tagen: 1-mal“ statt 0.
		expect([await haeufigkeit('Sieb überfällig'), await haeufigkeit('Fenster offen'), await haeufigkeit('Längst vorbei')]).toEqual([1, 1, 0]);
	});
	it('auch Mitteilungen, von denen vier zugleich kamen', async () => {
		await mitteilungen(150);
		const stuecke = await alle(mitteilungen_stueck);
		expect(stuecke.map((s) => s.zeilen.length)).toEqual([60, 60, 30]);
		expect(new Set(nummern(stuecke.flatMap((s) => s.zeilen))).size).toBe(150);
	});
	it('ordnet der Text wie die Datenbank, sonst fände die Seite die Naht nicht', async () => {
		await alarme(200);
		const stellen = (await alle(alarme_stueck)).flatMap((s) => s.zeilen.map((z) => z.stelle));
		expect(stellen).toEqual([...stellen].sort().reverse());
		expect(stellen.every(ist_stelle)).toBe(true);
	});
	it('holt noch einmal genau so weit, wie es schon da war', async () => {
		await alarme(400);
		const [erstes, zweites, drittes] = await alle(alarme_stueck);
		const noch_einmal = await alarme_stueck({ vor: erstes.weiter!, bis: drittes.weiter });
		expect(noch_einmal).toEqual({ zeilen: [...zweites.zeilen, ...drittes.zeilen], weiter: drittes.weiter });
	});
	it('für die Suche alles, aber nie unbegrenzt viel auf einmal', async () => {
		await alarme(HOECHSTENS + ZEILEN + 100, 5);
		const { weiter } = await alarme_stueck();
		const rest = await alarme_stueck({ vor: weiter!, bis: null });
		expect(rest.zeilen).toHaveLength(HOECHSTENS);
		const letzte = await alarme_stueck({ vor: rest.weiter!, bis: null });
		expect([letzte.zeilen.length, letzte.weiter]).toEqual([100, null]);
	});
	it('die Seite bringt nur das erste mit, den Streifen darüber ganz', async () => {
		await alarme(200);
		const laden = (suche = '') => load({ url: new URL(`https://vink.example.org/verlauf${suche}`), depends: () => {}, locals: {} } as never) as Promise<{ alarme: unknown[]; mitteilungen: unknown[]; weiter: string | null; je_tag: Record<string, number> }>;
		const s = await laden();
		expect(s.weiter).toBe((await alarme_stueck()).weiter);
		expect([s.alarme.length, s.mitteilungen.length, Object.values(s.je_tag).reduce((a, b) => a + b, 0)]).toEqual([60, 0, 200]);
		await mitteilungen(3);
		const m = await laden('?ansicht=mitteilungen');
		expect([m.alarme.length, m.mitteilungen.length, m.weiter]).toEqual([0, 3, null]);
	});
	it('unterwegs geht es nur mit einer gültigen Stelle weiter', async () => {
		await alarme(130);
		await mitteilungen(70);
		const holen = async (o: Record<string, string>) => GET({ url: new URL(`https://vink.example.org/verlauf/mehr?${new URLSearchParams(o)}`) } as never) as Promise<Response>;
		const vor = (await alarme_stueck()).weiter!;
		expect(await (await holen({ ansicht: 'alarme', vor })).json()).toEqual(await alarme_stueck({ vor }));
		expect(await (await holen({ ansicht: 'alarme', vor, bis: '' })).json()).toEqual(await alarme_stueck({ vor, bis: null }));
		const dort = (await mitteilungen_stueck()).weiter!;
		expect(await (await holen({ ansicht: 'mitteilungen', vor: dort })).json()).toEqual(await mitteilungen_stueck({ vor: dort }));
		for (const falsch of [{}, { vor: '2026-12-01' }, { vor: vor.replace(/^\d{4}-\d\d/, '2026-13') }, { vor, bis: "x' or 1=1" }]) await expect(holen(falsch as Record<string, string>), JSON.stringify(falsch)).rejects.toMatchObject({ status: 400 });
	});
});
