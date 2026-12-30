/**
 * Abrufe bei Alertmanager, vmalert, Prometheus und dem Ersatzweg: eine
 * Stelle für Anmeldung, Zeitlimit und Fehlertext.
 *
 * Benutzer und Passwort dürfen in der Adresse stehen
 * (`https://name:passwort@host`), wie Alertmanager und Grafana es auch
 * nehmen. `fetch` lehnt solche Adressen ab, deshalb wandern sie hier in
 * die Kopfzeile. Umleitungen folgt Vink nicht: Eine Anmeldeseite davor
 * soll als Fehler auffallen, statt HTML zu liefern.
 */
import { kurz_lesen } from './kurz';
import { ohne_zugang } from './woran';

export type Ziel = { url: string; token?: string | null };

export class AbrufFehler extends Error {
	constructor(
		message: string,
		/** HTTP-Status der Gegenseite, 0 wenn sie nicht antwortete. */
		readonly status: number
	) {
		super(message);
		this.name = 'AbrufFehler';
	}
}

/** Die Gegenseite hat die ganze Zeit nichts gesagt. Wer ablehnt oder nicht da ist, sagt das gleich. */
export class Verstummt extends AbrufFehler {
	constructor(wo: string, ms: number) {
		super(`${wo}: keine Antwort nach ${Math.round(ms / 1000)} s`, 0);
	}
}

const verstummt = new Map<string, number>();
/** Wer zuletzt gar nichts sagte, gleich wie lange Vink wartete, und wann das war. Jede Antwort streicht ihn. */
const schweigend = new Map<string, number>();
/** Schwieg er beim letzten Mal? Etwas länger als eine Minute gilt das: So oft fragt der Abgleich, und der merkt, wenn er wieder antwortet. */
export const schwieg_eben = (wen: string) => Date.now() - (schweigend.get(wen) ?? 0) < 90_000;
/**
 * Wie lange Vink auf jemanden wartet. Hat er eben erst die volle Zeit
 * geschwiegen, eine Minute lang nur ein Viertel davon: Bei einer Störung kommen
 * viele Alarme auf einmal, und jeder wartet auf die vor ihm. Danach bekommt er
 * wieder die volle Zeit, vielleicht ist er nur langsam.
 */
export async function mit_geduld<T>(wen: string, ms: number, tun: (ms: number) => Promise<T>): Promise<T> {
	const knapp = Date.now() - (verstummt.get(wen) ?? 0) < 60_000;
	let stumm = false;
	try {
		return await tun(knapp ? ms / 4 : ms);
	} catch (f) {
		stumm = f instanceof Verstummt;
		if (stumm && !knapp) verstummt.set(wen, Date.now());
		throw f;
	} finally {
		if (stumm) schweigend.set(wen, Date.now());
		else schweigend.delete(wen);
	}
}

/** Ein `%` darf in einem Passwort stehen. Ist es keine Kodierung, gilt es, wie es dasteht. */
function dekodieren(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/** Adresse und Kopfzeilen getrennt, ohne Zugangsdaten in der Adresse. */
export function ziel_aufteilen(z: Ziel): { basis: string; kopf: Record<string, string> } {
	const u = new URL(z.url);
	const kopf: Record<string, string> = {};
	if (u.username || u.password) {
		const name = dekodieren(u.username);
		const passwort = dekodieren(u.password);
		kopf.authorization = `Basic ${Buffer.from(`${name}:${passwort}`).toString('base64')}`;
		u.username = '';
		u.password = '';
	}
	if (z.token) kopf.authorization = `Bearer ${z.token}`;
	return { basis: u.href.replace(/\/+$/, ''), kopf };
}

/** Adresse zum Anzeigen: ohne Passwort. */
export function adresse_zeigen(url: string): string {
	try {
		const u = new URL(url);
		if (u.password) u.password = '***';
		return u.href.replace(/\/$/, '');
	} catch {
		return url;
	}
}

type Anfrage = Omit<RequestInit, 'headers' | 'signal' | 'redirect'> & { headers?: Record<string, string>; ms?: number };

/** Holt die Antwort, gleich mit welchem Status. Wirft nur, wenn keine kommt. */
async function holen(z: Ziel, pfad: string, { ms = 8000, ...init }: Anfrage): Promise<Response> {
	const { basis, kopf } = ziel_aufteilen(z);
	try {
		return await fetch(`${basis}${pfad}`, {
			...init,
			headers: { ...kopf, ...init.headers },
			redirect: 'manual',
			signal: AbortSignal.timeout(ms)
		});
	} catch (f) {
		throw abgebrochen(new URL(basis).host, f, ms);
	}
}

/** Für Gegenstellen, deren Ablehnung etwas sagt (Pleje): Status und Körper, was auch immer kommt. */
export async function anfragen(z: Ziel, pfad: string, init: Anfrage = {}): Promise<{ ok: boolean; status: number; daten: Record<string, unknown> | null }> {
	const r = await holen(z, pfad, init);
	return { ok: r.ok, status: r.status, daten: await kurz_lesen(r).catch(() => null) };
}

export async function abrufen(z: Ziel, pfad: string, init: Anfrage = {}): Promise<Response> {
	const antwort = await holen(z, pfad, init);
	if (!antwort.ok) {
		const { basis } = ziel_aufteilen(z);
		const text = antwort.status >= 300 && antwort.status < 400 ? 'leitet um (Anmeldung davor?)' : (await antwort.text().catch(() => '')).slice(0, 200);
		throw new AbrufFehler(`${new URL(basis).host}${pfad.split('?')[0]}: HTTP ${antwort.status} ${text}`.trim(), antwort.status);
	}
	return antwort;
}

/** Die Verbindung kam gar nicht erst zustande: Geschickt ist dann sicher nichts. */
export class NichtErreicht extends AbrufFehler {}
const NIE_VERBUNDEN = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];
/**
 * Dasselbe, wo es nicht `fetch` war: Da steht der Grund am Fehler selbst. Hat das Ziel mehrere Adressen, probiert Node sie durch. Nimmt keine die
 * Verbindung an, wirft es alles in einem `AggregateError`, und dessen `code` nennt nur die erste, etwa `ETIMEDOUT`.
 */
export const nie_verbunden = (f: unknown) => f instanceof AggregateError || NIE_VERBUNDEN.includes(String((f as { code?: unknown } | null)?.code));

function abgebrochen(wo: string, f: unknown, ms = 8000): AbrufFehler {
	if (f instanceof Error && f.name === 'TimeoutError') return new Verstummt(wo, ms);
	const grund = ursache(f);
	return new (nie_verbunden((f as Error | null)?.cause) ? NichtErreicht : AbrufFehler)(`${wo}: ${grund}`, 0);
}

/** `fetch` sagt nur „fetch failed“; der Grund steckt in `cause`. */
function ursache(f: unknown): string {
	const c = (f as { cause?: { code?: string; message?: string } } | null)?.cause;
	return c?.code ?? c?.message ?? ohne_zugang(f instanceof Error ? f.message : String(f));
}

export async function json_abrufen<T>(z: Ziel, pfad: string, init: Parameters<typeof abrufen>[2] = {}): Promise<T> {
	const wo = `${new URL(z.url).host}${pfad.split('?')[0]}`;
	const text = await (await abrufen(z, pfad, init)).text().catch((f) => {
		throw abgebrochen(wo, f, init.ms);
	});
	try {
		return (text ? JSON.parse(text) : undefined) as T;
	} catch {
		throw new AbrufFehler(`${wo}: Antwort ist kein JSON`, 200);
	}
}
