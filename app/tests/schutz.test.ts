/**
 * Was hereinkommt, darf nichts umwerfen, und wer nichts darf, kostet auch
 * nichts: Schutz-Kopfzeilen, Rechenzeit erst nach der Prüfung, getrennte
 * Bremsen, unmögliche Kennungen und Körper auf jedem Weg.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { ansprueche_lesen, sitzungs_hash } from '#lib/server/auth';
import { json_abrufen, ziel_aufteilen } from '#lib/server/abruf';
import { schluessel_anlegen, schluessel_aufloesen } from '#lib/server/api_schluessel';
import { bereich_sichern } from '#lib/server/bereiche';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung, sitzung } from '#lib/server/db/schema';
import { einladung_anlegen } from '#lib/server/einladung';
import { erstes_konto_anlegen, konto_mit_einladung, KontoFehler, oidc_darf_anlegen } from '#lib/server/konten';
import { bremse_zuruecksetzen, lokal_anmelden, passwort_hashen } from '#lib/server/passwort';
import { passwort_link_anlegen, passwort_link_lesen, passwort_neu_setzen, person_entfernen, person_zurueckholen, PersonFehler } from '#lib/server/personen';
import { passwort_aendern } from '#lib/server/profil';
import { verbinden as verbinden_mit_probe } from '#lib/server/verbindungen';
import { handle } from '../src/hooks.server';
import { load as alarm_laden, actions as alarm_aktionen } from '../src/routes/alarm/[id]/+page.server';
import { GET as kurve } from '../src/routes/alarm/[id]/kurve/+server';
import { actions as aktiv_aktionen } from '../src/routes/aktiv/+page.server';
import { GET as ein_alarm } from '../src/routes/api/v1/alarme/[id]/+server';
import { POST as stummschalten } from '../src/routes/api/v1/stumm/+server';
import { POST as wartung } from '../src/routes/api/v1/wartung/+server';
import { POST as verbund } from '../src/routes/api/v1/verbund/+server';
import { anmerkung_name } from '#lib/alarm';
import { passt } from '#lib/wartung';
import { actions as stumm_aktionen } from '../src/routes/stumm/+page.server';
import { actions as bereich_aktionen } from '../src/routes/einstellungen/bereiche/+page.server';
import { POST as eingang } from '../src/routes/eingang/+server';
import { POST as push_abmelden } from '../src/routes/push/abmelden/+server';
import { POST as push_anmelden } from '../src/routes/push/anmelden/+server';
import { POST as push_einstellen } from '../src/routes/push/einstellen/+server';
import { fangen, leeren } from './hilfe';

const { gerechnet } = vi.hoisted(() => ({ gerechnet: { mal: 0 } }));
vi.mock('hash-wasm', async (echt) => {
	const m = await echt<{ argon2id: (o: object) => unknown }>();
	return { ...m, argon2id: (o: object) => (gerechnet.mal++, m.argon2id(o)) };
});

const PASSWORT = 'richtig-langes-passwort';
const NEU = 'ganz-neues-passwort';
const konto = (benutzername = 'anna') => ({ anzeigename: 'Anna', benutzername, passwort: PASSWORT });

beforeEach(async () => {
	await leeren();
	bremse_zuruecksetzen();
	konfig_setzen({ oidc: null, lokal: true });
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
});
afterAll(() => konfig_setzen(undefined));

const person = async (benutzername: string) =>
	(await db.insert(benutzer).values({ benutzername, anzeigename: benutzername, passwortHash: await passwort_hashen(PASSWORT) }).returning())[0];

describe('Schutz-Kopfzeilen', () => {
	const kopf = async (pfad: string, o: { cookie?: string; schluessel?: string; antwort?: Response } = {}) => {
		const url = new URL(pfad, 'https://vink.test');
		const event = { url, request: new Request(url, { headers: o.schluessel ? { authorization: `Bearer ${o.schluessel}` } : {} }), cookies: { get: () => o.cookie, set: () => {}, delete: () => {} }, locals: {} };
		const r = await (handle as unknown as (x: object) => Promise<Response>)({ event, resolve: async () => o.antwort ?? new Response('seite') });
		return { status: r.status, kopf: Object.fromEntries(r.headers) };
	};
	const SCHUTZ = { 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };

	it('trägt jede Antwort: Seite, Schnittstelle und Ablehnung', async () => {
		const b = await person('anna');
		await db.insert(sitzung).values({ id: sitzungs_hash('s1'), benutzerId: b.id, laeuftAbAm: new Date(Date.now() + 80 * 86400_000) });
		const { klartext } = await schluessel_anlegen({ name: 'x', bereich: 'lesen' });
		expect(await kopf('/anmelden')).toMatchObject({ status: 200, kopf: SCHUTZ });
		expect(await kopf('/aktiv', { cookie: 's1' })).toMatchObject({ status: 200, kopf: SCHUTZ });
		expect(await kopf('/api/v1/alarme', { schluessel: klartext })).toMatchObject({ status: 200, kopf: SCHUTZ });
		expect(await kopf('/eingang', { schluessel: klartext })).toMatchObject({ status: 403, kopf: SCHUTZ });
		for (const p of ['/live', '/eingang', '/metrics', '/api/v1/info']) expect(await kopf(p)).toMatchObject({ status: 401, kopf: SCHUTZ });
	});

	it('lässt strengere stehen, wie die am Profilbild', async () => {
		const antwort = new Response('bild', { headers: { 'content-security-policy': "default-src 'none'; sandbox" } });
		expect((await kopf('/anmelden', { antwort })).kopf).toMatchObject({ 'content-security-policy': "default-src 'none'; sandbox", 'x-frame-options': 'DENY' });
	});
});

describe('Rechnen erst, wenn es sich lohnt', () => {
	const kosten = async (tun: () => Promise<unknown>) => {
		gerechnet.mal = 0;
		await tun();
		return gerechnet.mal;
	};

	it('/einrichten, wenn längst jemand da ist', async () => {
		await erstes_konto_anlegen(konto());
		expect(await kosten(() => expect(erstes_konto_anlegen(konto('ben'))).rejects.toThrow(/schon eingerichtet/))).toBe(0);
	});

	it('zwei beim Einrichten zugleich: genau ein Konto', async () => {
		const e = await Promise.allSettled(['anna', 'ben', 'cem'].map((n) => erstes_konto_anlegen(konto(n))));
		expect(e.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
		for (const x of e) if (x.status === 'rejected') expect(x.reason).toBeInstanceOf(KontoFehler);
		expect(await db.select().from(benutzer)).toHaveLength(1);
	});

	it('ein erfundener, benutzter oder abgelaufener Link zum neuen Passwort', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		expect(await kosten(() => expect(passwort_neu_setzen('x'.repeat(32), NEU)).rejects.toMatchObject({ status: 404 }))).toBe(0);
		const { token } = await passwort_link_anlegen(anna.id, ben.id);
		await passwort_neu_setzen(token, NEU);
		expect(await kosten(() => expect(passwort_neu_setzen(token, NEU)).rejects.toThrow(/schon neu gesetzt/))).toBe(0);
		const alt = await passwort_link_anlegen(anna.id, ben.id, new Date(Date.now() - 25 * 3600_000));
		expect(await kosten(() => expect(passwort_neu_setzen(alt.token, NEU)).rejects.toThrow(/abgelaufen/))).toBe(0);
	});

	it('eine Einladung lässt sich nur einmal einlösen, auch wenn zwei zugleich tippen', async () => {
		const anna = await person('anna');
		const { token } = await einladung_anlegen(anna.id);
		const e = await Promise.allSettled(['ben', 'cem'].map((n) => konto_mit_einladung(token, konto(n))));
		expect(e.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
		expect(await db.select().from(benutzer)).toHaveLength(2);
	});

	it('sind lokale Konten aus, öffnet auch ein alter Link nichts mehr', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		const { token } = await passwort_link_anlegen(anna.id, ben.id);
		konfig_setzen({ oidc: { issuer: 'https://sso.test', client_id: 'vink', name: 'SSO', anmeldung: 'eingeladen', gruppen: [], emails: [] }, lokal: false });
		await expect(passwort_neu_setzen(token, NEU)).rejects.toBeInstanceOf(PersonFehler);
		// Das sagt schon die Seite, nicht erst das Formular.
		expect((await passwort_link_lesen(token)).stand).toBe('unbekannt');
	});
});

/** Mit PGlite läuft alles nacheinander. Aussagekräftig ist das gegen eine Postgres mit mehreren Verbindungen. */
describe('Alles zugleich', () => {
	it('entfernen, zurückholen, neuer Link und neues Passwort warten nicht aufeinander', async () => {
		const [anna, ben, cem] = [await person('anna'), await person('ben'), await person('cem')];
		const fehler: string[] = [];
		const tun = (p: Promise<unknown>) => p.catch((f) => void (f instanceof PersonFehler || fehler.push(`${f.message} ${(f as { cause?: Error }).cause?.message ?? ''}`.slice(0, 200))));
		for (let i = 0; i < 25; i++) {
			await person_zurueckholen(anna.id, cem.id);
			const { token } = await passwort_link_anlegen(anna.id, ben.id);
			await Promise.all([
				tun(passwort_neu_setzen(token, NEU)),
				tun(person_entfernen(anna.id, cem.id)),
				tun(passwort_link_anlegen(anna.id, ben.id)),
				tun(passwort_link_anlegen(anna.id, cem.id)),
				tun(person_entfernen(anna.id, ben.id)),
				tun(person_zurueckholen(anna.id, ben.id))
			]);
		}
		expect(fehler).toEqual([]);
	});

	it('wer selbst nicht mehr dazugehört, holt niemanden zurück, auch nicht sich', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		await person_entfernen(ben.id, anna.id);
		// Eine Anfrage, die beim Entfernen schon an der Anmeldung vorbei war.
		await expect(person_zurueckholen(ben.id, ben.id)).rejects.toBeInstanceOf(PersonFehler);
		expect((await db.select().from(benutzer)).find((b) => b.id === ben.id)!.entferntAm).not.toBeNull();
		expect((await person_zurueckholen(ben.id, anna.id)).entferntAm).toBeNull();
	});
});

describe('Bremse', () => {
	it('wer von außen rät, sperrt niemanden aus, der drinnen sein Passwort ändert', async () => {
		const anna = await person('anna');
		for (let i = 0; i < 6; i++) await lokal_anmelden('anna', `falsch-falsch-${i}`, `fremd-${i}`);
		expect(await lokal_anmelden('anna', PASSWORT, 'daheim')).toMatchObject({ grund: 'gesperrt' });
		await passwort_aendern(anna, PASSWORT, NEU, undefined);
	});

	it('ein neues Passwort über den Link hebt beide Sperren auf', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		for (let i = 0; i < 6; i++) {
			await lokal_anmelden('anna', `falsch-falsch-${i}`, `fremd-${i}`);
			await passwort_aendern(anna, `falsch-falsch-${i}`, NEU, undefined).catch(() => undefined);
		}
		await passwort_neu_setzen((await passwort_link_anlegen(anna.id, ben.id)).token, NEU);
		await passwort_aendern(anna, NEU, PASSWORT, undefined);
		expect((await lokal_anmelden('anna', PASSWORT, 'daheim')).ok).toBe(true);
	});
});

describe('Gruppen vom Anbieter', () => {
	const regel = { anmeldung: 'eingeladen' as const, gruppen: ['technik'], emails: [] };
	it.each([
		['eine Liste', ['familie', 'technik'], true],
		['ein einzelner Text', 'technik', true],
		['ein anderer Text', 'technikmuseum', false],
		['eine Kommaliste ist kein Name', 'familie,technik', false],
		['keine', undefined, false]
	])('%s', (_, groups, darf) => {
		expect(oidc_darf_anlegen(regel, ansprueche_lesen({ sub: '1', groups }))).toBe(darf);
	});
});

/** Ruft einen Weg oder eine Aktion auf und gibt den Status zurück, wie ihn der Browser sähe. 500, wenn etwas durchschlägt. */
async function status(weg: unknown, o: { params?: Record<string, string>; koerper?: unknown; formular?: Record<string, string>; roh?: string; locals?: object } = {}): Promise<number> {
	const url = new URL('https://vink.test/x');
	const body = o.formular ? new URLSearchParams(o.formular) : (o.roh ?? JSON.stringify(o.koerper));
	const { wert, wurf } = await fangen(() =>
		(weg as (e: RequestEvent) => unknown)({ url, params: o.params ?? {}, request: new Request(url, body === undefined ? {} : { method: 'POST', body }), depends: () => {}, locals: o.locals ?? {}, cookies: { get: () => undefined } } as unknown as RequestEvent)
	);
	if (wurf) return wurf.status ?? 500;
	return (wert as { status?: number } | undefined)?.status ?? 200;
}

describe('Kennungen, die es nicht geben kann', () => {
	it.each(['0', '-1', 'abc', '1.5', '2147483648', '99999999999999999999', '1e30', 'NaN', ' '])('Alarm „%s“: 404, kein Fehler im Server', async (id) => {
		const locals = { benutzer: { benutzername: 'anna' } };
		expect(await status(alarm_laden, { params: { id } })).toBe(404);
		expect(await status(kurve, { params: { id } })).toBe(404);
		for (const a of ['stummschalten', 'pleje', 'beenden'] as const) expect(await status(alarm_aktionen[a], { params: { id }, formular: { dauer: '1h', was: 'liste' }, locals }), a).toBe(404);
		expect(await status(aktiv_aktionen.stumm, { formular: { id }, locals })).toBe(404);
		expect([400, 404]).toContain(await status(ein_alarm, { params: { id } }));
	});

	it('Bereich', async () => {
		for (const id of ['99999999999', '2147483648', '1e30']) {
			for (const a of ['loeschen', 'verschieben'] as const) expect(await status(bereich_aktionen[a], { formular: { id } }), a).toBe(404);
			expect(await status(bereich_aktionen.sichern, { formular: { id, name: 'X', gruppen: '["a"]' } })).toBe(404);
		}
		// Ohne Kennung ist es ein neuer, auch mit Zeichen, die keine Datenbank nimmt.
		expect(await status(bereich_aktionen.sichern, { formular: { id: '', name: 'X\u0000', gruppen: '["a\\u0000"]', label_name: 'q', label_wert: 'w\u0000' } })).toBe(200);
		await expect(bereich_sichern(1, { name: 'Y', gruppen: ['a'], label: null })).resolves.toBe(1);
	});
});

const SELTSAM: unknown[] = [null, true, 5, 'x', [], [null], {}, { toString: 1 }, { valueOf: null, toString: null }];

describe('Mitteilungen an- und abmelden', () => {
	const GUT = { anmeldung: { endpoint: 'https://push.example.org/a', keys: { p256dh: 'p', auth: 'a' } }, geraetename: 'iPhone' };
	let locals: { benutzer: typeof benutzer.$inferSelect };
	beforeEach(async () => void (locals = { benutzer: await person('anna') }));

	it('nimmt nur, was eine Anmeldung ist', async () => {
		expect(await status(push_anmelden, { koerper: GUT, locals })).toBe(200);
		for (const x of SELTSAM) {
			for (const koerper of [x, { anmeldung: x }, { anmeldung: { ...GUT.anmeldung, endpoint: x } }, { anmeldung: { ...GUT.anmeldung, keys: x } }, { anmeldung: { ...GUT.anmeldung, keys: { p256dh: x, auth: 'a' } } }]) {
				if (koerper === 'x' || JSON.stringify(koerper) === JSON.stringify({ anmeldung: { ...GUT.anmeldung, keys: { p256dh: 'x', auth: 'a' } } })) continue;
				expect(await status(push_anmelden, { koerper, locals }), JSON.stringify(koerper)).toBe(400);
			}
			expect(await status(push_anmelden, { koerper: { ...GUT, geraetename: x }, locals }), JSON.stringify(x)).toBe(200);
		}
		expect(await status(push_anmelden, { roh: 'kein json', locals })).toBe(400);
		expect(await db.select().from(pushAnmeldung)).toHaveLength(1);
	});

	it.each(['http://192.168.1.1/x', 'http://push.example.org/x', 'ftp://push.example.org', 'javascript:alert(1)', 'push.example.org', 'https://', 'https://192.168.1.1/', 'https://3232235777/', 'https://[::1]/', 'https://localhost:8006/', 'https://nas/', 'https://drucker.local/', 'https://nas.fritz.box/', 'https://vink.example.ts.net/', 'https://a:b@example.org/', 'https://example.org:8443/'])('„%s“ ist kein Push-Dienst', async (endpoint) => {
		expect(await status(push_anmelden, { koerper: { anmeldung: { ...GUT.anmeldung, endpoint } }, locals })).toBe(400);
		expect(await db.select().from(pushAnmeldung)).toHaveLength(0);
	});

	it.each(['https://web.push.apple.com/x', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x', 'https://ntfy.example.org/up?x=1'])('„%s“ schon', async (endpoint) => {
		expect(await status(push_anmelden, { koerper: { anmeldung: { ...GUT.anmeldung, endpoint } }, locals })).toBe(200);
	});

	it('Abmelden und Einstellen ebenso', async () => {
		await status(push_anmelden, { koerper: GUT, locals });
		for (const x of SELTSAM) {
			for (const weg of [push_abmelden, push_einstellen]) {
				expect(await status(weg, { koerper: x, locals }), JSON.stringify(x)).toBe(400);
				if (typeof x !== 'string') expect(await status(weg, { koerper: { endpunkt: x, umfang: 'alle' }, locals }), JSON.stringify(x)).toBe(400);
			}
			// Was `null` heißt, ist nur bei der Ruhe erlaubt: aus.
			if (x !== null) expect(await status(push_einstellen, { koerper: { endpunkt: GUT.anmeldung.endpoint, ruhe: x }, locals }), JSON.stringify(x)).toBe(400);
		}
		expect(await db.select().from(pushAnmeldung)).toMatchObject([{ umfang: 'alle', ruheVon: null }]);
	});
});

describe('Schnittstelle', () => {
	it('unmögliche Zeichen sind kein Ausfall von Alertmanager', async () => {
		const s = (await schluessel_aufloesen((await schluessel_anlegen({ name: 'HA', bereich: 'haushalt' })).klartext))!;
		const locals = { schluessel: s };
		expect(await status(stummschalten, { koerper: { name: 'A\u0000B', minuten: 5 }, locals })).toBe(200);
		expect(await status(wartung, { koerper: { minuten: 5, anlass: 'Um\ud83dbau\u0000' }, locals })).toBe(200);
		expect(await status(verbund, { koerper: { app: 'home_assistant', link: 'https://ha.example.net/\u0000' }, locals })).toBe(200);
	});

	it('der Webhook lehnt Unsinn ab, statt zu stolpern', async () => {
		const locals = { schluessel: { id: 'umgebung' } };
		const alarm = { status: 'firing', labels: { alertname: 'A' }, startsAt: '2026-12-20T10:00:00Z' };
		for (const x of SELTSAM) {
			for (const koerper of [x, { status: 'firing', alerts: x }, { status: x, alerts: [alarm] }, { status: 'firing', alerts: [x] }]) {
				if (Array.isArray((koerper as { alerts?: unknown })?.alerts) && (koerper as { alerts: unknown[] }).alerts.length === 0) continue;
				expect(await status(eingang, { koerper, locals }), JSON.stringify(koerper)).toBe(400);
			}
			for (const feld of ['startsAt', 'endsAt', 'fingerprint', 'generatorURL', 'annotations', 'dashboardURL']) {
				expect(await status(eingang, { koerper: { status: 'firing', alerts: [{ ...alarm, [feld]: x }] }, locals }), `${feld}: ${JSON.stringify(x)}`).toBe(200);
			}
			for (const feld of ['version', 'groupKey', 'groupLabels', 'commonLabels', 'commonAnnotations', 'truncatedAlerts', 'receiver', 'externalURL']) {
				expect(await status(eingang, { koerper: { status: 'firing', alerts: [alarm], [feld]: x }, locals }), `${feld}: ${JSON.stringify(x)}`).toBe(200);
			}
			expect(await status(eingang, { koerper: { status: 'firing', alerts: [{ ...alarm, labels: { alertname: 'A', x } }] }, locals }), `labels.x: ${JSON.stringify(x)}`).toBe(200);
		}
	});
});

describe('Was so heißt wie etwas aus JavaScript', () => {
	it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('„%s“ ist ein Name wie jeder andere', async (name) => {
		expect(anmerkung_name(name)).toBe(name);
		// Ein fehlendes Label ist leer.
		expect(passt([{ name, value: '.+', isRegex: true }], {})).toBe(false);
		expect(passt([{ name, value: '', isRegex: false }], {})).toBe(true);
		expect(await status(stumm_aktionen.verlaengern, { formular: { id: '00000000-0000-4000-8000-000000000000', um: name } })).toBe(400);
	});
});

describe('Quellen', () => {
	it('ein Passwort mit Prozentzeichen gilt, wie es dasteht', () => {
		expect(ziel_aufteilen({ url: 'https://anna:50%rabatt@host' }).kopf.authorization).toBe(`Basic ${Buffer.from('anna:50%rabatt').toString('base64')}`);
		expect(ziel_aufteilen({ url: 'https://anna:pa%20ss@host' }).kopf.authorization).toBe(`Basic ${Buffer.from('anna:pa ss').toString('base64')}`);
	});

	it('bricht die Antwort mittendrin ab, sagt Vink das, statt selbst umzufallen', async () => {
		const server = createServer((_, s) => {
			s.writeHead(200, { 'content-length': 100 });
			s.write('{"clu');
			setTimeout(() => s.destroy(), 5);
		});
		await new Promise<void>((f) => server.listen(0, '127.0.0.1', f));
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		await expect(json_abrufen({ url }, '/x')).rejects.toMatchObject({ name: 'AbrufFehler', status: 0 });
		await expect(verbinden_mit_probe('alertmanager', { url, token: null, link: null })).rejects.toMatchObject({ name: 'EingabeFehler', status: 422 });
		await new Promise((f) => server.close(f));
	});
});
