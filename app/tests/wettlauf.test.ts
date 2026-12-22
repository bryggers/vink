/**
 * Wettläufe im Verbund: Beide Apps melden sich im selben Moment, jemand
 * trennt, während Vink sich anmeldet, eine Antwort geht verloren. Am Ende
 * muss jede Seite mit dem hineinkommen, was sie gespeichert hat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { apiSchluessel, verbund } from '#lib/server/db/schema';
import { schluessel_anlegen, schluessel_aufloesen } from '#lib/server/api_schluessel';
import { bei_pleje_anmelden, pleje_annehmen, pleje_verbinden, pleje_zugang, verbund_nachholen, verbund_trennen } from '#lib/server/verbund';
import { falsches_pleje, SCHLUESSEL } from './falsches_pleje';
import { leeren } from './hilfe';

const VINK = 'https://vink.example.net';
let p: Awaited<ReturnType<typeof falsches_pleje>>;

beforeEach(async () => {
	await leeren();
	await verbund_trennen('pleje', { von_dort: true });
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
