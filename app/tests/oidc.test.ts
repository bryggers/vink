/** Anmeldung über OpenID Connect von Anfang bis Ende, gegen einen kleinen Anbieter (anbieter.ts). */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { abgleichen } from '#lib/server/abgleich';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { sitzung_beenden, sitzung_pruefen } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { benutzer, sitzung } from '#lib/server/db/schema';
import { GET as beginnen } from '../src/routes/anmelden/oidc/+server';
import { GET as rueckruf } from '../src/routes/anmelden/rueckruf/+server';
import { anbieter } from './anbieter';
import { fangen, leeren } from './hilfe';

const ANNA = { sub: 'sub-anna', preferred_username: 'anna', name: 'Anna', email: 'anna@example.org', groups: ['technik'] };
let sso: Awaited<ReturnType<typeof anbieter>>;

beforeEach(async () => {
	await leeren();
	sso = await anbieter(ANNA);
	einrichten({});
});
afterEach(() => sso.zu());
afterAll(() => konfig_setzen(undefined));

function einrichten(mehr: { secret?: string; anmeldung?: 'eingeladen' | 'alle'; issuer?: string }) {
	konfig_setzen({
		lokal: false,
		oidc: { issuer: mehr.issuer ?? sso.url, client_id: 'vink', client_secret: mehr.secret ?? 'geheim', name: 'SSO', anmeldung: mehr.anmeldung ?? 'eingeladen', gruppen: [], emails: [] }
	});
}

/** Ein Browser: hält Cookies und folgt der Anmeldung. */
function browser() {
	const dose = new Map<string, string>();
	const cookies = { get: (n: string) => dose.get(n), set: (n: string, w: string) => void dose.set(n, w), delete: (n: string) => void dose.delete(n) };
	const holen = (weg: (e: any) => any, url: string | URL) => fangen(() => weg({ url: new URL(url, 'https://vink.test'), cookies, locals: {} }));
	return {
		dose,
		beginnen: async (pfad = '/anmelden/oidc?weiter=/alarm/3') => (await holen(beginnen, pfad)).wurf!.location!,
		zurueck: async (url: string | URL) => (await holen(rueckruf, url)).wurf!.location!
	};
}

describe('Anmeldung über OpenID Connect', () => {
	it('führt zum Anbieter, zurück und zu der Seite, zu der man wollte', async () => {
		const b = browser();
		const ziel = await b.beginnen();
		const q = new URL(ziel).searchParams;
		expect(Object.fromEntries(q)).toMatchObject({ client_id: 'vink', redirect_uri: 'https://vink.test/anmelden/rueckruf', scope: 'openid profile email offline_access', code_challenge_method: 'S256' });
		expect(await b.zurueck(sso.zustimmen(ziel))).toBe('/alarm/3');
		// Übrig bleibt nur die Sitzung, die kurzlebigen Cookies sind weg.
		expect([...b.dose.keys()]).toEqual(['vink_sitzung']);
		expect((await sitzung_pruefen(b.dose.get('vink_sitzung')!))!.benutzer).toMatchObject({ oidcSub: 'sub-anna', benutzername: 'anna', email: 'anna@example.org' });
		expect((await db.select().from(sitzung))[0].refreshToken).toBe([...sso.refresh][0]);
	});

	it('erkennt ein Konto von früher am sub wieder', async () => {
		const [alt] = await db.insert(benutzer).values({ oidcSub: 'sub-anna', benutzername: 'a', anzeigename: 'Alt' }).returning();
		const b = browser();
		await b.zurueck(sso.zustimmen(await b.beginnen()));
		const alle = await db.select().from(benutzer);
		expect(alle).toHaveLength(1);
		expect(alle[0]).toMatchObject({ id: alt.id, anzeigename: 'Anna' });
	});

	it('lässt Fremde nur herein, wenn es so eingestellt ist', async () => {
		await db.insert(benutzer).values({ benutzername: 'ben', anzeigename: 'Ben' });
		const versuch = async () => {
			const b = browser();
			return b.zurueck(sso.zustimmen(await b.beginnen()));
		};
		expect(await versuch()).toBe('/anmelden/fehler?grund=verboten');
		einrichten({ anmeldung: 'alle' });
		expect(await versuch()).toBe('/alarm/3');
	});

	it('nennt den Grund, wenn etwas nicht stimmt', async () => {
		const b = browser();
		expect(await b.zurueck('/anmelden/rueckruf?code=x&state=y')).toBe('/anmelden/fehler?grund=abgelaufen');
		expect(await b.zurueck('/anmelden/rueckruf?error=access_denied')).toBe('/anmelden/fehler?grund=abgelehnt');

		const ziel = await b.beginnen();
		const falscher_state = sso.zustimmen(ziel);
		falscher_state.searchParams.set('state', 'fremd');
		expect(await b.zurueck(falscher_state)).toBe('/anmelden/fehler?grund=abgelaufen');

		einrichten({ secret: 'falsch' });
		const c = browser();
		expect(await c.zurueck(sso.zustimmen(await c.beginnen()))).toBe('/anmelden/fehler?grund=client');

		einrichten({ issuer: `${sso.url}/weg` });
		expect(await browser().beginnen()).toBe('/anmelden/fehler?grund=issuer');
		expect(await db.select().from(sitzung)).toHaveLength(0);
	});

	it('gleicht Name und Adresse später ab und widerruft beim Abmelden', async () => {
		const b = browser();
		await b.zurueck(sso.zustimmen(await b.beginnen()));
		sso.stand.person = { ...ANNA, name: 'Anna Neu', email: 'neu@example.org' };
		const [anna] = await db.select().from(benutzer);
		expect(await abgleichen(anna)).toBe(true);
		expect((await db.select().from(benutzer).where(eq(benutzer.id, anna.id)))[0]).toMatchObject({ anzeigename: 'Anna Neu', email: 'neu@example.org' });
		// Der Anbieter hat das Token gewechselt, gespeichert ist das neue.
		const [s] = await db.select().from(sitzung);
		expect(sso.refresh.has(s.refreshToken!)).toBe(true);
		const im_cookie = b.dose.get('vink_sitzung')!;
		expect(await sitzung_pruefen(im_cookie)).not.toBeNull();
		await sitzung_beenden(im_cookie);
		expect(sso.widerrufen).toEqual([s.refreshToken]);
		expect(await sitzung_pruefen(im_cookie)).toBeNull();
	});
});
