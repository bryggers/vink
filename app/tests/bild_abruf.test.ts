/** Das Profilbild vom Anbieter (lib/server/bild_abruf.ts). Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe. */
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { bild_abrufen, hoechstens_lesen } from '#lib/server/bild_abruf';

const NAMEN: Record<string, string[]> = {
	'sso.haus.example': ['192.168.1.10'],
	'wolke.haus.example': ['192.168.1.20'],
	'sso.ts.example': ['100.101.102.103'],
	'sso.example.org': ['203.0.113.10'],
	'bilder.example.org': ['203.0.113.20', '2001:db8::20'],
	'kamera.example.org': ['203.0.113.30', '192.168.1.50']
};
const nachschlagen = async (host: string) => {
	if (!NAMEN[host]) throw new Error('ENOTFOUND');
	return NAMEN[host];
};
/** Ruft nichts ab, sondern antwortet nach der Liste. */
const netz = (wege: Record<string, string> = {}) => {
	const gefragt: string[] = [];
	const abruf = (async (u: string) => (gefragt.push(u), wege[u] ? new Response(null, { status: 302, headers: { location: wege[u] } }) : new Response('bild'))) as unknown as typeof fetch;
	return { gefragt, abruf };
};

it.each([
	['vom Anbieter selbst, im Haus', 'https://sso.haus.example/', 'https://sso.haus.example/a.png'],
	['Anbieter im Haus, Bild auf der Wolke daneben', 'https://sso.haus.example/', 'https://wolke.haus.example/a.png'],
	['Anbieter im Tailnet, Bild unter einer nackten Adresse', 'https://sso.ts.example/', 'http://192.168.1.20/a.png'],
	['beide im Internet', 'https://sso.example.org/', 'https://bilder.example.org/a.png'],
	['ein Name, den es nicht gibt, scheitert erst beim Abruf', 'https://sso.example.org/', 'https://weg.example.org/a.png']
])('holt es: %s', async (_, issuer, adresse) => {
	const { abruf, gefragt } = netz();
	expect((await bild_abrufen(adresse, issuer, { abruf, nachschlagen })).status).toBe(200);
	expect(gefragt).toEqual([adresse]);
});

it.each([
	['http://192.168.1.50/standbild.jpg'],
	['http://[fd00::5]/standbild.jpg'],
	['http://[::ffff:192.168.1.50]/standbild.jpg'],
	['http://localhost:3000/'],
	['http://wolke.haus.example/a.png'],
	// Der Name nennt beides. Dann zählt die im Haus.
	['https://kamera.example.org/standbild.jpg']
])('von einem Anbieter im Internet geht es nicht ins Haus: %s', async (adresse) => {
	const { abruf, gefragt } = netz();
	await expect(bild_abrufen(adresse, 'https://sso.example.org/', { abruf, nachschlagen: async (h) => (h === 'localhost' ? ['127.0.0.1'] : nachschlagen(h)) })).rejects.toThrow('liegt im Haus');
	expect(gefragt).toEqual([]);
});

it('auch nicht über eine Umleitung, und im Kreis läuft es nicht', async () => {
	const draussen = 'https://bilder.example.org/a.png';
	const { abruf, gefragt } = netz({ [draussen]: 'http://192.168.1.50/standbild.jpg' });
	await expect(bild_abrufen(draussen, 'https://sso.example.org/', { abruf, nachschlagen })).rejects.toThrow('liegt im Haus');
	expect(gefragt).toEqual([draussen]);
	await expect(bild_abrufen(draussen, 'https://sso.example.org/', { abruf: netz({ [draussen]: '/a.png' }).abruf, nachschlagen })).rejects.toThrow('Zu viele Umleitungen');
});

let zu: (() => void) | undefined;
afterEach(() => zu?.());
const server = async (antworten: RequestListener) => {
	const s = createServer(antworten);
	await new Promise<void>((da) => s.listen(0, '127.0.0.1', da));
	zu = () => (s.closeAllConnections(), s.close());
	return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

it('hört auf zu lesen, sobald es zu groß ist', async () => {
	let geschickt = 0;
	const url = await server((_, res) => {
		res.writeHead(200, { 'content-type': 'image/png' });
		const stueck = Buffer.alloc(64 * 1024);
		const weiter = () => {
			while (geschickt < 200 * 1024 * 1024 && !res.destroyed) {
				geschickt += stueck.length;
				if (!res.write(stueck)) return void res.once('drain', weiter);
			}
			res.end();
		};
		weiter();
	});
	expect(await hoechstens_lesen(await bild_abrufen(`${url}/a.png`, url), 1024 * 1024)).toBeNull();
	await new Promise((f) => setTimeout(f, 100));
	expect(geschickt).toBeLessThan(50 * 1024 * 1024);
});

it('liest ein echtes Bild ganz und folgt dem Anbieter innerhalb des Hauses', async () => {
	const url = await server((req, res) => (req.url === '/a' ? res.writeHead(302, { location: '/b' }).end() : res.writeHead(200, { 'content-type': 'image/png' }).end('bild')));
	expect(Buffer.from((await hoechstens_lesen(await bild_abrufen(`${url}/a`, url), 1024))!).toString()).toBe('bild');
});
