/**
 * Der Weg zum Anbieter für OpenID Connect (lib/server/anbieter.ts), gegen einen kleinen echten.
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe.
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { abgleichen } from '#lib/server/abgleich';
import { scopes_waehlen } from '#lib/server/anbieter';
import { fehler_ins_log, grund_von } from '#lib/server/anmeldefehler';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { anmeldung_abschliessen, anmeldung_beginnen, ansprueche_lesen } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { benutzer, sitzung } from '#lib/server/db/schema';
import { keine_antwort, woran } from '#lib/server/woran';
import { GET as beginnen } from '../src/routes/anmelden/oidc/+server';
import { GET as rueckruf } from '../src/routes/anmelden/rueckruf/+server';
import { leeren } from './hilfe';

type Ausweis = 'formular' | 'kopfzeile';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
const ANNA = { sub: 'sub-anna', preferred_username: 'anna', name: 'Anna Beispiel', email: 'anna@example.net', groups: ['haushalt'] };

let aufraeumen: (() => void)[] = [];
let zeilen: string[] = [];
beforeEach(async () => {
	await leeren();
	zeilen = [];
	const merken = (...was: unknown[]) => void zeilen.push(was.map(String).join(' '));
	vi.spyOn(console, 'log').mockImplementation(merken);
	vi.spyOn(console, 'error').mockImplementation(merken);
});
afterEach(() => {
	for (const f of aufraeumen) f();
	aufraeumen = [];
	konfig_setzen(undefined);
	vi.restoreAllMocks();
});

const einrichten = (issuer: string, mehr: Record<string, unknown> = {}) => {
	const oidc = { issuer, client_id: 'app', client_secret: 'stimmt', name: 'Anmeldedienst', anmeldung: 'alle', gruppen: [], emails: [], ...mehr };
	konfig_setzen({ oidc, lokal: false, paperless: false } as never);
	return oidc as never;
};

/** Nimmt das Secret nur auf einem Weg, wie Authelia ab Werk. `ausgewiesen` merkt sich, womit gefragt wurde. */
async function anbieter({ nimmt, aufforderung = false, nennt = [] }: { nimmt: Ausweis; aufforderung?: boolean; nennt?: string[] }) {
	const codes = new Map<string, string>();
	const stand = { person: ANNA as Record<string, unknown>, ausgewiesen: [] as Ausweis[], abgelaufen: false };
	const server = createServer(async (req, res) => {
		let text = '';
		for await (const teil of req) text += teil;
		const sagen = (status: number, was: unknown, kopf = {}) => res.writeHead(status, { 'content-type': 'application/json', ...kopf }).end(JSON.stringify(was));
		if (req.url === '/.well-known/openid-configuration')
			return sagen(200, { issuer: url, authorization_endpoint: `${url}/auth`, token_endpoint: `${url}/token`, userinfo_endpoint: `${url}/userinfo`, jwks_uri: `${url}/jwks`, scopes_supported: ['openid', 'profile', 'email', 'offline_access', ...nennt] });
		if (req.url === '/jwks') return sagen(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
		if (req.url === '/userinfo') return sagen(200, stand.person);
		const f = new URLSearchParams(text);
		const wie: Ausweis = req.headers.authorization ? 'kopfzeile' : 'formular';
		stand.ausgewiesen.push(wie);
		const secret = wie === 'kopfzeile' ? Buffer.from(req.headers.authorization!.slice(6), 'base64').toString().split(':')[1] : f.get('client_secret');
		if (wie !== nimmt || secret !== 'stimmt') return sagen(401, { error: 'invalid_client', error_description: 'Client authentication failed.' }, aufforderung ? { 'www-authenticate': 'Basic realm="x"' } : {});
		const probe = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
		if (stand.abgelaufen || (f.get('grant_type') !== 'refresh_token' && codes.get(f.get('code') ?? '') !== probe)) return sagen(400, { error: 'invalid_grant' });
		const jetzt = Math.floor(Date.now() / 1000);
		const teil = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: url, aud: 'app', iat: jetzt, exp: jetzt + 300, sub: ANNA.sub })}`;
		sagen(200, { token_type: 'Bearer', access_token: 'zugriff', expires_in: 300, refresh_token: randomUUID(), id_token: `${teil}.${sign('RSA-SHA256', Buffer.from(teil), privateKey).toString('base64url')}` });
	});
	await new Promise<void>((da) => server.listen(0, '127.0.0.1', da));
	aufraeumen.push(() => server.close());
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return {
		url,
		stand,
		/** Einmal ganz durch, wie im Browser. */
		async anmelden() {
			const a = await anmeldung_beginnen('http://app.test/anmelden/rueckruf');
			const code = randomUUID();
			codes.set(code, new URL(a.ziel).searchParams.get('code_challenge') ?? '');
			return anmeldung_abschliessen(new URL(`http://app.test/anmelden/rueckruf?${new URLSearchParams({ code, state: a.state })}`), a.code_verifier, a.state);
		}
	};
}

it.each([false, true])('Der Anbieter nimmt das Secret nur in der Kopfzeile (mit Aufforderung: %s): Es geht trotzdem, und beim nächsten Mal gleich so', async (aufforderung) => {
	const a = await anbieter({ nimmt: 'kopfzeile', aufforderung });
	einrichten(a.url);
	expect(await a.anmelden()).toMatchObject({ sub: 'sub-anna', anzeigename: 'Anna Beispiel' });
	expect(a.stand.ausgewiesen).toEqual(['formular', 'kopfzeile']);
	await a.anmelden();
	expect(a.stand.ausgewiesen).toEqual(['formular', 'kopfzeile', 'kopfzeile']);
});

it('Wer das Secret im Formular nimmt, wird nur einmal gefragt', async () => {
	const a = await anbieter({ nimmt: 'formular' });
	einrichten(a.url);
	await a.anmelden();
	expect(a.stand.ausgewiesen).toEqual(['formular']);
});

it.each<[Ausweis, boolean]>([['formular', false], ['kopfzeile', false], ['formular', true]])('Das Secret stimmt nicht (%s, mit Aufforderung: %s): So steht es auf der Fehlerseite und in der ersten Zeile im Log', async (nimmt, aufforderung) => {
	const a = await anbieter({ nimmt, aufforderung });
	einrichten(a.url, { client_secret: 'falsch' });
	const f = await a.anmelden().catch((e) => e);
	expect(grund_von(f)).toBe('client');
	expect(a.stand.ausgewiesen).toEqual(['formular', 'kopfzeile']);
	await fehler_ins_log('Token-Tausch gescheitert', f);
	if (!aufforderung) expect(zeilen[0].split('\n')[0]).toContain('invalid_client, Client authentication failed.');
	// Beim nächsten Versuch geht es vorn los, vielleicht stimmt es dann.
	einrichten(a.url);
	expect(await a.anmelden()).toMatchObject({ sub: 'sub-anna' });
});

it('Kennt er die App auf dem zweiten Weg und lehnt dann den Code ab, liegt es nicht am Secret', async () => {
	const a = await anbieter({ nimmt: 'kopfzeile' });
	einrichten(a.url);
	a.stand.abgelaufen = true;
	const f = await a.anmelden().catch((e) => e);
	expect(f.error).toBe('invalid_grant');
	a.stand.abgelaufen = false;
	await a.anmelden();
	expect(a.stand.ausgewiesen).toEqual(['formular', 'kopfzeile', 'kopfzeile']);
});

it('fragt nach Gruppen, sobald es auf sie ankommt und der Anbieter sie so nennt', () => {
	const k = (mehr = {}) => einrichten('https://sso.test', mehr);
	const alles = ['openid', 'profile', 'email', 'groups', 'offline_access'];
	expect(scopes_waehlen(k(), alles)).toBe('openid profile email offline_access');
	expect(scopes_waehlen(k({ gruppen: ['haushalt'] }), alles)).toBe('openid profile email groups offline_access');
	// Keycloak lehnt einen Scope ab, den es dort nicht gibt.
	expect(scopes_waehlen(k({ gruppen: ['haushalt'] }), ['openid', 'offline_access'])).toBe('openid profile email offline_access');
	expect(scopes_waehlen(k({ gruppen: ['haushalt'] }), undefined)).toBe('openid profile email');
	expect(scopes_waehlen(k({ gruppen: ['haushalt'], scopes: ['openid', 'gruppen'] }), alles)).toBe('openid gruppen');
});

/** Von einer Weiterleitung zur nächsten, mit denselben Cookies. */
function browser() {
	const dose = new Map<string, string>();
	const cookies = { get: (n: string) => dose.get(n), set: (n: string, w: string) => void dose.set(n, w), delete: (n: string) => void dose.delete(n) };
	const gehen = async (weg: (e: never) => unknown, pfad: string) => {
		const f: { location: string } = await Promise.resolve().then(() => weg({ url: new URL(pfad, 'https://app.test'), cookies, locals: {} } as never)).then(() => { throw new Error('Es ging nirgendwohin.'); }, (e) => e);
		return new URL(f.location, 'https://app.test');
	};
	const absage = (hin: URL) => gehen(rueckruf, `/anmelden/rueckruf?${new URLSearchParams({ error: 'invalid_scope', error_description: 'not allowed', state: hin.searchParams.get('state')! })}`);
	return { gehen, absage };
}

const IMMER = 'openid profile email';
it.each([
	['Ohne Gruppen, etwa Authelia ab Werk: noch einmal ohne offline_access', [], ['offline_access', '']],
	['Mit Gruppen: erst ohne offline_access, dann ohne groups, das bei Keycloak nur eine andere App darf', ['haushalt'], ['groups offline_access', 'groups', 'offline_access']]
])('Der Client darf nicht, was der Anbieter anbietet. %s', async (_, gruppen, gefragt) => {
	const a = await anbieter({ nimmt: 'formular', nennt: ['groups'] });
	einrichten(a.url, { gruppen });
	const { gehen, absage } = browser();
	let da = new URL('https://app.test/anmelden/oidc?weiter=/heute');
	for (const mehr of gefragt) {
		expect([da.pathname, da.searchParams.get('weiter')]).toEqual(['/anmelden/oidc', '/heute']);
		const hin = await gehen(beginnen, da.pathname + da.search);
		expect(hin.searchParams.get('scope')).toBe(`${IMMER} ${mehr}`.trim());
		da = await absage(hin);
	}
	expect(da.href).toBe('https://app.test/anmelden/fehler?grund=scope');
});

it('Ein Link, den sich jemand ausgedacht hat, und fest eingestellte Scopes: kein zweiter Versuch', async () => {
	const a = await anbieter({ nimmt: 'formular' });
	einrichten(a.url);
	const { gehen, absage } = browser();
	await gehen(beginnen, '/anmelden/oidc');
	expect((await gehen(rueckruf, '/anmelden/rueckruf?error=invalid_scope&state=ausgedacht.0')).search).toBe('?grund=scope');
	expect((await absage(await gehen(beginnen, '/anmelden/oidc?versuch=77'))).search).toBe('?grund=scope');
	einrichten(a.url, { scopes: ['openid', 'eigener'] });
	expect((await absage(await gehen(beginnen, '/anmelden/oidc'))).search).toBe('?grund=scope');
});

it('Niemand da: Der Grund steht dabei, nicht nur „fetch failed“', async () => {
	const a = await anbieter({ nimmt: 'formular' });
	aufraeumen.pop()!();
	einrichten(a.url);
	const f = await a.anmelden().catch((e) => e);
	expect(grund_von(f)).toBe('issuer');
	expect(f.message).toMatch(/gescheitert: .*ECONNREFUSED/);
});

it.each([
	['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'zertifikat'],
	['SELF_SIGNED_CERT_IN_CHAIN', 'zertifikat'],
	['DEPTH_ZERO_SELF_SIGNED_CERT', 'zertifikat'],
	// Hier hülfe die Datei der eigenen Stelle nicht.
	['CERT_HAS_EXPIRED', 'issuer'],
	['ERR_TLS_CERT_ALTNAME_INVALID', 'issuer']
])('Node meldet %s: Der Grund ist „%s“', async (code, grund) => {
	einrichten('https://auth.example.net');
	vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed', { cause: Object.assign(new Error('Das Zertifikat passt nicht'), { code }) }));
	const f = await anmeldung_beginnen('http://app.test/anmelden/rueckruf').catch((e) => e);
	expect(grund_von(f)).toBe(grund);
	expect(f.message).toContain(`Das Zertifikat passt nicht, ${code}`);
});

it('Ein gesperrtes Konto, von dem nur noch das sub kommt: Name, E-Mail und Bild bleiben', async () => {
	const a = await anbieter({ nimmt: 'kopfzeile' });
	einrichten(a.url);
	const [anna] = await db.insert(benutzer).values({ oidcSub: 'sub-anna', benutzername: 'anna', anzeigename: 'Anna', email: 'anna@example.net' }).returning();
	await db.insert(sitzung).values({ id: 's', benutzerId: anna.id, laeuftAbAm: new Date(Date.now() + 60_000), refreshToken: 'alt' });
	const stand = async () => (await db.select({ name: benutzer.anzeigename, email: benutzer.email }).from(benutzer).where(eq(benutzer.id, anna.id)))[0];

	a.stand.person = { sub: 'sub-anna' };
	expect(await abgleichen(anna)).toBe(true);
	expect(await stand()).toEqual({ name: 'Anna', email: 'anna@example.net' });
	expect(zeilen.join('\n')).toContain('nennt keinen Namen');

	a.stand.person = { ...ANNA, name: 'Anna Neumann', email: 'neu@example.net' };
	expect(await abgleichen(anna)).toBe(true);
	expect(await stand()).toEqual({ name: 'Anna Neumann', email: 'neu@example.net' });
});

it('Aus einer gescheiterten Abfrage kommen keine Werte ins Log', async () => {
	const f = Object.assign(new Error('Failed query: insert into x values ($1)\nparams: geheim'), { query: 'insert', params: ['geheim'], cause: new Error('duplicate key') });
	expect(woran(f)).toBe('Datenbank, duplicate key');
	expect(woran('nur Text')).toBe('nur Text');
	// Was `fetch` zu einem Schlüssel mit Umbruch und zu einem Passwort in der Adresse sagt.
	const nicht_geholt = async (url: string, authorization?: string) => woran(await fetch(url, { headers: authorization ? { authorization } : {} }).catch((e) => e));
	expect(await nicht_geholt('http://127.0.0.1:9/', 'Bearer geheim\n"zweite" Zeile')).toBe('Headers.append: Der Schlüssel enthält einen Umbruch oder ein Zeichen, das nicht hineingehört.');
	expect(await nicht_geholt('http://name:ge@heim@127.0.0.1:9/x')).toBe('Request cannot be constructed from a URL that includes credentials: http://…@127.0.0.1:9/x');
	expect(woran(new Error('erste\nzweite Zeile'))).toBe('erste zweite Zeile');
});

it('Unter einer eingetippten Adresse: niemand da, oder ein Zertifikat aus einer eigenen Stelle', () => {
	const weg = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(''), { code }) });
	expect(keine_antwort(weg('ECONNREFUSED'))).toBe('Unter dieser Adresse antwortet niemand.');
	expect(keine_antwort(weg('CERT_HAS_EXPIRED'))).toBe('Unter dieser Adresse antwortet niemand.');
	expect(keine_antwort(weg('UNABLE_TO_GET_ISSUER_CERT_LOCALLY'))).toContain('NODE_EXTRA_CA_CERTS');
});

it.each([[false, false], ['false', false], [true, true], ['true', true], [undefined, true]])('email_verified: %j gilt als bestätigt: %s', (email_verified, bestaetigt) => {
	expect(ansprueche_lesen({ sub: 's', email: 'anna@example.net', email_verified }).email_bestaetigt).toBe(bestaetigt);
});
