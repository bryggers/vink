/**
 * Ein Tipp geschieht einmal, auch wenn er zweimal ankommt (lib/server/auftraege.ts):
 * gleichzeitig, nach „Rückgängig“, nach einem Neustart.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { aktive, aufraeumen } from '#lib/server/alarme';
import { sitzungs_hash } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { auftrag, benutzer, sitzung } from '#lib/server/db/schema';
import { stand_lesen, stand_uebernehmen } from '#lib/server/eingang';
import { stummschaltungen } from '#lib/server/stummschaltungen';
import { handle } from '../src/hooks.server';
import { actions as aktiv_aktionen } from '../src/routes/aktiv/+page.server';
import { actions as stumm_aktionen } from '../src/routes/stumm/+page.server';
import { leeren } from './hilfe';

let getan: number;
beforeEach(async () => {
	await leeren();
	vi.restoreAllMocks();
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
	const [b] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning();
	await db.insert(sitzung).values({ id: sitzungs_hash('s1'), benutzerId: b.id, laeuftAbAm: new Date(Date.now() + 80 * 86400_000) });
	getan = 0;
});

type Aktion = (e: { request: Request; locals: object }) => Promise<unknown>;
const zaehlt: Aktion = async () => ({ mal: ++getan });

/** Ein Tipp, so wie ihn der Hook bekommt. */
async function tippen(id: string | null, tun: Aktion = zaehlt, felder: Record<string, string> = {}, cookie: string | undefined = 's1', pfad = '/aktiv?/stumm') {
	const body = new FormData();
	for (const [k, v] of Object.entries(felder)) body.set(k, v);
	const url = new URL(pfad, 'https://vink.test');
	const event = {
		url,
		request: new Request(url, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true', ...(id === null ? {} : { 'x-vink-auftrag': id }) } }),
		cookies: { get: () => cookie, set: () => {}, delete: () => {} },
		locals: {}
	};
	const resolve = async (e: typeof event) => Response.json({ type: 'success', status: 200, data: await tun(e) }, { headers: { 'x-eigen': 'ja' } });
	const r = await (handle as unknown as (x: object) => Promise<Response>)({ event, resolve });
	return { status: r.status, text: await r.text(), vink: stand_da(r) };
}
const stand_da = (r: Response) => / \d+$/.test(r.headers.get('x-vink-stand') ?? '');
const daten = (r: { text: string }) => JSON.parse(r.text).data;

describe('Kommt derselbe Tipp zweimal an', () => {
	it.each([['nacheinander', false], ['zugleich', true]])('geschieht er einmal, und beide bekommen dieselbe Antwort: %s', async (_, zugleich) => {
		const id = randomUUID();
		const beide = zugleich ? await Promise.all([tippen(id), tippen(id)]) : [await tippen(id), await tippen(id)];
		expect(beide.map(daten)).toEqual([{ mal: 1 }, { mal: 1 }]);
		expect(beide.map((r) => [r.status, r.vink])).toEqual([[200, true], [200, true]]);
		// Der nächste Tipp ist ein eigener.
		expect(daten(await tippen(randomUUID()))).toEqual({ mal: 2 });
	});

	it('ging Vink mittendrin aus, tut es nichts und behauptet nichts', async () => {
		const id = randomUUID();
		await db.insert(auftrag).values({ id });
		expect(await tippen(id)).toEqual({ status: 503, text: '', vink: true });
		expect(getan).toBe(0);
	});

	it('gilt er, auch wenn Vink sich die Antwort nicht merken kann', async () => {
		vi.spyOn(db, 'update').mockImplementationOnce(() => ({ set: () => ({ where: () => Promise.reject(new Error('Connection terminated')) }) }) as never);
		const id = randomUUID();
		expect(daten(await tippen(id))).toEqual({ mal: 1 });
		// Die Wiederholung weiß es dann nicht, tut es aber auch nicht noch einmal.
		expect((await tippen(id)).status).toBe(503);
		expect(getan).toBe(1);
	});

	it('bleibt nach „Rückgängig“ laut, was er stummgeschaltet hatte', async () => {
		await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'Brand' } }] }));
		const [a] = await aktive();
		const wisch = [randomUUID(), aktiv_aktionen.stumm as unknown as Aktion, { id: String(a.id), dauer: '1h' }] as const;
		const laufen = async () => (await stummschaltungen()).filter((s) => s.status.state === 'active').length;
		const { stumm_id, bis } = daten(await tippen(...wisch));
		expect(await laufen()).toBe(1);
		await tippen(randomUUID(), aktiv_aktionen.aufheben as unknown as Aktion, { id: stumm_id, bis });
		expect(await laufen()).toBe(0);
		expect(daten(await tippen(...wisch))).toEqual({ stumm_id, bis });
		expect([await laufen(), (await aktive())[0].unterdrueckt]).toEqual([0, false]);
	});

	it('ist eine Wartung einmal geplant', async () => {
		const in_h = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
		const plan = [randomUUID(), stumm_aktionen.planen as unknown as Aktion, { anlass: 'Stromausfall', ab: in_h(1), bis: in_h(2), alle: '1', kritisch: '1' }] as const;
		const [eine, andere] = (await Promise.all([tippen(...plan), tippen(...plan)])).map(daten);
		expect(andere).toEqual(eine);
		expect((await stummschaltungen()).map((s) => s.id)).toEqual([eine.ids]);
	});
});

it('ohne Kennung oder mit einer unmöglichen geschieht, was ankommt', async () => {
	for (const id of [null, null, 'x', 'x']) await tippen(id);
	expect([getan, await db.select().from(auftrag)]).toEqual([4, []]);
});

it('wer nicht angemeldet ist, hinterlässt nichts, auch nicht auf der Anmeldeseite', async () => {
	expect((await tippen(randomUUID(), zaehlt, {}, 'fremd')).status).toBe(401);
	expect(getan).toBe(0);
	expect(daten(await tippen(randomUUID(), zaehlt, {}, 'fremd', '/anmelden?/lokal'))).toEqual({ mal: 1 });
	expect(await db.select().from(auftrag)).toEqual([]);
});

it('bleibt einen Tag gemerkt', async () => {
	const [alt, neu] = [randomUUID(), randomUUID()];
	for (const id of [alt, neu]) await tippen(id);
	await db.update(auftrag).set({ angelegtAm: new Date(Date.now() - 25 * 3600_000) }).where(eq(auftrag.id, alt));
	await aufraeumen();
	expect((await db.select().from(auftrag)).map((z) => z.id)).toEqual([neu]);
});
