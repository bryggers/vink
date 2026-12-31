/**
 * Anklopfen statt Schlüssel kopieren (lib/server/klopfen.ts): finden, klopfen, erlauben, ablehnen, und alles, was dazwischenkommt.
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe. Womit sie läuft, steht in klopfen.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Partner } from '#lib/klopfen';
import { NAMEN, type App } from '#lib/nachbar';
import { ablehnen, erlauben, FRIST, gaeste, gefunden, klopfen, klopfen_vergessen, lage, zuruecknehmen } from '#lib/server/klopfen';
import { hier } from '#lib/server/klopfen_hier';

type Antwort = { status: number; daten: any };
type Verbindung = { url: string; schluessel: string; gegenseitig?: boolean; instanzId?: string | null };
export type Womit = {
	er: Partner;
	/**
	 * Zwischen Kvit und Styr hat nur eine Seite einen Schlüssel: Styr `gibt` ihn, Kvit `nimmt` ihn. Styr erkennt die Verbindung dann an der
	 * Kennung des Schlüssels, den es ausgestellt hat. Ohne Angabe hat jede einen von der anderen.
	 */
	einseitig?: 'gibt' | 'nimmt';
	/** Durch den Wächter bis zum Weg, mit Schlüssel oder ohne. */
	rufen: (methode: string, pfad: string, o?: { token?: string; body?: unknown }) => Promise<Antwort>;
	/** Leert alles und legt Anna an. */
	anfang: () => Promise<{ id: string; benutzername: string }>;
	/** `ORIGIN` und `EIGENE_ADRESSE`. */
	adressen: (origin: string, eigene?: string) => void;
	eintragen: (v: Verbindung) => Promise<unknown>;
	verbindung: () => Promise<(Verbindung & Record<string, unknown>) | null>;
	/** Alle Schlüssel, die für die andere App da sind. */
	schluessel: () => Promise<{ id: string }[]>;
	/** Stellt sie um so viele Millisekunden zurück. */
	altern: (ms: number) => Promise<unknown>;
	/** In den Einstellungen, was dort als Schlüssel dasteht. */
	widerrufen: (id: string) => Promise<unknown>;
	/** Beim Start: was von einem Klopfen übrig ist. */
	beim_start: () => Promise<unknown>;
	/** Was in den Einstellungen als Schlüssel dasteht. */
	liste: () => Promise<unknown[]>;
	/** Was der eigene Schlüssel darf, den die andere App im Tausch bekommt. */
	bereich: string;
	/** Dafür taugt der Schlüssel vom Klopfen nicht. */
	zu: [string, string][];
};

const warten = (ms: number) => new Promise((f) => setTimeout(f, ms));

type Ruf = { method: string; url: string; auth: string | null; typ: string | null; body: any };
type Reaktion = [number, object | string] | 'reißt ab';
export type Nebenan = {
	/** `neu` kennt das Klopfen, `alt` nur sein Manifest, `fremd` ist etwas anderes, `null`: nichts. */
	wie?: 'neu' | 'alt' | 'fremd' | null;
	/** Ist diese Adresse für die App ein Nachbar? */
	kennt?: (von: string | null) => boolean;
	antwort?: (k: { url: string; schluessel: string }) => Reaktion | Promise<Reaktion>;
	verbund?: Reaktion | (() => Reaktion | undefined | Promise<Reaktion | undefined>);
	absage?: () => Reaktion | undefined;
	info?: () => [number, object | string] | 'stumm' | undefined;
	/** Was sie antwortet, wenn sich jemand abmeldet. */
	trennen?: () => [number, object | string] | 'stumm' | undefined;
	vorher?: () => Promise<unknown>;
};
/** Der eine taugt nur zum Klopfen, den anderen gibt es im Tausch dafür. */
export const seine = (app: App) => ({ KLOPF: `${app}_${'k'.repeat(32)}`, KEY: `${app}_${'a'.repeat(32)}` });
/** Bekommt Kvit einen Schlüssel gebracht, meldet es sich damit gleich an. */
let meldet_sich: ((body: any) => Promise<unknown>) | null = null;
/** Was nebenan steht: unter jeder Adresse die App, nach der sie heißt. */
export function nebenan(o: Nebenan = {}) {
	const rufe: Ruf[] = [];
	const wie = o.wie === undefined ? 'neu' : o.wie;
	const oder_ab = (r: Reaktion) => {
		if (r === 'reißt ab') throw new TypeError('fetch failed');
		return j(...r);
	};
	const j = (status: number, d: unknown) => new Response(typeof d === 'string' ? d : JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
	vi.stubGlobal('fetch', async (ziel: string | URL, init: RequestInit = {}) => {
		const url = new URL(String(ziel));
		const r: Ruf = { method: init.method ?? 'GET', url: url.href, auth: new Headers(init.headers).get('authorization'), typ: new Headers(init.headers).get('content-type'), body: typeof init.body === 'string' ? JSON.parse(init.body) : null };
		rufe.push(r);
		await o.vorher?.();
		// Im internen Docker-Netz lauschen alle auf demselben Port.
		if (url.hostname.endsWith('-intern') && url.port !== '3000') throw new TypeError('fetch failed');
		const app = url.hostname.split('.')[0].replace('-intern', '') as App;
		if (!wie || !(app in NAMEN)) throw new TypeError('fetch failed');
		const { KLOPF, KEY } = seine(app);
		const was = `${r.method} ${url.pathname}`;
		if (was === 'GET /manifest.webmanifest') return j(200, { name: wie === 'fremd' ? 'Etwas anderes' : NAMEN[app] });
		if (wie !== 'neu') return was === 'GET /api/v1/anklopfen' ? j(wie === 'fremd' ? 200 : 401, wie === 'fremd' ? '<html>' : { fehler: 'nein' }) : j(404, {});
		if (was === 'GET /api/v1/anklopfen') return j(200, { app, nachbar: o.kennt?.(url.searchParams.get('von')) ?? true });
		if (was === 'POST /api/v1/anklopfen') return oder_ab((await o.antwort?.(r.body)) ?? [200, { app, bis: '2026-12-27T10:00:00Z' }]);
		if (was === 'DELETE /api/v1/anklopfen') return oder_ab(o.absage?.() ?? [200, { app, erledigt: true }]);
		if (was === 'GET /api/v1/info') {
			const eigen = o.info?.();
			if (eigen === 'stumm') throw new TypeError('fetch failed');
			if (eigen) return j(...eigen);
			const bereich = r.auth === `Bearer ${KLOPF}` ? 'klopfen' : r.auth === `Bearer ${KEY}` ? 'haushalt' : null;
			return bereich ? j(200, { app, version: '9.0.0', instanz_id: `${app}-1`, haushalt_name: null, link: url.origin, ha_pfad: null, funktionen: { kassenbons: true }, bereich }) : j(401, { fehler: 'nein' });
		}
		if (r.method === 'DELETE' && url.pathname.startsWith('/api/v1/verbund/')) {
			const eigen = o.trennen?.();
			if (eigen === 'stumm') throw new TypeError('fetch failed');
			if (eigen) return j(...eigen);
		}
		const eigene = was === 'POST /api/v1/verbund' ? ((typeof o.verbund === 'function' ? await o.verbund() : o.verbund) ?? null) : null;
		if (was === 'POST /api/v1/verbund' && !eigene) await meldet_sich?.(r.body);
		if (was === 'POST /api/v1/verbund') return oder_ab(eigene ?? [200, { app, instanz_id: `${app}-1`, version: '9.0.0', link: url.origin, gegenseitig: true, ...(r.body.brauche_schluessel ? { schluessel: KEY } : {}) }]);
		return j(200, {});
	});
	return { rufe, was: (w: string) => rufe.filter((r) => `${r.method} ${new URL(r.url).pathname}` === w) };
}

export function klopf_tests({ er, einseitig, rufen, anfang, adressen, eintragen, verbindung, schluessel, altern, widerrufen, beim_start, liste, bereich: eigener_bereich, zu }: Womit) {
	const ich = hier.app;
	const [ICH, ER] = [NAMEN[ich], NAMEN[er]];
	const [HIER, DORT] = [`https://${ich}.example.net`, `https://${er}.example.net`];
	const { KLOPF, KEY } = seine(er);
	/** Was nur geht, wenn jede Seite einen Schlüssel von der anderen hat. */
	const beidseitig = it.skipIf(einseitig);
	/** Ein Name für einen Schlüssel von drüben. Hat Styr keinen, ist es die Kennung des eigenen. */
	const key = (name: string) => (einseitig === 'gibt' ? `00000000-0000-4000-8000-${Buffer.from(name).toString('hex').slice(0, 12).padEnd(12, '0')}` : name);
	/** Der, mit dem es am Ende steht. */
	const SEINER = einseitig === 'gibt' ? expect.stringMatching(/^[0-9a-f-]{36}$/) : KEY;
	/** Anmeldungen drüben im Tausch gegen den Schlüssel vom Klopfen. Die von Kvit, dass es da ist, zählt nicht dazu. */
	const getauscht = (w: ReturnType<typeof nebenan>) => w.was('POST /api/v1/verbund').filter((r) => r.auth === `Bearer ${KLOPF}`);
	let anna: { id: string; benutzername: string };
	beforeEach(async () => {
		anna = await anfang();
		klopfen_vergessen();
		Object.assign(FRIST, { hinaus: 300_000, herein: 270_000, suchen: 200, pruefen: 200, fragen: 400, karte: 0, nochmal: [5, 5] });
		adressen(HIER);
		meldet_sich = einseitig === 'gibt' ? (body) => rufen('POST', '/api/v1/verbund', { token: body.schluessel, body: { app: er, url: DORT } }) : null;
		for (const m of ['log', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {});
	});
	afterEach(async () => {
		nebenan();
		const noch = await hier.verbindung(er);
		if (noch) await hier.trennen(er, noch);
		klopfen_vergessen();
		meldet_sich = null;
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const darf = async (token: string): Promise<string | null> => (await rufen('GET', '/api/v1/info', { token })).daten.bereich ?? null;
	/** So meldet sich die andere App, wenn dort jemand „Erlauben“ getippt hat (verbund.ts › einlassen dort). */
	const er_kommt = (token: string, mehr: object = {}) => rufen('POST', '/api/v1/verbund', { token, body: { app: er, url: DORT, schluessel: KEY, link: DORT, brauche_schluessel: true, ...mehr } });
	const er_sagt_ab = (key: string, gescheitert = false) => rufen('DELETE', '/api/v1/anklopfen', { body: { app: er, schluessel: key, gescheitert } });
	/** Mitten im „Erlauben“ wurde drüben getrennt: Dann hat sie noch keinen anderen Schlüssel. */
	const er_trennt = (token: string) => rufen('DELETE', `/api/v1/verbund/${er}`, { token });
	const WOANDERS = { url: 'https://woanders.example.org', schluessel: key('x_anderes') };
	const nichts = async () => expect([await verbindung(), await schluessel()]).toEqual([null, []]);

	describe('Finden', () => {
		const ihn = async () => (await gefunden()).filter((g) => g.app === er);
		it('findet eine später gestartete App beim nächsten Öffnen', async () => {
			FRIST.karte = 60_000;
			nebenan({ wie: null });
			expect(await ihn()).toEqual([]);
			nebenan();
			expect(await ihn()).toEqual([{ app: er, url: DORT, klopfen: true }]);
		});
		it('nennt, wer unter der Nachbaradresse antwortet, und ob er das Klopfen kennt', async () => {
			nebenan();
			expect(await ihn()).toEqual([{ app: er, url: DORT, klopfen: true }]);
			klopfen_vergessen();
			nebenan({ wie: 'alt' });
			expect(await ihn()).toEqual([{ app: er, url: DORT, klopfen: false }]);
		});
		it('findet niemanden, wo etwas anderes steht oder nichts, und fragt nicht nach dem, was schon verbunden ist', async () => {
			for (const wie of ['fremd', null] as const) {
				klopfen_vergessen();
				nebenan({ wie });
				expect(await ihn()).toEqual([]);
			}
			adressen('http://192.168.1.5:8443');
			const ohne = nebenan();
			expect([await ihn(), ohne.rufe]).toEqual([[], []]);
			adressen(HIER);
			await eintragen({ url: DORT, schluessel: key(KEY) });
			const w = nebenan();
			expect([await ihn(), w.rufe.filter((r) => r.url.startsWith(DORT))]).toEqual([[], []]);
		});
		it('fragt dort nur einmal, wo niemand antwortet: Der Name einer App, die es nicht gibt, hielte sonst die Suche nach den anderen auf', async () => {
			const w = nebenan({ wie: null });
			expect(await ihn()).toEqual([]);
			expect(w.rufe.filter((r) => r.url.startsWith(DORT)).map((r) => new URL(r.url).pathname)).toEqual(['/api/v1/anklopfen']);
		});
		it('benutzt von zwei Rückadressen zum selben Ziel die erkannte', async () => {
			const port = { pleje: 3100, styr: 3000, kvit: 3400, vink: 3300 };
			const alt = `http://${ich}.lan:${port[er]}`;
			const ziel = `http://${er}.lan:${port[er]}`;
			adressen(alt, `http://${ich}.lan:${port[ich]}`);
			const w = nebenan({ kennt: (von) => von === alt });
			expect(await ihn()).toEqual([{ app: er, url: ziel, klopfen: true }]);
			await klopfen(er, ziel, anna);
			expect(w.was('POST /api/v1/anklopfen').map((r) => r.body.url)).toEqual([alt]);
		});
		it('Antwortet sie unter zwei Adressen, steht die da, unter der sie aufmacht', async () => {
			adressen(HIER, `http://${ich}-intern:3000`);
			nebenan();
			expect(await ihn()).toEqual([{ app: er, url: `http://${er}-intern:3000`, klopfen: true }]);
			klopfen_vergessen();
			nebenan({ kennt: (von) => von === HIER });
			expect(await ihn()).toEqual([{ app: er, url: DORT, klopfen: true }]);
			klopfen_vergessen();
			nebenan({ kennt: () => false });
			expect((await ihn()).map((g) => g.klopfen)).toEqual([false]);
		});
		it('verrät ohne Anmeldung nur seinen Namen, und ob es aufmachte', async () => {
			expect((await rufen('GET', '/api/v1/anklopfen')).daten).toEqual({ app: ich, nachbar: false });
			for (const [von, nachbar] of [[DORT, true], [HIER, false], ['https://woanders.example.org', false], ['nein nein', false]] as const) expect((await rufen('GET', `/api/v1/anklopfen?von=${encodeURIComponent(von)}`)).daten, von).toEqual({ app: ich, nachbar });
		});
	});

	describe(`${ICH} klopft an`, () => {
		/** Klopft und gibt zurück, was drüben ankam. */
		async function los(w: ReturnType<typeof nebenan>) {
			await klopfen(er, DORT, anna);
			return w.was('POST /api/v1/anklopfen').at(-1)!.body as { schluessel: string; zahl: string; url: string };
		}
		it('Hat sie inzwischen jemand woanders verbunden, klopft es nicht erst, und das ist kein Fehler', async () => {
			await eintragen({ url: DORT, schluessel: key(KEY) });
			const w = nebenan();
			expect(await klopfen(er, DORT, anna)).toEqual({ stand: 'verbunden' });
			expect(w.was('POST /api/v1/anklopfen')).toEqual([]);
		});
		it('Der Schlüssel, der mitgeht, taugt nur zum Verbinden, und in den Einstellungen steht er nicht', async () => {
			const k = await los(nebenan());
			expect(k).toEqual({ app: ich, url: HIER, schluessel: expect.stringMatching(new RegExp(`^${ich}_`)), zahl: expect.stringMatching(/^[1-9]\d$/), wer: 'anna' });
			expect(await lage(er)).toMatchObject({ stand: 'wartet', zahl: k.zahl });
			expect(await darf(k.schluessel)).toBe('klopfen');
			for (const [m, p] of zu) expect((await rufen(m, p, { token: k.schluessel, body: m === 'GET' ? undefined : {} })).status, `${m} ${p}`).toBe(403);
			expect(await liste()).toEqual([]);
		});
		it('Wer mit ihm nachfragt, erfährt, bei wem es klopft. Kam sie damit herein, bei niemandem mehr', async () => {
			const k = await los(nebenan());
			const bei = async () => (await rufen('GET', '/api/v1/info', { token: k.schluessel })).daten.klopft_bei;
			expect(await bei()).toBe(er);
			await er_kommt(k.schluessel);
			expect(await bei()).toBeNull();
		});
		it('Drüben erlaubt es jemand: Die andere App bekommt einen eigenen Schlüssel, und der vom Klopfen endet trotzdem', async () => {
			Object.assign(FRIST, { hinaus: 700 });
			const k = await los(nebenan());
			const r = await er_kommt(k.schluessel);
			expect(r).toMatchObject({ status: 200, daten: { gegenseitig: true, ...(einseitig !== 'nimmt' ? { schluessel: expect.stringMatching(new RegExp(`^${ich}_`)) } : {}) } });
			expect([await lage(er), await verbindung()]).toMatchObject([{ stand: 'verbunden' }, { url: DORT, schluessel: SEINER, gegenseitig: true }]);
			await vi.waitFor(async () => expect(await darf(k.schluessel)).toBeNull(), 3000);
			if (einseitig === 'nimmt') expect(r.daten).not.toHaveProperty('schluessel');
			else expect(await darf(r.daten.schluessel)).toBe(eigener_bereich);
		});
		it('Mehr als sich eintragen kann sie damit nicht, auch wenn sie mehr verlangt', async () => {
			const k = await los(nebenan());
			await eintragen(WOANDERS);
			expect((await er_kommt(k.schluessel, { ersetzen: true })).status).toBe(409);
			expect(await verbindung()).toMatchObject(WOANDERS);
		});
		it('Verbunden wird die Adresse, bei der geklopft wurde, nicht die, die sie nennt. Woanders fragt auch niemand nach', async () => {
			const w = nebenan();
			const k = await los(w);
			expect((await er_kommt(k.schluessel, { url: 'http://127.0.0.1:5604' })).status).toBe(200);
			expect([await verbindung(), w.rufe.filter((r) => !r.url.startsWith(DORT))]).toMatchObject([{ url: DORT }, []]);
		});
		it.skipIf(einseitig === 'nimmt')('Es geht nur einmal: Hat jemand ihren neuen Schlüssel widerrufen, holt sie sich mit dem vom Klopfen keinen zweiten', async () => {
			const k = await los(nebenan());
			const neuer = (await er_kommt(k.schluessel)).daten.schluessel;
			for (const s of (await liste()) as { id: string }[]) await widerrufen(s.id);
			expect([await darf(neuer), (await er_kommt(k.schluessel)).status, await liste()]).toEqual([null, 409, []]);
		});
		it('Steht sie schon da und versucht es noch einmal, nimmt „Abbrechen“ trotzdem alles zurück', async () => {
			const k = await los(nebenan());
			await er_kommt(k.schluessel);
			expect((await er_kommt(k.schluessel, { schluessel: `${er}_${'z'.repeat(32)}` })).status).toBe(409);
			await zuruecknehmen(er);
			await nichts();
		});
		beidseitig('Reicht sie danach mit ihrem neuen Schlüssel einen anderen nach, nimmt „Abbrechen“ auch das zurück', async () => {
			const k = await los(nebenan());
			const ihrer = (await er_kommt(k.schluessel)).daten.schluessel;
			const nachgereicht = `${er}_${'z'.repeat(32)}`;
			nebenan({ info: () => [200, { app: er, version: '9.0.0', instanz_id: `${er}-1`, haushalt_name: null, link: DORT, ha_pfad: null, funktionen: {}, bereich: 'haushalt' }] });
			expect((await er_kommt(ihrer, { schluessel: nachgereicht })).status).toBe(200);
			expect(await verbindung()).toMatchObject({ schluessel: nachgereicht });
			await zuruecknehmen(er);
			await nichts();
			expect(await darf(ihrer)).toBeNull();
		});
		it('Trennt sie mit dem Schlüssel vom Klopfen, endet, was über ihn kam. Eine andere Verbindung bleibt', async () => {
			const k = await los(nebenan());
			await er_kommt(k.schluessel);
			expect((await er_trennt(k.schluessel)).status).toBe(200);
			await nichts();
			// Einmal war sie nie da, einmal schon, und beide Male hat inzwischen jemand von Hand eine andere eingetragen.
			for (const war_da of [false, true]) {
				const n = await los(nebenan());
				if (war_da) await er_kommt(n.schluessel);
				await eintragen(WOANDERS);
				expect((await er_trennt(n.schluessel)).status).toBe(200);
				expect([await darf(n.schluessel), await verbindung()]).toMatchObject([null, WOANDERS]);
				await hier.trennen(er, WOANDERS);
			}
		});
		it('Kommt ihre Absage erst an, wenn sich beide längst neu verbunden haben, bleibt die neue Verbindung stehen', async () => {
			const neu = { url: DORT, schluessel: key(`n_${er}`), gegenseitig: true };
			for (const absagen of [er_sagt_ab, er_trennt]) {
				const k = await los(nebenan());
				await er_kommt(k.schluessel);
				await eintragen(neu);
				expect((await absagen(k.schluessel)).status).toBe(200);
				expect([await darf(k.schluessel), await verbindung()]).toMatchObject([null, neu]);
				await hier.trennen(er, neu);
			}
		});
		it('Drüben lehnt es jemand ab, oder es geht dort schief: Das ist nicht dasselbe, und der Schlüssel endet so oder so', async () => {
			for (const [gescheitert, stand] of [[false, 'abgelehnt'], [true, 'gescheitert']] as const) {
				const k = await los(nebenan());
				expect((await er_sagt_ab(`${ich}_falsch`, gescheitert)).daten).toEqual({ app: ich, erledigt: false });
				expect((await er_sagt_ab(k.schluessel, gescheitert)).daten).toEqual({ app: ich, erledigt: true });
				expect(await lage(er)).toEqual({ stand });
				await nichts();
				expect((await er_kommt(k.schluessel)).status).toBe(401);
			}
		});
		it('Stand sie hier schon, und drüben ging es danach noch schief, ist hier auch wieder nichts', async () => {
			const k = await los(nebenan());
			await er_kommt(k.schluessel);
			await er_sagt_ab(k.schluessel, true);
			expect(await lage(er)).toEqual({ stand: 'gescheitert' });
			await nichts();
		});
		it('Tut dort niemand etwas, endet der Schlüssel von selbst, auch wenn jemand inzwischen von Hand verbunden hat', async () => {
			Object.assign(FRIST, { hinaus: 60 });
			const w = nebenan();
			const erster = await los(w);
			await vi.waitFor(async () => expect(await darf(erster.schluessel)).toBeNull());
			expect(await lage(er)).toEqual({ stand: 'abgelaufen' });
			const zweiter = await los(w);
			await eintragen({ url: DORT, schluessel: key(KEY) });
			await vi.waitFor(async () => expect(await darf(zweiter.schluessel)).toBeNull());
			expect(await verbindung()).toMatchObject({ url: DORT, schluessel: key(KEY) });
		});
		it('Ist die Zeit um, trennt ein „Abbrechen“ aus einem vergessenen Fenster nichts mehr', async () => {
			Object.assign(FRIST, { hinaus: 700 });
			const k = await los(nebenan());
			await er_kommt(k.schluessel);
			await vi.waitFor(async () => expect(await darf(k.schluessel)).toBeNull(), 3000);
			await zuruecknehmen(er);
			expect(await verbindung()).toMatchObject({ url: DORT, schluessel: SEINER });
		});
		it('Abbrechen nimmt den Schlüssel zurück und sagt es drüben, noch einmal, wenn es nicht ankam', async () => {
			const w = nebenan();
			const k = await los(w);
			await zuruecknehmen(er);
			expect(await darf(k.schluessel)).toBeNull();
			await vi.waitFor(() => expect(w.was('DELETE /api/v1/anklopfen').map((r) => r.body)).toEqual([{ app: ich, schluessel: k.schluessel, gescheitert: false }]));
			const holprig: (Reaktion | undefined)[] = ['reißt ab', [502, {}]];
			const v = nebenan({ absage: () => holprig.shift() });
			await los(v);
			await zuruecknehmen(er);
			await vi.waitFor(() => expect(v.was('DELETE /api/v1/anklopfen')).toHaveLength(3));
			await warten(20);
			expect(v.was('DELETE /api/v1/anklopfen')).toHaveLength(3);
		});
		it('Geht die Antwort aufs Klopfen verloren, sagt sie drüben ab: Vielleicht steht die Frage dort doch', async () => {
			for (const antwort of ['reißt ab', [502, '<html>']] as Reaktion[]) {
				const w = nebenan({ antwort: () => antwort });
				await expect(klopfen(er, DORT, anna)).rejects.toThrow(`${ER} antwortet nicht.`);
				expect(w.was('DELETE /api/v1/anklopfen').map((r) => r.body.schluessel)).toEqual([w.was('POST /api/v1/anklopfen')[0].body.schluessel]);
				await nichts();
			}
		});
		it('Hat drüben schon jemand erlaubt, bevor die verlorene Antwort hier fehlte, sind beide verbunden', async () => {
			const w = nebenan({ antwort: async (k) => (await er_kommt(k.schluessel), 'reißt ab' as const) });
			expect([await klopfen(er, DORT, anna), w.was('DELETE /api/v1/anklopfen')]).toEqual([{ stand: 'verbunden' }, []]);
		});
		it('Abgebrochen ist abgebrochen, auch wenn drüben im selben Augenblick jemand erlaubt: Danach steht nichts, und nichts gilt', async () => {
			const erste = await los(nebenan());
			const ab = performance.now();
			await er_kommt(erste.schluessel);
			const dauer = performance.now() - ab;
			await zuruecknehmen(er);
			await nichts();
			for (let i = 0; i < 20; i++) {
				const k = await los(nebenan({ vorher: () => warten(Math.random() * 3) }));
				const erlaubt = er_kommt(k.schluessel);
				await warten((dauer * i) / 16);
				await Promise.all([erlaubt, zuruecknehmen(er)]);
				expect([i, await verbindung(), await schluessel()]).toEqual([i, null, []]);
			}
		});
		it('Nimmt sie es nicht an, steht da, warum, und nichts bleibt liegen', async () => {
			nebenan({ antwort: () => [409, { fehler: `${ER} ist schon mit einem anderen ${ICH} verbunden.` }] });
			await expect(klopfen(er, DORT, anna)).rejects.toThrow(`schon mit einem anderen ${ICH}`);
			nebenan({ antwort: () => [409, { fehler: 'x'.repeat(5000) }] });
			await expect(klopfen(er, DORT, anna)).rejects.toThrow(/^x{200}$/);
			nebenan({ wie: 'alt' });
			await expect(klopfen(er, DORT, anna)).rejects.toThrow('nur von Hand');
			nebenan({ wie: null });
			await expect(klopfen(er, DORT, anna)).rejects.toThrow('antwortet gerade nicht');
			expect(await lage(er)).toEqual({ stand: 'vorbei' });
			await nichts();
		});
		it('Geklopft wird nur bei der Adresse, die dasteht, und bei keiner, die sie nicht selbst ausrechnet', async () => {
			adressen(HIER, `http://${ich}-intern:3000`);
			const w = nebenan({ kennt: (von) => von === HIER });
			for (const url of ['https://woanders.example.org', `http://${er}.example.net`, HIER, '']) await expect(klopfen(er, url, anna), url).rejects.toThrow('antwortet gerade nicht');
			expect(w.rufe).toEqual([]);
			await expect(klopfen(er, `http://${er}-intern:3000`, anna)).rejects.toThrow('nur von Hand');
			expect(w.rufe.filter((r) => !r.url.startsWith(`http://${er}-intern:3000/`))).toEqual([]);
			await klopfen(er, DORT, anna);
			expect(w.was('POST /api/v1/anklopfen').map((r) => [r.url, r.body.url])).toEqual([[`${DORT}/api/v1/anklopfen`, HIER]]);
		});
		it('Noch einmal klopfen löst das vorige ab. Tun es zwei zugleich, steht auf beiden Seiten dieselbe Zahl, und nur ein Schlüssel gilt', async () => {
			const w = nebenan({ vorher: () => warten(2) });
			await klopfen(er, DORT, anna);
			await Promise.all([klopfen(er, DORT, anna), klopfen(er, DORT, anna)]);
			const klopfer = w.was('POST /api/v1/anklopfen').map((r) => r.body);
			expect(klopfer).toHaveLength(3);
			expect(await lage(er)).toMatchObject({ zahl: klopfer[2].zahl });
			expect(await Promise.all(klopfer.map((k) => darf(k.schluessel)))).toEqual([null, null, 'klopfen']);
		});
		it('Wer sofort wieder abbricht, lässt drüben nichts stehen', async () => {
			const w = nebenan({ vorher: () => warten(2) });
			await Promise.all([klopfen(er, DORT, anna), zuruecknehmen(er)]);
			expect(await lage(er)).toEqual({ stand: 'vorbei' });
			await nichts();
			await vi.waitFor(() => expect(w.was('DELETE /api/v1/anklopfen')).toHaveLength(1));
		});
		it('Nach einem Neustart klopft niemand mehr: Der Schlüssel gilt nicht, auch wenn er noch daliegt', async () => {
			const k = await los(nebenan());
			klopfen_vergessen();
			expect((await er_kommt(k.schluessel)).status).toBe(409);
			await altern(301_000);
			expect((await er_kommt(k.schluessel)).status).toBe(401);
			await beim_start();
			await nichts();
		});
		it.skipIf(einseitig === 'gibt')('Auch beim Eintragen liest sie keine endlose Antwort', async () => {
			const k = await los(nebenan());
			nebenan({ info: () => [200, JSON.stringify({ app: er, version: '9.0.0', instanz_id: `${er}-1`, bereich: 'haushalt', x: 'x'.repeat(3 * 1024 * 1024) })] });
			expect((await er_kommt(k.schluessel)).status).toBe(422);
			expect(await verbindung()).toBeNull();
		});
	});

	describe(`Bei ${ICH} klopft es`, () => {
		const klopft = (mehr: object = {}) => rufen('POST', '/api/v1/anklopfen', { body: { app: er, url: DORT, schluessel: KLOPF, zahl: '47', wer: 'Anna', ...mehr } });
		const nr = async () => (await gaeste())[0].nr;
		it('Die Frage steht da, ohne den Schlüssel, und jemand bekommt Bescheid', async () => {
			const bescheid = vi.spyOn(hier, 'bescheid').mockResolvedValue(undefined);
			nebenan();
			expect(await klopft()).toMatchObject({ status: 200, daten: { app: ich } });
			expect(await gaeste()).toEqual([{ nr: expect.any(Number), app: er, ort: `${er}.example.net`, zahl: '47' }]);
			expect(bescheid.mock.calls).toEqual([[er, { titel: `${ER} möchte sich verbinden`, text: 'Zahl 47. Antippen zum Erlauben.', marke: `klopfen-${er}` }, 'Anna']]);
		});
		it('Erlauben tauscht den Klopfschlüssel gegen einen eigenen und verbindet beide Seiten, einmal', async () => {
			const w = nebenan();
			await klopft();
			const n = await nr();
			await erlauben(er, n, anna);
			expect(await verbindung()).toMatchObject({ url: DORT, schluessel: SEINER, gegenseitig: true, ...(einseitig ? {} : { instanzId: `${er}-1` }) });
			const [{ auth, body }] = w.was('POST /api/v1/verbund');
			expect([auth, body]).toMatchObject([`Bearer ${KLOPF}`, { app: ich, url: HIER, ...(einseitig === 'gibt' ? {} : { brauche_schluessel: true }) }]);
			if (einseitig === 'nimmt') expect(body).not.toHaveProperty('schluessel');
			else expect(await darf(body.schluessel)).toBe(eigener_bereich);
			expect(await gaeste()).toEqual([]);
			await erlauben(er, n, anna);
			expect(w.was('POST /api/v1/verbund')).toHaveLength(1);
		});
		it('Sie trägt sich drüben mit der Adresse ein, unter der sie dort bekannt ist, auch wenn EIGENE_ADRESSE eine andere ist', async () => {
			adressen(HIER, `http://${ich}-intern:3000`);
			const w = nebenan();
			await klopft();
			await erlauben(er, await nr(), anna);
			expect(w.was('POST /api/v1/verbund').map((r) => r.body.url)).toEqual([HIER]);
		});
		it('Tippen zwei zugleich, geschieht es einmal, und beide erfahren dasselbe', async () => {
			const w = nebenan({ vorher: () => warten(2) });
			await klopft();
			const n = await nr();
			const beide = async () => (await Promise.allSettled([erlauben(er, n, anna), erlauben(er, n, anna)])).map((b) => (b.status === 'rejected' ? b.reason.message : 'verbunden'));
			expect([await beide(), w.was('POST /api/v1/verbund').length]).toEqual([['verbunden', 'verbunden'], 1]);
			await hier.trennen(er, (await hier.verbindung(er))!);
			expect(await beide()).toEqual(Array(2).fill(`${ER} klopft nicht mehr. Bitte dort noch einmal auf „Verbinden“ tippen.`));
		});
		it('Klopft es mit diesem Schlüssel woanders oder nirgends mehr, klingelt es hier nicht, und die Verbindung bleibt', async () => {
			const da = { url: DORT, schluessel: key(KEY), gegenseitig: true };
			await eintragen(da);
			const sagt = (klopft_bei: unknown) => nebenan({ info: () => [200, { app: er, version: '9.0.0', instanz_id: `${er}-1`, link: DORT, bereich: 'klopfen', klopft_bei }] });
			for (const bei of ['woanders', null]) {
				sagt(bei);
				// Öfter als zehnmal: Mitgezählt wird es nicht.
				for (let i = 0; i < 11; i++) expect(await klopft()).toMatchObject({ status: 422, daten: { fehler: `Unter dieser Adresse klopft gerade kein ${ER}.` } });
			}
			expect([await gaeste(), await verbindung()]).toMatchObject([[], da]);
			sagt(ich);
			expect((await klopft()).status).toBe(200);
		});
		it('Hat es inzwischen neu geklopft, gilt die alte Antwort nicht, auch nicht bei derselben Zahl', async () => {
			nebenan();
			await klopft();
			const alt = await nr();
			await klopft();
			await expect(erlauben(er, alt, anna)).rejects.toThrow('klopft nicht mehr');
			await erlauben(er, await nr(), anna);
		});
		it('Ablehnen sagt es drüben, und hier bleibt nichts', async () => {
			const w = nebenan();
			await klopft();
			await ablehnen(er, await nr());
			expect(w.was('DELETE /api/v1/anklopfen').map((r) => r.body)).toEqual([{ app: ich, schluessel: KLOPF, gescheitert: false }]);
			expect(await gaeste()).toEqual([]);
			await nichts();
		});
		it('Geht es nach dem Erlauben schief, steht hier wieder, was vorher dastand, und drüben, dass es nicht ging', async () => {
			for (const [verbund, grund] of [[[409, { fehler: `${ER} klopft nicht mehr.` }], `${ER} klopft nicht mehr.`], ['reißt ab', `${ER} antwortet nicht.`], [[500, { fehler: 'x'.repeat(5000) }], /^x{200}$/], [[200, { app: er }], einseitig === 'gibt' ? `${ER} wurde inzwischen getrennt.` : `${ER} antwortet nicht.`], [[200, '{"app":'], `${ER} antwortet nicht.`]] as [Reaktion, string | RegExp][]) {
				const w = nebenan({ verbund });
				await klopft();
				await expect(erlauben(er, await nr(), anna)).rejects.toThrow(grund);
				expect(await gaeste()).toEqual([]);
				await nichts();
				await vi.waitFor(() => expect(w.was('DELETE /api/v1/anklopfen').map((r) => r.body)).toEqual([{ app: ich, schluessel: KLOPF, gescheitert: true }]));
			}
			// Es gab schon eine Verbindung: Sie bleibt, wie sie war.
			await eintragen({ url: DORT, schluessel: key('x_alt'), gegenseitig: true });
			const vorher = await verbindung();
			nebenan({ verbund: [500, {}] });
			await klopft();
			await expect(erlauben(er, await nr(), anna)).rejects.toThrow();
			expect(await verbindung()).toEqual(vorher);
		});
		it('Kam die andere App im selben Augenblick schon auf ihrem Weg herein, überschreibt „Erlauben“ das nicht', async () => {
			let jetzt = false;
			const w = nebenan({
				// Während sie nach „Klopfst du noch?“ gefragt wird, steht sie auf einmal da.
				vorher: async () => {
					if (jetzt) await eintragen({ url: DORT, schluessel: key('x_ander'), gegenseitig: true });
					jetzt = false;
				}
			});
			await klopft();
			jetzt = true;
			await erlauben(er, await nr(), anna);
			expect([await verbindung(), w.was('POST /api/v1/verbund')]).toMatchObject([{ schluessel: key('x_ander') }, []]);
		});
		beidseitig('Vermittelt Home Assistant im selben Augenblick, geht es mit dessen Schlüssel weiter statt mit einem Fehler', async () => {
			let einmal = true;
			const w = nebenan({ info: () => (einmal ? undefined : void eintragen({ url: DORT, schluessel: 'x_vermittelt', gegenseitig: false })) });
			await klopft();
			einmal = false;
			await erlauben(er, await nr(), anna);
			expect(w.was('POST /api/v1/verbund').map((r) => r.auth)).toEqual(['Bearer x_vermittelt']);
			expect(await verbindung()).toMatchObject({ url: DORT, gegenseitig: true });
		});
		beidseitig('Erlauben beide zugleich, und eine Antwort geht verloren: Weiter geht es mit dem Schlüssel, den die andere mitbrachte. Hilft auch das nicht, steht nirgends etwas', async () => {
			const kommt_selbst = { url: DORT, schluessel: `${er}_${'s'.repeat(32)}`, gegenseitig: true };
			for (const danach of [undefined, 'reißt ab'] as const) {
				let mal = 0;
				const w = nebenan({ verbund: async () => (mal++ ? danach : (await eintragen(kommt_selbst), 'reißt ab')) });
				await klopft();
				const ergebnis = erlauben(er, await nr(), anna);
				if (danach) await expect(ergebnis).rejects.toThrow(`${ER} antwortet nicht.`);
				else await ergebnis;
				expect(w.was('POST /api/v1/verbund').map((r) => r.auth)).toEqual([`Bearer ${KLOPF}`, `Bearer ${kommt_selbst.schluessel}`]);
				if (!danach) {
					expect([await verbindung(), w.was('DELETE /api/v1/anklopfen')]).toMatchObject([kommt_selbst, []]);
					await hier.trennen(er, kommt_selbst);
				}
				await nichts();
			}
		});
		beidseitig('Trägt im selben Augenblick jemand eine andere App ein, bleibt die stehen', async () => {
			let dabei = false;
			nebenan({
				verbund: [500, {}],
				vorher: async () => {
					if (!dabei || !(await verbindung())) return;
					dabei = false;
					await eintragen(WOANDERS);
				}
			});
			await klopft();
			dabei = true;
			await expect(erlauben(er, await nr(), anna)).rejects.toThrow();
			expect(await verbindung()).toMatchObject(WOANDERS);
		});
		it('Antwortet sie beim Erlauben gerade nicht, bleibt die Frage stehen, und beim zweiten Mal geht es', async () => {
			let stumm = false;
			const w = nebenan({ info: () => (stumm ? 'stumm' : undefined) });
			await klopft();
			stumm = true;
			const n = await nr();
			await expect(erlauben(er, n, anna)).rejects.toThrow('antwortet gerade nicht');
			expect([await nr(), w.was('DELETE /api/v1/anklopfen')]).toEqual([n, []]);
			stumm = false;
			await erlauben(er, n, anna);
			expect(await verbindung()).toMatchObject({ schluessel: SEINER });
		});
		it('Hat sie es zurückgenommen, ohne dass es hier ankam, steht das da', async () => {
			let weg = false;
			nebenan({ info: () => (weg ? [401, { fehler: 'nein' }] : undefined) });
			await klopft();
			weg = true;
			await expect(erlauben(er, await nr(), anna)).rejects.toThrow(`${ER} hat es zurückgenommen.`);
			expect(await gaeste()).toEqual([]);
			await nichts();
		});
		it('Kam sie gerade selbst herein, während hier noch gefragt wird, ist das keine Rücknahme', async () => {
			let jetzt = false;
			nebenan({
				vorher: async () => void (jetzt && (await eintragen({ url: DORT, schluessel: key('x_selbst'), gegenseitig: true }))),
				info: () => (jetzt ? [401, { fehler: 'nein' }] : undefined)
			});
			await klopft();
			const n = await nr();
			jetzt = true;
			await erlauben(er, n, anna);
			jetzt = false;
			expect(await verbindung()).toMatchObject({ schluessel: key('x_selbst') });
		});
		it('Klopfen beide zugleich, genügt ein „Erlauben“: Danach fragt hier niemand mehr', async () => {
			const w = nebenan();
			await klopfen(er, DORT, anna);
			await klopft();
			const n = await nr();
			await er_kommt(w.was('POST /api/v1/anklopfen')[0].body.schluessel);
			expect(await gaeste()).toEqual([]);
			// Wer es im selben Augenblick auch hier tippt, liest keinen Fehler, und noch einmal angemeldet wird sich nicht.
			await erlauben(er, n, anna);
			await expect(ablehnen(er, n)).rejects.toThrow(`${ER} ist schon verbunden.`);
			expect([await verbindung(), getauscht(w)]).toMatchObject([{ url: DORT }, []]);
			// Ist es wieder vorbei, gilt der Tipp von vorhin nicht mehr.
			await zuruecknehmen(er);
			await expect(erlauben(er, n, anna)).rejects.toThrow('klopft nicht mehr');
			await nichts();
		});
		it('Hat sie uns vergessen, darf sie wieder anklopfen, auch wenn sie hier noch als verbunden gilt', async () => {
			nebenan();
			await eintragen({ url: DORT, schluessel: key('x_alt'), gegenseitig: true });
			await klopft();
			await erlauben(er, await nr(), anna);
			expect(await verbindung()).toMatchObject({ url: DORT, schluessel: SEINER, gegenseitig: true });
			expect((await verbindung())?.schluessel).not.toBe(key('x_alt'));
		});
		it('Geht die alte Verbindung, während die Frage dasteht, gilt die Frage weiter, auch mitten im „Erlauben“', async () => {
			const alt = { url: DORT, schluessel: key('x_alt'), gegenseitig: true };
			for (const mittendrin of [false, true]) {
				let jetzt = false;
				nebenan({
					vorher: async () => {
						if (!jetzt) return;
						jetzt = false;
						await hier.trennen(er, alt);
					}
				});
				await eintragen(alt);
				await klopft();
				if (mittendrin) jetzt = true;
				else await hier.trennen(er, alt);
				await erlauben(er, await nr(), anna);
				expect(await verbindung()).toMatchObject({ url: DORT, schluessel: SEINER, gegenseitig: true });
			}
		});
		it('Fremde klingeln nicht, und niemand fragt dort auch nur nach', async () => {
			const { rufe } = nebenan();
			for (const url of [`https://${er}.example.org`, `http://${er}.example.net`, `https://${er}.example.net.boese.example`, 'http://169.254.169.254', HIER]) expect((await klopft({ url })).status, url).toBe(403);
			expect(rufe).toEqual([]);
			for (const mehr of [{ app: 'home_assistant' }, { app: null }, { app: ich }, { schluessel: '' }, { url: 'nein nein' }, { zahl: '7' }, { zahl: 47 }]) expect((await klopft(mehr)).status, JSON.stringify(mehr)).toBe(400);
			expect(await gaeste()).toEqual([]);
		});
		it('Irgendein Schlüssel von ihr genügt nicht, es muss der vom Klopfen sein', async () => {
			nebenan();
			for (const key of [KEY, `${er}_${'z'.repeat(32)}`, 'mit leer zeichen', 'ümlaut']) expect((await klopft({ schluessel: key })).status, key).toBe(422);
			expect(await gaeste()).toEqual([]);
		});
		it('Eine endlose Antwort wird nicht zu Ende gelesen', async () => {
			nebenan({ info: () => [200, `{"app":"${er}","bereich":"klopfen","x":"${'x'.repeat(70_000)}"}`] });
			expect((await klopft()).status).toBe(422);
		});
		it('Zehnmal in zehn Minuten darf sie klopfen. Wer sich nicht ausweist, zählt nicht mit und sperrt niemanden aus', async () => {
			nebenan();
			for (let i = 0; i < 15; i++) expect((await klopft({ schluessel: `${er}_falsch` })).status).toBe(422);
			for (let i = 0; i < 10; i++) expect((await klopft()).status).toBe(200);
			expect((await klopft()).status).toBe(429);
		});
		it('Mehr als zwanzig Nachfragen beim Nachbarn laufen nie nebeneinander', async () => {
			const w = nebenan({ vorher: () => warten(40) });
			const stand = (await Promise.all(Array.from({ length: 26 }, () => klopft({ schluessel: `${er}_falsch` })))).map((r) => r.status);
			expect([stand.filter((x) => x === 422).length, stand.filter((x) => x === 429).length, w.rufe.length]).toEqual([20, 6, 20]);
			expect((await klopft()).status).toBe(200);
		});
		it('Ist schon eine andere verbunden, erfährt der Nachbar nur das, und wer sich nicht ausweist, nichts', async () => {
			nebenan();
			await eintragen(WOANDERS);
			const r = await klopft();
			expect([r.status, r.daten.fehler]).toEqual([409, `${ICH} ist schon mit einem anderen ${ER} verbunden.`]);
			expect((await klopft({ schluessel: `${er}_falsch` })).status).toBe(422);
			expect([await gaeste(), (await verbindung())?.url]).toEqual([[], WOANDERS.url]);
		});
		beidseitig('Steht hier dieselbe unter einer anderen Adresse, ist es keine andere: Sie darf klopfen, und danach gilt die neue Adresse', async () => {
			nebenan();
			await eintragen({ ...WOANDERS, instanzId: `${er}-1` });
			expect((await klopft()).status).toBe(200);
			expect((await verbindung())?.url).toBe(WOANDERS.url);
			await erlauben(er, (await gaeste())[0].nr, anna);
			expect(await verbindung()).toMatchObject({ url: DORT, schluessel: SEINER, gegenseitig: true });
		});
		it('Zurücknehmen kann es nur, wer geklopft hat. Nach der Zeit steht die Frage auch nicht mehr da, und offene Seiten erfahren beides', async () => {
			nebenan();
			const gemeldet = vi.spyOn(hier, 'melden');
			await klopft();
			expect((await er_sagt_ab(`${er}_falsch`)).daten.erledigt).toBe(false);
			expect(await gaeste()).toHaveLength(1);
			expect((await er_sagt_ab(KLOPF)).daten.erledigt).toBe(true);
			expect([await gaeste(), gemeldet.mock.calls.length]).toEqual([[], 2]);
			Object.assign(FRIST, { herein: 40 });
			await klopft();
			await vi.waitFor(() => expect(gemeldet).toHaveBeenCalledTimes(4));
			expect(await gaeste()).toEqual([]);
		});
	});
}
