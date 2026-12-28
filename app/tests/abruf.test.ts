/** Woran Vink erkennt, dass sicher nichts hinausging (lib/server/abruf.ts). */
import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { AbrufFehler, abrufen, nie_verbunden, NichtErreicht } from '#lib/server/abruf';

afterEach(() => vi.unstubAllGlobals());

const mit = (cause: unknown) => {
	vi.stubGlobal('fetch', async () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause })));
	return abrufen({ url: 'https://alarme.example.org' } as never, '/api/v2/silences').then(() => null, (f: Error) => f.constructor);
};

it('Nimmt keine von mehreren Adressen die Verbindung an, ging nichts hinaus, gleich, woran es bei der ersten lag', async () => {
	const s = createServer().listen(0, '127.0.0.1');
	await once(s, 'listening');
	const { port } = s.address() as AddressInfo;
	s.close();
	await once(s, 'close');
	const f = await new Promise((ja) =>
		connect({ host: 'mehrere.example.org', port, autoSelectFamily: true, lookup: (_n, _o, da) => (da as (e: null, a: object[]) => void)(null, ['127.0.0.9', '127.0.0.1'].map((address) => ({ address, family: 4 }))) }).once('error', ja)
	);
	expect(f).toBeInstanceOf(AggregateError);
	expect([nie_verbunden(f), await mit(f)]).toEqual([true, NichtErreicht]);
	expect(await mit(Object.assign(new AggregateError([]), { code: 'ETIMEDOUT' }))).toBe(NichtErreicht);
});

it('Reißt sie erst danach ab, weiß es niemand', async () => {
	const f = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
	expect([nie_verbunden(f), await mit(f)]).toEqual([false, AbrufFehler]);
	expect([nie_verbunden(null), nie_verbunden(undefined)]).toEqual([false, false]);
});
