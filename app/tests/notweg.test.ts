/** „Niemand kommt mehr hinein“: der Befehl, so wie er in der Anleitung steht (docs/anmeldung.md). */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { db } from '#lib/server/db';
import { benutzer } from '#lib/server/db/schema';
import { lokal_anmelden, passwort_hashen } from '#lib/server/passwort';
import { passwort_link_lesen, passwort_neu_setzen } from '#lib/server/personen';
import { leeren } from './hilfe';

const befehl = /psql -U vink -d vink -Atc "\n([^"]+)"/.exec(readFileSync(new URL('../../docs/anmeldung.md', import.meta.url), 'utf8'))![1];
/** Was der Befehl ausgibt, oder nichts. */
async function ausfuehren(name = 'anna'): Promise<string | undefined> {
	const r = (await db.execute(sql.raw(befehl.replaceAll("'anna'", `'${name}'`)))) as unknown as { rows?: Record<string, string>[] } & Record<string, string>[];
	return Object.values((r.rows ?? r)[0] ?? {})[0];
}
const anna = async (entfernt = false) =>
	void (await db.insert(benutzer).values({ benutzername: 'Anna', anzeigename: 'Anna', passwortHash: await passwort_hashen('altes-langes-passwort'), entferntAm: entfernt ? new Date() : null }));

beforeEach(async () => {
	await leeren();
	konfig_setzen({ oidc: null, lokal: true });
});
afterAll(() => konfig_setzen(undefined));

describe('Notweg aus der Anleitung', () => {
	it.each([false, true])('gibt einen Link aus, der gilt (entfernt: %s)', async (entfernt) => {
		await anna(entfernt);
		// Einmal klein eingesetzt, einmal so, wie der Name in der App steht.
		const link = await ausfuehren(entfernt ? 'Anna' : 'anna');
		expect(link).toMatch(/^https:\/\/vink\.example\.(org|net)\/passwort\/[0-9a-f]{32}$/);
		const token = link!.split('/').at(-1)!;
		expect((await passwort_link_lesen(token)).stand).toBe('gueltig');
		await passwort_neu_setzen(token, 'ganz-neues-passwort');
		expect((await lokal_anmelden('anna', 'ganz-neues-passwort', 'test')).ok).toBe(true);
	});

	it('gibt nichts aus, wenn die Person kein Passwort hat (nur OIDC)', async () => {
		await db.insert(benutzer).values({ benutzername: 'Anna', anzeigename: 'Anna', oidcSub: 'anna' });
		expect(await ausfuehren()).toBeUndefined();
	});

	it('gibt bei einem falschen Namen nichts aus', async () => {
		await db.insert(benutzer).values({ benutzername: 'bo', anzeigename: 'Bo', passwortHash: 'x' });
		expect(await ausfuehren()).toBeUndefined();
	});
});
