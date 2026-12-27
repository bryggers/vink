/** Anklopfen (lib/server/klopfen.ts): die gemeinsamen Abläufe, und wer in Vink Bescheid bekommt. */
import { expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as anklopfen from '../src/routes/api/v1/anklopfen/+server';
import * as info from '../src/routes/api/v1/info/+server';
import * as verbund_weg from '../src/routes/api/v1/verbund/+server';
import * as verbund_app from '../src/routes/api/v1/verbund/[app]/+server';
import { handle } from '../src/hooks.server';
import { klopfschluessel_loeschen, schluessel_liste, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { db } from '#lib/server/db';
import { apiSchluessel, benutzer, pushAnmeldung, verbund } from '#lib/server/db/schema';
import { leeren } from './hilfe';
import { klopf_tests, nebenan, seine } from './klopfen_gemeinsam';

const umgebung = vi.hoisted(() => ({ eigene: undefined as string | undefined }));
vi.mock('$app/env/private', async (echt) => ({
	...((await echt()) as object),
	get EIGENE_ADRESSE() {
		return umgebung.eigene;
	}
}));
const verschickt = vi.hoisted(() => vi.fn(async (_wem: string, _m: { titel: string; text?: string }) => 1));
vi.mock('#lib/server/push', async (echt) => ({ ...((await echt()) as object), an_benutzer: verschickt }));

const VINK = 'https://vink.example.net';
const WEGE: Record<string, Record<string, unknown>> = { '/api/v1/anklopfen': anklopfen, '/api/v1/info': info, '/api/v1/verbund': verbund_weg, '/api/v1/verbund/pleje': verbund_app };
async function rufen(method: string, pfad: string, o: { token?: string; body?: unknown } = {}) {
	const url = new URL(pfad, VINK);
	const request = new Request(url, { method, headers: { 'content-type': 'application/json', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
	const event = { request, url, locals: {}, params: url.pathname.endsWith('/pleje') ? { app: 'pleje' } : {}, route: { id: null }, isDataRequest: false, cookies: { get: () => undefined, set: () => undefined, delete: () => undefined }, getClientAddress: () => '127.0.0.1' };
	const r = await handle({ event: event as never, resolve: (async (e: unknown) => (WEGE[url.pathname][method] as (e: unknown) => Promise<Response>)(e)) as never });
	return { status: r.status, daten: (await r.json()) as Record<string, any> };
}

klopf_tests({
	er: 'pleje',
	rufen,
	async anfang() {
		await leeren();
		verschickt.mockClear();
		return (await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning())[0];
	},
	adressen(origin, eigene) {
		umgebung.eigene = eigene;
		vi.stubEnv('ORIGIN', origin);
	},
	eintragen: async (v) => void (await db.insert(verbund).values({ app: 'pleje', ...v }).onConflictDoUpdate({ target: verbund.app, set: { geliehen: false, ...v } })),
	verbindung: async () => ((await db.select().from(verbund)).find((z) => z.app === 'pleje' && z.url) as never) ?? null,
	schluessel: () => db.select().from(apiSchluessel).where(eq(apiSchluessel.fuer, 'pleje')),
	altern: (ms) => db.update(apiSchluessel).set({ angelegtAm: new Date(Date.now() - ms) }),
	widerrufen: schluessel_widerrufen,
	beim_start: klopfschluessel_loeschen,
	liste: schluessel_liste,
	bereich: 'melden',
	zu: [['GET', '/api/v1/verbund'], ['GET', '/api/v1/alarme'], ['PUT', '/api/v1/alarme'], ['POST', '/eingang'], ['POST', '/api/v1/stummschaltungen'], ['GET', '/api/v1/ereignisse'], ['GET', '/metrics']]
});

it('Die Mitteilung geht zuerst an die Person, die in Pleje getippt hat, und heißt hier niemand so, an alle', async () => {
	const [anna, ben] = [(await db.select().from(benutzer))[0], (await db.insert(benutzer).values({ benutzername: 'ben', anzeigename: 'Ben' }).returning())[0]];
	for (const [i, b] of [anna, ben].entries()) await db.insert(pushAnmeldung).values({ benutzerId: b.id, endpunkt: `https://push.example.net/${i}`, p256dh: 'p', auth: 'a' });
	nebenan();
	const klopft = (wer: string | null) => rufen('POST', '/api/v1/anklopfen', { body: { app: 'pleje', url: 'https://pleje.example.net', schluessel: seine('pleje').KLOPF, zahl: '47', wer } });
	await klopft('ANNA');
	await vi.waitFor(() => expect(verschickt).toHaveBeenCalledTimes(1));
	expect(verschickt.mock.calls[0]).toMatchObject([anna.id, { titel: 'Pleje möchte sich verbinden', text: 'Zahl 47. Antippen zum Erlauben.', pfad: '/aktiv' }]);
	await klopft(null);
	await vi.waitFor(() => expect(verschickt).toHaveBeenCalledTimes(3));
});
