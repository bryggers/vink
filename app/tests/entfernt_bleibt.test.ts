/**
 * Wer entfernt ist, bleibt es, auch wenn von ihm noch etwas unterwegs war: Eine Anfrage kann schon an der Anmeldung vorbei sein, während jemand
 * ihn entfernt, und ihr Inhalt kommt erst danach ganz an.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung, type Benutzer } from '#lib/server/db/schema';
import { einladung_anlegen } from '#lib/server/einladung';
import { oidc_zulassen } from '#lib/server/konten';
import { person_entfernen, person_zurueckholen } from '#lib/server/personen';
import { POST as push } from '../src/routes/push/anmelden/+server';
import { leeren } from './hilfe';

const OIDC = { issuer: 'https://sso.test', client_id: 'app', name: 'SSO', anmeldung: 'eingeladen', gruppen: [], emails: [] };
let anna: Benutzer;
let bo: Benutzer;
beforeEach(async () => {
	await leeren();
	konfig_setzen({ oidc: OIDC, lokal: true } as never);
	vi.spyOn(console, 'log').mockImplementation(() => {});
	[anna, bo] = await db.insert(benutzer).values(['anna', 'bo'].map((n) => ({ oidcSub: `sub-${n}`, benutzername: n, anzeigename: n }))).returning();
	await person_entfernen(bo.id, anna.id);
});
afterEach(() => {
	konfig_setzen(undefined);
	vi.restoreAllMocks();
});
const entfernt = async () => (await db.select().from(benutzer).where(eq(benutzer.id, bo.id)))[0].entferntAm !== null;

it('holt sich nicht selbst zurück, das können nur die anderen', async () => {
	await expect(person_zurueckholen(bo.id, bo.id)).rejects.toThrow('gehörst selbst nicht mehr');
	expect(await entfernt()).toBe(true);
	await person_zurueckholen(bo.id, anna.id);
	expect(await entfernt()).toBe(false);
});

it('kommt nicht mit einer Einladung zurück, die er sich selbst ausgestellt hat', async () => {
	const anspruch = { sub: 'sub-bo', benutzername: 'bo', anzeigename: 'bo', email: null, email_bestaetigt: true, gruppen: [], bild_url: null };
	const eigene = await einladung_anlegen(bo.id).then((e) => e.token, () => null);
	if (eigene) await expect(oidc_zulassen(anspruch, eigene)).rejects.toMatchObject({ grund: 'einladung' });
	expect(await entfernt()).toBe(true);
	await oidc_zulassen(anspruch, (await einladung_anlegen(anna.id)).token);
	expect(await entfernt()).toBe(false);
});

it('trägt sein Gerät nicht mehr für Mitteilungen ein', async () => {
	const koerper = { anmeldung: { endpoint: 'https://fcm.googleapis.com/fcm/send/bo', keys: { p256dh: Buffer.from([4, ...Array(64).fill(1)]).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } }, geraetename: 'Telefon' };
	const eintragen = (b: Benutzer) => Promise.resolve().then(() => push({ locals: { benutzer: b }, request: new Request('https://app.test/push/anmelden', { method: 'POST', body: JSON.stringify(koerper) }) } as never)).then((r) => (r as Response).status, (f) => f.status);
	expect(await eintragen(bo)).toBe(401);
	expect(await db.$count(pushAnmeldung)).toBe(0);
	expect(await eintragen(anna)).toBe(200);
});
