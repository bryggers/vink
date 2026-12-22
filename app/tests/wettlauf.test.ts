/**
 * Wettläufe im Verbund: Beide Apps melden sich im selben Moment, jemand
 * trennt, während Vink sich anmeldet, eine Antwort geht verloren. Am Ende
 * muss jede Seite mit dem hineinkommen, was sie gespeichert hat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { apiSchluessel, verbund } from '#lib/server/db/schema';
import { schluessel_anlegen, schluessel_aufloesen } from '#lib/server/api_schluessel';
import { EingabeFehler } from '#lib/server/fehler';
import { bei_pleje_anmelden, pleje_annehmen, pleje_verbinden, pleje_zugang, verbund_nachholen, verbund_trennen } from '#lib/server/verbund';
import { falsches_pleje, SCHLUESSEL } from './falsches_pleje';
import { leeren } from './hilfe';

const VINK = 'https://vink.example.net';
let p: Awaited<ReturnType<typeof falsches_pleje>>;

beforeEach(async () => {
	await leeren();
	await verbund_trennen('pleje');
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.stubEnv('ORIGIN', VINK);
	p = await falsches_pleje();
});
afterEach(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	await p.zu();
});

const verbinden = () => pleje_verbinden({ url: p.url, schluessel: SCHLUESSEL, melden: true }, VINK);
const angebot = (x: Partial<Parameters<typeof pleje_annehmen>[0]> = {}) => ({ url: p.url, schluessel: SCHLUESSEL, link: null, deine_url: null, leihweise: false, brauche_schluessel: false, ersetzen: false, melden: null, ...x });
const schluessel = () => db.select().from(apiSchluessel);

/** Kommt jede Seite mit dem hinein, was sie gespeichert hat? */
async function beide() {
	const z = await pleje_zugang();
	return {
		vink_zu_pleje: z ? p.gueltig.has(z.schluessel) : 'getrennt',
		pleje_zu_vink: p.welt.vink ? (await schluessel_aufloesen(p.welt.vink.schluessel)) !== null : 'getrennt'
	};
}
const GUT = { vink_zu_pleje: true, pleje_zu_vink: true };

describe('Beide zugleich', () => {
	it('mehrmals zugleich anmelden: Der Schlüssel, den Pleje zuletzt bekam, gilt', async () => {
		await verbinden();
		await Promise.all([1, 2, 3].map(() => bei_pleje_anmelden()));
		expect(await beide()).toEqual(GUT);
		expect((await schluessel()).length).toBe(1);
	});

	it('Pleje meldet sich selbst, während Vink bei ihm anklopft: Sein neuer Schlüssel bleibt', async () => {
		p.welt.unterwegs = async () => {
			p.gueltig.add('pleje_zweiter');
			p.gueltig.delete(SCHLUESSEL);
			await pleje_annehmen(angebot({ schluessel: 'pleje_zweiter' }), VINK);
		};
		expect(await verbinden()).toEqual({ gegenseitig: true });
		expect(await beide()).toEqual(GUT);
	});
});

describe('Trennen', () => {
	it('während Vink sich anmeldet: Die Verbindung kommt nicht wieder, und Pleje behält keinen toten Schlüssel', async () => {
		p.welt.unterwegs = () => verbund_trennen('pleje');
		expect(await verbinden()).toEqual({ gegenseitig: false, grund: 'Pleje wurde inzwischen getrennt.' });
		expect(await beide()).toEqual({ vink_zu_pleje: 'getrennt', pleje_zu_vink: 'getrennt' });
		expect(await schluessel()).toEqual([]);
	});

	it('während jemand mit einem Schlüssel anklopft: Der gilt nicht mehr, die Verbindung kommt nicht wieder', async () => {
		const { id } = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
		await db.delete(apiSchluessel).where(eq(apiSchluessel.id, id));
		await expect(pleje_annehmen(angebot(), VINK, id)).rejects.toMatchObject({ status: 409, message: 'Die Verbindung wurde inzwischen getrennt.' });
		expect(await pleje_zugang()).toBeNull();
	});
});

describe('Trennen, während sich eine Seite anmeldet: am Ende beide oder keiner', () => {
	const GETRENNT = { vink_zu_pleje: 'getrennt', pleje_zu_vink: 'getrennt' };
	/** Was das echte Pleje tut, wenn jemand dort Vink einträgt: sich melden und behalten, was gilt. */
	async function pleje_meldet_sich() {
		const { klartext } = await schluessel_anlegen({ name: 'Von Hand', bereich: 'haushalt' });
		p.gueltig.add('pleje_zweiter');
		await pleje_annehmen(angebot({ schluessel: 'pleje_zweiter' }), VINK);
		p.welt.vink = { url: VINK, schluessel: klartext, melden: true };
	}
	it.each<[string, (() => Promise<unknown>) | null, () => Promise<unknown>]>([
		['Vink meldet sich', null, verbinden],
		['Home Assistant vermittelt', null, () => pleje_annehmen(angebot({ leihweise: true }), VINK)],
		['schon verbunden, Vink prüft neu', verbinden, () => pleje_verbinden({ url: p.url, schluessel: null, melden: true }, VINK)],
		['von Pleje aus verbunden, Vink prüft neu', pleje_meldet_sich, () => pleje_verbinden({ url: p.url, schluessel: null, melden: true }, VINK)]
	])('%s', async (_, vorher, tun) => {
		const falsch: unknown[] = [];
		// Eine Abfrage später, zwei später …: So liegt das Trennen einmal in jeder Lücke.
		for (let spaeter = 0; spaeter < 30; spaeter++) {
			await leeren();
			p.welt.vink = null;
			await vorher?.();
			// Ist schon getrennt, fehlt beim erneuten Prüfen der Schlüssel; das sagt Vink der Person.
			const lauf = tun().catch((e) => { if (!(e instanceof EingabeFehler)) throw e; });
			for (let i = 0; i < spaeter; i++) await db.execute(sql`select 1`);
			await Promise.all([lauf, verbund_trennen('pleje')]);
			const ende = JSON.stringify(await beide());
			const uebrig = (await schluessel()).filter((s) => s.fuer).length;
			if (ende !== JSON.stringify(GUT) && !(ende === JSON.stringify(GETRENNT) && uebrig === 0)) falsch.push({ spaeter, ende, uebrig });
		}
		expect(falsch).toEqual([]);
	});
});

describe('Trennen trifft nur, was gemeint war', () => {
	it('Pleje erfährt es immer: Ob es Vink kennt, ist mitten in einer Anmeldung nicht sicher', async () => {
		await verbinden();
		await db.update(verbund).set({ gegenseitig: false });
		await verbund_trennen('pleje');
		expect(p.welt.vink).toBeNull();
	});

	it('kommt es mit einem Schlüssel, der schon abgelöst ist, bleibt die neue Verbindung', async () => {
		await verbinden();
		await verbund_trennen('pleje', { id: '00000000-0000-4000-8000-000000000000', name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
		expect(await beide()).toEqual(GUT);
	});

	it('meldet sich Pleje neu, bevor es davon weiß, nimmt es die neue Verbindung mit: Also endet sie auch hier', async () => {
		await verbinden();
		p.welt.vor_dem_trennen = async () => {
			p.gueltig.add('pleje_zweiter');
			await pleje_annehmen(angebot({ schluessel: 'pleje_zweiter' }), VINK);
			p.gueltig.delete('pleje_zweiter');
		};
		await verbund_trennen('pleje');
		expect(await pleje_zugang()).toBeNull();
		expect(await schluessel()).toEqual([]);
	});

	it('wer sich danach neu anmeldet, wartet, bis Pleje vom Trennen weiß', async () => {
		await verbinden();
		p.anfragen.length = 0;
		let weiter = () => {};
		p.welt.vor_dem_trennen = () => new Promise<void>((f) => (weiter = f));
		const weg = verbund_trennen('pleje');
		await vi.waitFor(() => expect(p.anfragen.some((a) => a.methode === 'DELETE')).toBe(true));
		const wieder = verbinden();
		setTimeout(() => weiter(), 40);
		await Promise.all([weg, wieder]);
		expect(p.anfragen.filter((a) => a.pfad.startsWith('/api/v1/verbund')).map((a) => a.methode)).toEqual(['DELETE', 'POST']);
		expect(await beide()).toEqual(GUT);
	});
});

it('ein Schlüssel ist so alt, wie er wirklich ist, auch wenn die Transaktion schon länger wartet', async () => {
	const nach_beginn = await db.transaction(async (tx) => {
		await tx.execute(sql`select pg_sleep(0.05)`);
		const { id } = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' }, tx);
		const [z] = await tx.select({ ms: sql<string>`extract(epoch from ${apiSchluessel.angelegtAm} - now()) * 1000` }).from(apiSchluessel).where(eq(apiSchluessel.id, id));
		return Number(z.ms);
	});
	expect(nach_beginn).toBeGreaterThan(30);
});

describe('Geliehen und eingetauscht', () => {
	it('scheitert das Vermitteln zuerst, tauscht Vink den geliehenen Schlüssel beim Nachholen', async () => {
		p.welt.erreicht_nicht = () => true;
		expect(await pleje_annehmen(angebot({ leihweise: true }), VINK)).toMatchObject({ gegenseitig: false });
		expect((await pleje_zugang())!.schluessel).toBe(SCHLUESSEL);
		p.welt.erreicht_nicht = undefined;
		await verbund_nachholen();
		expect((await pleje_zugang())!.schluessel).toBe('pleje_eigener');
		expect(await beide()).toEqual(GUT);
		expect((await db.select().from(verbund))[0]).toMatchObject({ gegenseitig: true, geliehen: false });
	});

	it('ein neuer Schlüssel löst den alten erst ab, wenn Pleje ihn benutzt: Vielleicht kam die Antwort nie an', async () => {
		await verbinden();
		const alt = p.welt.vink!.schluessel;
		const { schluessel: neu } = (await pleje_annehmen(angebot({ brauche_schluessel: true }), VINK)) as { schluessel: string };
		await db.update(apiSchluessel).set({ angelegtAm: new Date(Date.now() - 600_000) }).where(eq(apiSchluessel.anfang, alt.slice(0, 9)));
		// Nur nachgefragt (GET /api/v1/info), noch nicht gespeichert.
		expect(await schluessel_aufloesen(neu, { probe: true })).not.toBeNull();
		expect(await schluessel_aufloesen(alt)).not.toBeNull();
		await db.update(apiSchluessel).set({ zuletztBenutztAm: null });
		expect(await schluessel_aufloesen(neu)).not.toBeNull();
		expect(await schluessel_aufloesen(alt)).toBeNull();
	});

	it('was liegen bleibt, räumt Vink nach einem Tag weg, aber nie den, der benutzt wird', async () => {
		const tag = 24 * 60 * 60_000;
		const setzen = async (vor_tagen: number, benutzt: number | null) => {
			const { id } = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
			await db.update(apiSchluessel).set({ angelegtAm: new Date(Date.now() - vor_tagen * tag), zuletztBenutztAm: benutzt === null ? null : new Date(Date.now() - benutzt * tag) }).where(eq(apiSchluessel.id, id));
			return id;
		};
		const benutzt = await setzen(9, 0);
		await setzen(3, null);
		await setzen(20, 5);
		const eigener = await schluessel_anlegen({ name: 'Von Hand', bereich: 'melden' });
		await verbund_nachholen();
		expect((await schluessel()).map((s) => s.id).sort()).toEqual([benutzt, eigener.id].sort());
	});
});
