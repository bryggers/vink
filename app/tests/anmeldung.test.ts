/**
 * Anmeldung ohne Identitätsanbieter: lokale Konten, erstes Konto beim
 * leeren Start, Einladungen, die Bremse gegen Raten, und wer über OIDC
 * ein neues Konto bekommt.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzer, einladung, sitzung } from '#lib/server/db/schema';
import { variables } from '../src/env';
import { konfig_bilden, konfig_setzen, type AnmeldeKonfig } from '#lib/server/anmeldung_konfig';
import { bremse_groesse, bremse_zuruecksetzen, lokal_anmelden, passwort_hashen, SPERRE_MS } from '#lib/server/passwort';
import { erstes_konto_anlegen, konto_mit_einladung, KontoFehler, oidc_zulassen } from '#lib/server/konten';
import { einladung_anlegen } from '#lib/server/einladung';
import { AnmeldeFehler } from '#lib/server/anmeldefehler';
import { hole_konfiguration } from '#lib/server/anbieter';
import { ansprueche_lesen, sitzungs_hash, weiter_lesen } from '#lib/server/auth';
import { fehler_text, grund_von } from '#lib/server/anmeldefehler';
import { actions as anmelde_aktionen, load as anmelden_laden } from '../src/routes/anmelden/+page.server';
import { load as einrichten_laden } from '../src/routes/einrichten/+page.server';
import { fangen, leeren } from './hilfe';
import { passwort_aendern } from '#lib/server/profil';

const NUR_LOKAL: AnmeldeKonfig = { oidc: null, lokal: true };
const OIDC = {
	issuer: 'https://sso.test/realms/vink',
	client_id: 'vink',
	name: 'SSO',
	anmeldung: 'eingeladen' as const,
	gruppen: [] as string[],
	emails: [] as string[]
};

beforeEach(async () => {
	await leeren();
	bremse_zuruecksetzen();
	konfig_setzen(NUR_LOKAL);
});
afterAll(() => konfig_setzen(undefined));

const PASSWORT = 'richtig-langes-passwort';

async function lokale_person(name: string) {
	const [b] = await db
		.insert(benutzer)
		.values({ benutzername: name, anzeigename: name, passwortHash: await passwort_hashen(PASSWORT) })
		.returning();
	return b;
}

describe('Start ganz ohne OIDC', () => {
	it('lässt die Umgebung ohne OIDC_* zu und schaltet lokale Konten ein', () => {
		const werte: Record<string, unknown> = {};
		for (const [name, v] of Object.entries(variables)) {
			if (name === 'DATABASE_URL') continue;
			const r = (v.schema as { '~standard': { validate: (x: unknown) => { issues?: unknown; value?: unknown } } })[
				'~standard'
			].validate(undefined);
			expect(r.issues, name).toBeUndefined();
			werte[name] = r.value;
		}
		expect(konfig_bilden(werte)).toEqual({ oidc: null, lokal: true });
	});

	it('bricht mit einer Anleitung ab, wenn OIDC halb oder gar nichts eingerichtet ist', () => {
		expect(() => konfig_bilden({ OIDC_ISSUER: 'https://sso.test' })).toThrow(/OIDC_CLIENT_ID fehlt/);
		expect(() => konfig_bilden({ OIDC_CLIENT_ID: 'vink' })).toThrow(/OIDC_ISSUER fehlt/);
		expect(() => konfig_bilden({ LOKALE_KONTEN: false })).toThrow(/Keine Anmeldung möglich/);
		expect(konfig_bilden({ OIDC_ISSUER: 'https://sso.test', OIDC_CLIENT_ID: 'vink' }).lokal).toBe(false);
	});

	it('zeigt das Formular statt weiterzuleiten, und ohne Personen geht es zum Einrichten', async () => {
		const leer = await fangen(() => anmelden_laden({ url: new URL('http://vink.test/anmelden'), locals: {} } as never));
		expect(leer.wurf?.location).toBe('/einrichten');

		await lokale_person('anna');
		const r = await fangen(() =>
			anmelden_laden({ url: new URL('http://vink.test/anmelden?weiter=/regeln'), locals: {} } as never)
		);
		expect(r.wurf).toBeUndefined();
		expect(r.wert).toMatchObject({ weiter: '/regeln', lokal: true, oidc: null });
	});

	it('leitet mit OIDC allein direkt zum Anbieter', async () => {
		konfig_setzen({ oidc: OIDC, lokal: false });
		await lokale_person('anna');
		const r = await fangen(() => anmelden_laden({ url: new URL('http://vink.test/anmelden'), locals: {} } as never));
		expect(r.wurf?.location).toBe('/anmelden/oidc');
	});
});

describe('Anmelden mit lokalem Konto', () => {
	it('meldet mit dem richtigen Passwort an, setzt das Cookie und geht weiter', async () => {
		const anna = await lokale_person('anna');
		const gesetzt: Array<{ name: string; optionen: { secure: boolean } }> = [];
		const r = await fangen(() =>
			anmelde_aktionen.default({
				request: new Request('http://vink.test/anmelden', {
					method: 'POST',
					body: new URLSearchParams({ benutzername: 'Anna', passwort: PASSWORT, weiter: '/stumm' })
				}),
				url: new URL('http://vink.test/anmelden'),
				cookies: { set: (name: string, _w: string, optionen: { secure: boolean }) => gesetzt.push({ name, optionen }) },
				getClientAddress: () => '10.0.0.1'
			} as never)
		);
		expect(r.wurf?.location).toBe('/stumm');
		expect(gesetzt).toEqual([{ name: 'vink_sitzung', optionen: expect.objectContaining({ secure: false }) }]);
		expect(await db.select().from(sitzung).where(eq(sitzung.benutzerId, anna.id))).toHaveLength(1);
	});

	it('weist ein falsches Passwort und einen unbekannten Namen gleich ab', async () => {
		await lokale_person('anna');
		expect(await lokal_anmelden('anna', 'falsches-passwort', 'a')).toEqual({ ok: false, grund: 'falsch' });
		expect(await lokal_anmelden('niemand', PASSWORT, 'a')).toEqual({ ok: false, grund: 'falsch' });
	});

	it('sperrt nach fünf Fehlversuchen, auch das richtige Passwort, und sagt wie lange', async () => {
		await lokale_person('anna');
		const t = Date.now();
		for (let i = 0; i < 4; i++) expect((await lokal_anmelden('anna', `falsch-${i}-xxxxx`, 'a', t)).ok).toBe(false);
		const fuenfter = await lokal_anmelden('anna', 'falsch-5-xxxxx', 'a', t);
		expect(fuenfter).toEqual({ ok: false, grund: 'gesperrt', warten_ms: SPERRE_MS });

		const gesperrt = await lokal_anmelden('anna', PASSWORT, 'a', t + 60_000);
		expect(gesperrt).toEqual({ ok: false, grund: 'gesperrt', warten_ms: SPERRE_MS - 60_000 });

		// Von einer anderen Adresse geht es weiter: Sonst sperrte sie jeder aus, der ihren Namen kennt.
		expect((await lokal_anmelden('anna', PASSWORT, 'b', t + 60_000)).ok).toBe(true);
		expect((await lokal_anmelden('anna', PASSWORT, 'a', t + SPERRE_MS + 1)).ok).toBe(true);
	});

	it('zählt gleichzeitige Versuche, bevor gerechnet wird', async () => {
		await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna', passwortHash: await passwort_hashen(PASSWORT) });
		const t = Date.now();
		// Zwölf auf einmal, erst der letzte stimmt: Mehr als fünf werden gar nicht geprüft.
		const alle = await Promise.all(Array.from({ length: 12 }, (_, i) => lokal_anmelden('anna', i === 11 ? PASSWORT : `falsch-${i}-xxxxx`, 'ort', t)));
		expect(alle.some((e) => e.ok)).toBe(false);
		expect(alle.filter((e) => !e.ok && e.grund === 'gesperrt').length).toBeGreaterThanOrEqual(7);
	});

	it('nimmt den Versuch zurück, wenn das Passwort stimmt', async () => {
		await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna', passwortHash: await passwort_hashen(PASSWORT) });
		const t = Date.now();
		// Weit mehr als die zwanzig je Adresse, alle richtig: nie eine Sperre.
		for (let i = 0; i < 24; i++) expect((await lokal_anmelden('anna', PASSWORT, 'daheim', t + i)).ok).toBe(true);
		// Auch der fünfte Versuch darf noch stimmen, danach ist der Zähler leer.
		for (let i = 0; i < 4; i++) await lokal_anmelden('anna', 'falsch-falsch', 'daheim', t + 100);
		expect((await lokal_anmelden('anna', PASSWORT, 'daheim', t + 101)).ok).toBe(true);
		expect(await lokal_anmelden('anna', 'falsch-falsch', 'daheim', t + 102)).toEqual({ ok: false, grund: 'falsch' });
	});

	it('nennt die Wartezeit in der Meldung', async () => {
		await lokale_person('anna');
		const aufruf = (passwort: string) =>
			anmelde_aktionen.default({
				request: new Request('http://vink.test/anmelden', {
					method: 'POST',
					body: new URLSearchParams({ benutzername: 'anna', passwort })
				}),
				url: new URL('http://vink.test/anmelden'),
				cookies: { set: () => {} },
				getClientAddress: () => '10.0.0.1'
			} as never);
		for (let i = 0; i < 4; i++) await aufruf(`falsch-${i}-xxxxx`);
		const r = (await aufruf('falsch-5-xxxxx')) as { status: number; data: { fehler: string } };
		expect(r.status).toBe(429);
		expect(r.data.fehler).toBe('Zu viele Fehlversuche. Bitte in 15\u00a0Minuten erneut versuchen.');
	});
});

describe('Erstes Konto beim leeren Start', () => {
	it('legt genau ein erstes Konto an, ein zweiter Versuch wird abgewiesen', async () => {
		const [a, b] = await Promise.allSettled([
			erstes_konto_anlegen({ anzeigename: 'Anna', benutzername: 'anna', passwort: PASSWORT }),
			erstes_konto_anlegen({ anzeigename: 'Ben', benutzername: 'ben', passwort: PASSWORT })
		]);
		expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
		expect(await db.select().from(benutzer)).toHaveLength(1);

		await expect(
			erstes_konto_anlegen({ anzeigename: 'Ben', benutzername: 'ben', passwort: PASSWORT })
		).rejects.toThrow(/schon eingerichtet/);
		const r = await fangen(() => einrichten_laden({ locals: {} } as never));
		expect(r.wurf?.location).toBe('/anmelden');
	});

	it('verlangt ein Passwort mit mindestens zehn Zeichen', async () => {
		await expect(
			erstes_konto_anlegen({ anzeigename: 'Anna', benutzername: 'anna', passwort: 'kurz' })
		).rejects.toThrow(KontoFehler);
		expect(await db.select().from(benutzer)).toHaveLength(0);
	});

	it('lässt bei OIDC die erste Anmeldung das erste Konto anlegen, weitere nicht ohne Einladung', async () => {
		konfig_setzen({ oidc: OIDC, lokal: false });
		const a = ansprueche_lesen({ sub: 's-anna', preferred_username: 'anna', name: 'Anna' });
		const anna = await oidc_zulassen(a);
		expect(anna.oidcSub).toBe('s-anna');

		const ben = ansprueche_lesen({ sub: 's-ben', preferred_username: 'ben', name: 'Ben' });
		await expect(oidc_zulassen(ben)).rejects.toSatisfy((f) => f instanceof AnmeldeFehler && f.grund === 'verboten');
		// Wer schon ein Konto hat, darf immer.
		expect((await oidc_zulassen({ ...a, anzeigename: 'Anna B.' })).anzeigename).toBe('Anna B.');
	});

	it('lässt bei OIDC zu, wer zu OIDC_GRUPPEN oder OIDC_EMAILS passt', async () => {
		konfig_setzen({ oidc: { ...OIDC, gruppen: ['haushalt'], emails: ['@example.org'] }, lokal: false });
		await lokale_person('anna');
		const mit_gruppe = ansprueche_lesen({ sub: 's-ben', preferred_username: 'ben', groups: ['haushalt'] });
		expect((await oidc_zulassen(mit_gruppe)).benutzername).toBe('ben');
		const unbestaetigt = ansprueche_lesen({ sub: 's-cem', email: 'cem@example.org', email_verified: false });
		await expect(oidc_zulassen(unbestaetigt)).rejects.toThrow(AnmeldeFehler);
		const bestaetigt = ansprueche_lesen({ sub: 's-dora', email: 'dora@example.org' });
		expect((await oidc_zulassen(bestaetigt)).email).toBe('dora@example.org');
	});
});

describe('Einladung einlösen', () => {
	it('legt mit einer Einladung genau einmal ein Konto an', async () => {
		const anna = await lokale_person('anna');
		const { token } = await einladung_anlegen(anna.id);

		const ben = await konto_mit_einladung(token, { anzeigename: 'Ben', benutzername: 'ben', passwort: PASSWORT });
		const [e] = await db.select().from(einladung);
		expect(e.eingeloestVon).toBe(ben.id);

		await expect(
			konto_mit_einladung(token, { anzeigename: 'Cem', benutzername: 'cem', passwort: PASSWORT })
		).rejects.toThrow(/schon benutzt/);
		expect(await db.select().from(benutzer)).toHaveLength(2);
	});

	it('weist eine abgelaufene Einladung ab', async () => {
		const anna = await lokale_person('anna');
		const { token } = await einladung_anlegen(anna.id, new Date(Date.now() - 8 * 24 * 60 * 60 * 1000));
		await expect(
			konto_mit_einladung(token, { anzeigename: 'Ben', benutzername: 'ben', passwort: PASSWORT })
		).rejects.toThrow(/abgelaufen/);
		expect(await db.select().from(benutzer)).toHaveLength(1);
	});

	it('ordnet eine OIDC-Identität der Einladung zu, auch wenn sonst nur Eingeladene dürfen', async () => {
		konfig_setzen({ oidc: OIDC, lokal: false });
		const anna = await lokale_person('anna');
		const { token } = await einladung_anlegen(anna.id);
		const ben = ansprueche_lesen({ sub: 's-ben', preferred_username: 'ben' });
		const b = await oidc_zulassen(ben, token);
		expect(b.oidcSub).toBe('s-ben');

		const cem = ansprueche_lesen({ sub: 's-cem', preferred_username: 'cem' });
		await expect(oidc_zulassen(cem, token)).rejects.toSatisfy(
			(f) => f instanceof AnmeldeFehler && f.grund === 'einladung'
		);
		expect(await db.select().from(benutzer)).toHaveLength(2);
	});
});

describe('Passwort ändern', () => {
	it('braucht das alte Passwort und meldet die anderen Geräte ab', async () => {
		const anna = await lokale_person('anna');
		for (const id of ['hier', 'handy', 'tablet']) {
			await db.insert(sitzung).values({ id: sitzungs_hash(id), benutzerId: anna.id, laeuftAbAm: new Date(Date.now() + 60_000) });
		}
		await expect(passwort_aendern(anna, 'falsches-passwort', 'neues-passwort-1', 'hier')).rejects.toThrow(
			/stimmt nicht/
		);
		expect(await passwort_aendern(anna, PASSWORT, 'neues-passwort-1', 'hier')).toBe(2);
		expect((await db.select().from(sitzung)).map((s) => s.id)).toEqual([sitzungs_hash('hier')]);
		expect((await lokal_anmelden('anna', 'neues-passwort-1', 'a')).ok).toBe(true);
		expect((await lokal_anmelden('anna', PASSWORT, 'a')).ok).toBe(false);
	});
});

describe('Fehler bei OIDC', () => {
	it('nennt den Issuer, wenn er nicht erreichbar ist, und fragt beim nächsten Mal wieder', async () => {
		konfig_setzen({ oidc: { ...OIDC, issuer: 'http://127.0.0.1:9/realms/weg' }, lokal: false });
		const f = await hole_konfiguration().catch((e) => e);
		expect(f).toBeInstanceOf(AnmeldeFehler);
		expect(f.grund).toBe('issuer');
		expect(await hole_konfiguration().catch((e) => e.grund)).toBe('issuer');
	});

	it('ordnet die Fehler des Anbieters einem Grund mit Anleitung zu', () => {
		expect(grund_von({ error: 'invalid_client' })).toBe('client');
		expect(grund_von({ error: 'invalid_request', error_description: 'Invalid parameter: redirect_uri' })).toBe(
			'redirect'
		);
		expect(grund_von({ code: 'OAUTH_JWT_TIMESTAMP_CHECK_FAILED', message: 'unexpected JWT "iat"' })).toBe('uhr');
		expect(grund_von({ error: 'access_denied' })).toBe('abgelehnt');
		const umfeld = {
			issuer: 'https://sso.test',
			name: 'SSO',
			rueckruf: 'https://vink.example.org/anmelden/rueckruf',
			anmeldung: 'eingeladen' as const,
			gruppen: [],
			emails: []
		};
		expect(fehler_text('redirect', umfeld).hilfe).toContain('https://vink.example.org/anmelden/rueckruf');
		expect(fehler_text('issuer', umfeld).text).toContain('https://sso.test');
	});

	it('lässt nach der Anmeldung nur Pfade in Vink zu', () => {
		expect(weiter_lesen('/regeln?x=1')).toBe('/regeln?x=1');
		expect(weiter_lesen('//boese.example')).toBe('/');
		expect(weiter_lesen('/\\boese.example')).toBe('/');
		expect(weiter_lesen('https://boese.example')).toBe('/');
		// Tabs und Zeilenumbrüche wirft der Browser weg, übrig bliebe „//boese.example“.
		expect(weiter_lesen('/\t/boese.example')).toBe('/');
		expect(weiter_lesen('/\n\\boese.example')).toBe('/');
		expect(weiter_lesen('/.//boese.example')).toBe('/');
		expect(weiter_lesen('/a/..//boese.example')).toBe('/');
	});
});

it('wer nur den Namen kennt, sperrt niemanden zu Hause aus, und wer von überall her rät, hört nach fünfzig auf', async () => {
	await lokale_person('anna');
	for (let i = 0; i < 7; i++) await lokal_anmelden('anna', 'geraten-geraten', '203.0.113.9');
	expect(await lokal_anmelden('anna', PASSWORT, '203.0.113.9')).toMatchObject({ ok: false, grund: 'gesperrt' });
	expect(await lokal_anmelden('anna', PASSWORT, '192.0.2.50')).toMatchObject({ ok: true });
	let geprueft = 0;
	for (let i = 0; i < 60; i++) if (((await lokal_anmelden('anna', 'geraten-geraten', `198.51.100.${i}`)) as { grund?: string }).grund === 'falsch') geprueft++;
	expect(geprueft).toBe(49);
	expect(await lokal_anmelden('anna', PASSWORT, '192.0.2.50')).toMatchObject({ ok: false, grund: 'gesperrt' });
});

describe('Die Bremse füllt den Speicher nicht', () => {
	it('ein Benutzername von einem Megabyte ist keiner, und sie merkt ihn sich nicht', async () => {
		for (let i = 0; i < 25; i++) expect(await lokal_anmelden('x'.repeat(1_000_000) + i, 'falsch-falsch', 'fremd')).toEqual({ ok: false, grund: 'falsch' });
		expect(bremse_groesse()).toBe(0);
	});
	it('mit immer neuen Namen und Adressen wächst sie nicht weiter, und eine Sperre überlebt das', async () => {
		const t = Date.now();
		for (let i = 0; i < 5; i++) await lokal_anmelden('berta', 'falsch-falsch', 'drinnen', t);
		// Ohne Datenbank kostet kein Versuch einen Hash. Gemerkt wird er trotzdem.
		vi.spyOn(db, 'select').mockImplementation(() => { throw new Error('Datenbank weg'); });
		for (let i = 0; i < 3400; i++) await lokal_anmelden(`name-${i}`, 'falsch-falsch', `2001:db8:0:${i.toString(16)}::1`, t).catch(() => {});
		expect(bremse_groesse()).toBe(10_000);
		expect(await lokal_anmelden('berta', 'egal-egal-egal', 'drinnen', t)).toMatchObject({ ok: false, grund: 'gesperrt' });
		vi.restoreAllMocks();
	});
	it('wer sich bei IPv6 für jeden Versuch eine neue Adresse nimmt, bleibt derselbe', async () => {
		for (let i = 0; i < 20; i++) await lokal_anmelden(`name-${i}`, 'falsch-falsch', `2001:db8:1:2::${i.toString(16)}`);
		expect(await lokal_anmelden('noch-einer', 'falsch-falsch', '2001:db8:1:2:ffff::1')).toMatchObject({ ok: false, grund: 'gesperrt' });
		expect(await lokal_anmelden('noch-einer', 'falsch-falsch', '2001:db8:1:3::1')).toEqual({ ok: false, grund: 'falsch' });
	});
});
