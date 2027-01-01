import { STANDARD_FREIGABEN, type Freigaben } from '#lib/freigaben';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

/** Eine Adresse, die immer zum eigenen Rechner führt, hilft Home Assistant nicht. */
export function serveradresse(url: URL): string | null {
	const host = url.hostname.replace(/\.$/, '');
	return /(^|\.)localhost$|^127\.|^(0\.0\.0\.0|\[::1?\])$/.test(host) ? null : url.origin;
}

/**
 * Die Zahl dient nur zum Vergleichen. Den langen Code kennt nur der Server, der
 * die Einrichtung begonnen hat. Erst beim Abholen entsteht ein API-Schlüssel.
 * Wie beim Anklopfen gelten offene Anfragen nur in diesem Prozess.
 */
type Anfrage = { zahl: string; id: string; bis: number; erlaubt?: { von: string; freigaben: Freigaben } };
const DAUER = 300;
const hash = (code: string) => createHash('sha256').update(code).digest('hex');
const antwort = (status: number, daten: object = {}) => Response.json(daten, { status, headers: { 'cache-control': 'no-store' } });

export function kopplung(app: string, ausstellen: (von: string, freigaben: Freigaben) => Promise<string | null>) {
	const offen = new Map<string, Anfrage>();
	let starts: number[] = [];

	function aufraeumen() {
		const jetzt = Date.now();
		for (const [id, a] of offen) if (a.bis <= jetzt) offen.delete(id);
		starts = starts.filter((zeit) => zeit > jetzt - 60_000);
	}

	function starten() {
		if (starts.length >= 10 || offen.size >= 24) return antwort(429);
		starts.push(Date.now());
		let zahl: string;
		do {
			zahl = String(randomInt(1_000_000)).padStart(6, '0');
		} while (Array.from(offen.values()).some((a) => a.zahl === zahl));
		const code = randomBytes(32).toString('hex');
		offen.set(hash(code), { zahl, id: randomUUID(), bis: Date.now() + DAUER * 1000 });
		return antwort(200, { device_code: code, user_code: zahl, expires_in: DAUER });
	}

	/** Nur über das angemeldete Formular. Eine alte Seite gilt auch bei gleicher Zahl nie für eine neue Anfrage. */
	function ansehen(zahl: string) {
		aufraeumen();
		for (const a of offen.values()) {
			if (a.zahl === zahl && !a.erlaubt) return { zahl: a.zahl, id: a.id };
		}
		return null;
	}

	function entscheiden(id: string, zahl: string, von: string | null, freigaben = STANDARD_FREIGABEN) {
		aufraeumen();
		for (const [schluessel, a] of offen) {
			if (a.id !== id || a.zahl !== zahl || a.erlaubt) continue;
			if (von) a.erlaubt = { von, freigaben };
			else offen.delete(schluessel);
			return true;
		}
		return false;
	}

	async function anfrage(request: Request) {
		if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return antwort(415);
		const daten = await request.json().catch(() => null);
		if (daten?.app !== app) return antwort(400);
		aufraeumen();
		if (daten.action === 'start') return starten();
		const code = daten.device_code;
		if (daten.action !== 'redeem' || typeof code !== 'string' || !/^[0-9a-f]{64}$/.test(code)) return antwort(400);
		const id = hash(code);
		const a = offen.get(id);
		if (!a) return antwort(410);
		if (!a.erlaubt) return antwort(202);
		// Vor dem ersten await verbrauchen, auch bei zwei gleichzeitigen Anfragen.
		offen.delete(id);
		const api_key = await ausstellen(a.erlaubt.von, a.erlaubt.freigaben);
		return api_key ? antwort(200, { api_key }) : antwort(409);
	}

	return { anfrage, ansehen, entscheiden };
}
