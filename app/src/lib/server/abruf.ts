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

/** Adresse und Kopfzeilen getrennt, ohne Zugangsdaten in der Adresse. */
export function ziel_aufteilen(z: Ziel): { basis: string; kopf: Record<string, string> } {
	const u = new URL(z.url);
	const kopf: Record<string, string> = {};
	if (u.username || u.password) {
		const name = decodeURIComponent(u.username);
		const passwort = decodeURIComponent(u.password);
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
		const grund = f instanceof Error && f.name === 'TimeoutError' ? `keine Antwort nach ${Math.round(ms / 1000)} s` : ursache(f);
		throw new AbrufFehler(`${new URL(basis).host}: ${grund}`, 0);
	}
}

/** Für Gegenstellen, deren Ablehnung etwas sagt (Pleje): Status und Körper, was auch immer kommt. */
export async function anfragen(z: Ziel, pfad: string, init: Anfrage = {}): Promise<{ ok: boolean; status: number; daten: Record<string, unknown> | null }> {
	const r = await holen(z, pfad, init);
	return { ok: r.ok, status: r.status, daten: (await r.json().catch(() => null)) as Record<string, unknown> | null };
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

/** `fetch` sagt nur „fetch failed“; der Grund steckt in `cause`. */
function ursache(f: unknown): string {
	const c = (f as { cause?: { code?: string; message?: string } } | null)?.cause;
	return c?.code ?? c?.message ?? (f instanceof Error ? f.message : String(f));
}

export async function json_abrufen<T>(z: Ziel, pfad: string, init: Parameters<typeof abrufen>[2] = {}): Promise<T> {
	const text = await (await abrufen(z, pfad, init)).text();
	try {
		return (text ? JSON.parse(text) : undefined) as T;
	} catch {
		throw new AbrufFehler(`${new URL(z.url).host}${pfad.split('?')[0]}: Antwort ist kein JSON`, 200);
	}
}
