/**
 * Holt das Profilbild, das der Anbieter nennt (abgleich.ts). Abgerufen wird es vom Server aus, und bei manchen Anbietern trägt jeder seine
 * Adresse selbst ein. Ein Anbieter im Internet führt damit nicht ins Haus, etwa auf das Standbild einer Kamera, auch nicht über eine
 * Umleitung. Steht er selbst im Haus, darf das Bild auch dort liegen.
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe.
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const IM_HAUS = new BlockList();
for (const [netz, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) IM_HAUS.addSubnet(netz, bits, 'ipv4');
for (const [netz, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) IM_HAUS.addSubnet(netz, bits, 'ipv6');

type Nachschlagen = (host: string) => Promise<string[]>;
const nachgeschlagen: Nachschlagen = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

async function im_haus(adresse: URL, nachschlagen: Nachschlagen): Promise<boolean> {
	const host = adresse.hostname.replace(/^\[|\]$/g, '');
	// Wen es nicht gibt, den findet gleich auch der Abruf nicht.
	const ips = isIP(host) ? [host] : await nachschlagen(host).catch(() => []);
	return ips.some((ip) => IM_HAUS.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4'));
}

const UMLEITUNG = [301, 302, 303, 307, 308];

export async function bild_abrufen(
	start: string,
	issuer: string | null,
	{ kopf = {}, abruf = fetch, nachschlagen = nachgeschlagen }: { kopf?: Record<string, string>; abruf?: typeof fetch; nachschlagen?: Nachschlagen } = {}
): Promise<Response> {
	const anbieter = issuer ? new URL(issuer) : null;
	const signal = AbortSignal.timeout(8000);
	let ziel = new URL(start);
	for (let sprung = 0; sprung < 5; sprung++) {
		if (ziel.hostname !== anbieter?.hostname && (await im_haus(ziel, nachschlagen)) && !(anbieter && (await im_haus(anbieter, nachschlagen)))) {
			throw new Error(`${ziel.host} liegt im Haus, der Anbieter nicht.`);
		}
		const antwort = await abruf(ziel.href, { headers: kopf, signal, redirect: 'manual' });
		const weiter = UMLEITUNG.includes(antwort.status) ? antwort.headers.get('location') : null;
		if (!weiter) return antwort;
		void antwort.body?.cancel().catch(() => undefined);
		ziel = new URL(weiter, ziel);
	}
	throw new Error('Zu viele Umleitungen.');
}

/** `null`: Es ist größer. Dann liest es auch nicht zu Ende. */
export async function hoechstens_lesen(antwort: Response, bytes: number): Promise<Uint8Array | null> {
	const teile: Uint8Array[] = [];
	let groesse = 0;
	for await (const teil of antwort.body ?? []) {
		if ((groesse += teil.byteLength) > bytes) return null;
		teile.push(teil);
	}
	return new Uint8Array(Buffer.concat(teile));
}
