/**
 * Wer wo hineinkommt (hooks.server.ts): Schlüssel nur auf den Wegen für
 * Programme und nur mit dem richtigen Bereich, Seiten nur mit Sitzung.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db';
import { alarm, apiSchluessel, benutzer, sitzung } from '#lib/server/db/schema';
import { schluessel_anlegen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { sitzungs_hash } from '#lib/server/auth';
import { handle } from '../src/hooks.server';
import * as alarme_weg from '../src/routes/api/v1/alarme/+server';
import * as info_weg from '../src/routes/api/v1/info/+server';
import * as eingang_weg from '../src/routes/eingang/+server';
import * as metrik_weg from '../src/routes/metrics/+server';
import { fangen, leeren } from './hilfe';

beforeEach(leeren);

const WEGE: Record<string, Record<string, (e: any) => any>> = {
	'/api/v1/alarme': alarme_weg,
	'/api/v1/info': info_weg,
	'/eingang': eingang_weg,
	'/metrics': metrik_weg
};

/** Schickt eine Anfrage durch `handle` wie SvelteKit. Unbekannte Wege antworten mit „seite“. */
async function anfrage(methode: string, pfad: string, o: { schluessel?: string; cookie?: string; koerper?: unknown } = {}) {
	const url = new URL(pfad, 'https://vink.test');
	const event = {
		url,
		request: new Request(url, {
			method: methode,
			headers: { ...(o.schluessel ? { authorization: `Bearer ${o.schluessel}` } : {}), 'content-type': 'application/json' },
			body: o.koerper === undefined ? undefined : typeof o.koerper === 'string' ? o.koerper : JSON.stringify(o.koerper)
		}),
		cookies: { get: () => o.cookie, set: () => {}, delete: () => {} },
		locals: {}
	};
	const { wert, wurf } = await fangen(async () => handle({ event, resolve: async (e: any) => WEGE[url.pathname]?.[methode]?.(e) ?? new Response('seite') } as any));
	if (wurf) return { status: wurf.status, ziel: wurf.location };
	const text = await (wert as Response).text();
	return { status: (wert as Response).status, text, json: text.startsWith('{') ? JSON.parse(text) : null };
}

describe('Ohne Anmeldung', () => {
	it.each(['/anmelden', '/einrichten', '/passwort/abc', '/api/v1/anklopfen'])('nimmt %s nur kurze Anfragen an', async (weg) => {
		expect((await anfrage('POST', weg, { koerper: { name: 'x'.repeat(200) } })).status).toBe(200);
		expect((await anfrage('POST', weg, { koerper: { name: 'x'.repeat(200_000) } })).status).toBe(413);
	});
	it('mit Schlüssel geht mehr: Ein Alertmanager schickt viele Alarme auf einmal', async () => {
		const alerts = Array.from({ length: 300 }, (_, i) => ({ status: 'firing', labels: { alertname: `A${i}` }, annotations: { description: 'x'.repeat(500) } }));
		expect((await anfrage('POST', '/eingang', { schluessel: 'fester-schluessel', koerper: { version: '4', status: 'firing', alerts } })).status).toBe(200);
	});
});

const neu = async (bereich: 'melden' | 'lesen' | 'haushalt') => schluessel_anlegen({ name: bereich, bereich });
const STAND = { alarme: [{ labels: { alertname: 'A', host: 'nas' }, annotations: { description: 'x' } }] };

describe('Schlüssel', () => {
	it('dürfen genau, was ihr Bereich sagt', async () => {
		const k = { melden: (await neu('melden')).klartext, lesen: (await neu('lesen')).klartext, haushalt: (await neu('haushalt')).klartext, fest: 'fester-schluessel' };
		const status = async (methode: string, pfad: string, koerper?: unknown) =>
			Object.fromEntries(await Promise.all(Object.entries(k).map(async ([n, s]) => [n, (await anfrage(methode, pfad, { schluessel: s, koerper })).status])));
		expect(await status('GET', '/api/v1/info')).toEqual({ melden: 200, lesen: 200, haushalt: 200, fest: 200 });
		expect(await status('GET', '/api/v1/alarme')).toEqual({ melden: 403, lesen: 200, haushalt: 200, fest: 403 });
		expect(await status('PUT', '/api/v1/alarme', STAND)).toEqual({ melden: 200, lesen: 403, haushalt: 200, fest: 200 });
		expect(await status('GET', '/metrics')).toEqual({ melden: 403, lesen: 200, haushalt: 200, fest: 403 });
		expect(await status('POST', '/eingang', { status: 'firing', alerts: [] })).toEqual({ melden: 200, lesen: 403, haushalt: 200, fest: 200 });
		const nur = { lesen: { melden: 403, lesen: 200, haushalt: 200, fest: 403 }, voll: { melden: 403, lesen: 403, haushalt: 200, fest: 403 } };
		for (const pfad of ['/api/v1/stumm', '/api/v1/ereignisse', '/api/v1/verbund', '/api/v1/alarme/1']) expect(await status('GET', pfad), pfad).toEqual(nur.lesen);
		for (const [methode, pfad] of [['POST', '/api/v1/stumm'], ['DELETE', '/api/v1/stumm/x'], ['POST', '/api/v1/wartung'], ['DELETE', '/api/v1/wartung']]) {
			expect(await status(methode, pfad), `${methode} ${pfad}`).toEqual(nur.voll);
		}
		// Eine verbundene App erneuert und trennt ihre Verbindung mit dem eigenen Schlüssel; ob es ihre ist, prüft der Weg (api.test.ts).
		for (const [methode, pfad] of [['POST', '/api/v1/verbund'], ['DELETE', '/api/v1/verbund/pleje']]) {
			expect(await status(methode, pfad), `${methode} ${pfad}`).toEqual({ melden: 200, lesen: 403, haushalt: 200, fest: 200 });
		}
		// Was noch dazukommt, darf erst einmal nur der volle Zugriff.
		expect(await status('POST', '/api/v1/neues')).toEqual({ melden: 403, lesen: 403, haushalt: 200, fest: 403 });
	});

	it('Pleje darf mit dem Schlüssel aus dem Verbund nachsehen, ob Vink es noch kennt, und sonst nichts lesen', async () => {
		const { klartext: schluessel } = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
		expect((await anfrage('GET', '/api/v1/verbund', { schluessel })).status).toBe(200);
		for (const pfad of ['/api/v1/alarme', '/api/v1/stumm', '/api/v1/ereignisse', '/metrics']) expect((await anfrage('GET', pfad, { schluessel })).status, pfad).toBe(403);
	});

	it('Für Alertmanager gibt sich damit niemand aus: Sonst erklärte Plejes Schlüssel dessen Alarme für behoben', async () => {
		const alarm_am = (status: 'firing' | 'resolved') => ({
			version: '4', groupKey: '{}:{}', status, receiver: 'vink', groupLabels: {}, commonLabels: {}, commonAnnotations: {}, externalURL: '',
			alerts: [{ status, labels: { alertname: 'Rauchmelder', severity: 'critical' }, annotations: {}, startsAt: '2026-12-30T12:00:00Z', endsAt: status === 'resolved' ? '2026-12-30T12:05:00Z' : '0001-01-01T00:00:00Z', fingerprint: 'abc' }]
		});
		const { klartext: hand } = await neu('melden');
		const { klartext: plejes } = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
		const stand = async () => (await db.select({ z: alarm.zustand }).from(alarm)).map((a) => a.z);
		await anfrage('POST', '/eingang', { schluessel: hand, koerper: alarm_am('firing') });
		expect((await anfrage('POST', '/eingang', { schluessel: plejes, koerper: alarm_am('resolved') })).status).toBe(403);
		expect(await stand()).toEqual(['feuert']);
		// Mit einem neuen Schlüssel von Hand geht es weiter. Alertmanager soll seinen wechseln können.
		const { klartext: danach } = await neu('melden');
		await anfrage('POST', '/eingang', { schluessel: danach, koerper: alarm_am('resolved') });
		expect(await stand()).toEqual(['behoben']);
	});

	it('ohne oder mit falschem Schlüssel 401 als JSON, nie eine Umleitung', async () => {
		for (const [methode, pfad] of [['GET', '/api/v1/info'], ['PUT', '/api/v1/alarme'], ['POST', '/eingang'], ['GET', '/metrics']]) {
			expect(await anfrage(methode, pfad)).toMatchObject({ status: 401, json: { fehler: expect.any(String) } });
			expect((await anfrage(methode, pfad, { schluessel: 'vink_' + 'x'.repeat(32) })).status).toBe(401);
		}
	});

	it('öffnen keine Seite', async () => {
		const { klartext } = await neu('haushalt');
		expect(await anfrage('GET', '/aktiv', { schluessel: klartext })).toEqual({ status: 303, ziel: '/anmelden?weiter=%2Faktiv' });
		expect((await anfrage('GET', '/live', { schluessel: klartext })).status).toBe(401);
	});

	it('liegen nur als Prüfsumme in der Datenbank', async () => {
		const { klartext } = await neu('melden');
		const [z] = await db.select().from(apiSchluessel);
		expect(JSON.stringify(z)).not.toContain(klartext);
		expect(klartext.startsWith(z.anfang)).toBe(true);
	});

	it('beenden beim Widerruf, was ihr Absender noch feuern ließ', async () => {
		const { id, klartext } = await neu('melden');
		await anfrage('PUT', '/api/v1/alarme', { schluessel: klartext, koerper: STAND });
		expect(await schluessel_widerrufen(id)).toBe(true);
		expect((await db.select().from(alarm))[0].zustand).toBe('behoben');
		expect((await anfrage('GET', '/api/v1/info', { schluessel: klartext })).status).toBe(401);
	});
});

describe('Schnittstelle', () => {
	it('sagt, wer antwortet', async () => {
		const { klartext } = await neu('melden');
		const { json } = await anfrage('GET', '/api/v1/info', { schluessel: klartext });
		expect(json).toEqual({
			app: 'vink',
			version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
			instanz_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
			haushalt_name: null,
			link: 'https://vink.test',
			ha_pfad: null,
			bereich: 'melden',
			funktionen: { alertmanager: false, regeln: false, messwerte: false, web_push: false, ersatzweg: false, oidc: true, pleje: false, home_assistant: false }
		});
		expect((await anfrage('GET', '/api/v1/info', { schluessel: klartext })).json.instanz_id).toBe(json.instanz_id);
	});

	it('nimmt einen Stand an und gibt ihn zurück', async () => {
		const { klartext } = await neu('haushalt');
		expect((await anfrage('PUT', '/api/v1/alarme', { schluessel: klartext, koerper: STAND })).json).toEqual({ feuernd: 1, neu: 1, behoben: 0 });
		const { json } = await anfrage('GET', '/api/v1/alarme', { schluessel: klartext });
		expect(json).toMatchObject({ zahlen: { alle: 1, laut: 1, kritisch: 0 }, alarme: [{ name: 'A', titel: 'A', text: 'x', schwere: 'warning', stumm: false, link: expect.stringMatching(/^https:\/\/vink\.test\/alarm\/\d+$/) }] });
	});

	it('erklärt falsche Eingaben', async () => {
		const { klartext } = await neu('melden');
		expect(await anfrage('PUT', '/api/v1/alarme', { schluessel: klartext, koerper: 'kein json' })).toMatchObject({ status: 400, json: { fehler: 'Bitte JSON senden.' } });
		expect(await anfrage('PUT', '/api/v1/alarme', { schluessel: klartext, koerper: { alarme: [{}] } })).toMatchObject({ status: 400 });
		expect(await anfrage('POST', '/eingang', { schluessel: klartext, koerper: { hallo: 1 } })).toMatchObject({ status: 400 });
	});

	it('liefert Zahlen im Format von Prometheus', async () => {
		const { klartext } = await neu('lesen');
		const { text } = await anfrage('GET', '/metrics', { schluessel: klartext });
		expect(text).toMatch(/^# HELP vink_aktiv /);
		expect(text).toContain('vink_aktiv{art="alle"} 0\n');
		expect(text).toMatch(/\nvink_metriken_zeitstempel \d{10}\n$/);
	});
});

describe('Seiten', () => {
	it('ohne Sitzung zur Anmeldung, mit Sitzung hinein', async () => {
		expect(await anfrage('GET', '/alarm/3?von=/verlauf')).toEqual({ status: 303, ziel: '/anmelden?weiter=%2Falarm%2F3%3Fvon%3D%2Fverlauf' });
		const [b] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning();
		await db.insert(sitzung).values({ id: sitzungs_hash('s1'), benutzerId: b.id, laeuftAbAm: new Date(Date.now() + 80 * 86400_000) });
		expect(await anfrage('GET', '/aktiv', { cookie: 's1' })).toMatchObject({ status: 200, text: 'seite' });
		// Eine Sitzung darf lesen, aber nicht als Absender melden.
		expect((await anfrage('GET', '/api/v1/alarme', { cookie: 's1' })).status).toBe(200);
		expect((await anfrage('PUT', '/api/v1/alarme', { cookie: 's1', koerper: STAND })).status).toBe(401);
	});

	it('offen ist nur, was offen sein muss, und nichts, was ähnlich heißt', async () => {
		for (const p of ['/anmelden', '/anmelden/oidc', '/einrichten', '/einladung/abc', '/passwort/abc', '/gesundheit', '/service-worker.js']) {
			expect((await anfrage('GET', p)).status, p).toBe(200);
		}
		for (const p of ['/', '/aktiv', '/einstellungen', '/anmeldenx', '/einrichten2', '/benutzerbild/1']) {
			expect((await anfrage('GET', p)).status, p).toBe(303);
		}
	});
});
