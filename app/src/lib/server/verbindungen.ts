/**
 * Womit Vink verbunden ist: Alertmanager, Regeln (vmalert oder
 * Prometheus), Messwerte (Prometheus oder VictoriaMetrics) und der
 * Ersatzweg. Alles davon ist freiwillig.
 *
 * Eingetragen wird es in der App (Einstellungen › Quellen, Tabelle
 * `verbindung`) oder über Umgebungsvariablen. Was in der App gesichert
 * ist, hat Vorrang; wer dort trennt, bekommt wieder den Wert aus der
 * Umgebung.
 */
import { and, eq } from 'drizzle-orm';
import {
	ALERTMANAGER_TOKEN,
	ALERTMANAGER_URL,
	ERSATZ_NAME,
	ERSATZ_TOKEN,
	ERSATZ_URL,
	MESSWERTE_TOKEN,
	MESSWERTE_URL,
	REGELN_OEFFENTLICH,
	REGELN_TOKEN,
	REGELN_URL
} from '$app/env/private';
import { regeln_lesen } from '#lib/regeln';
import { AbrufFehler, abrufen, adresse_zeigen, json_abrufen, type Ziel } from './abruf';
import { db } from './db';
import { apiSchluessel, verbindung } from './db/schema';
import { EingabeFehler } from './fehler';
import { fremde_stelle, keine_antwort } from './woran';

export const DIENSTE = ['alertmanager', 'regeln', 'messwerte', 'ersatz'] as const;
export type Dienst = (typeof DIENSTE)[number];
export const ist_dienst = (w: unknown): w is Dienst => DIENSTE.includes(w as Dienst);

export type Zugang = Ziel & {
	/** Adresse derselben Oberfläche im Browser, für Links. */
	link: string | null;
	aus: 'app' | 'umgebung';
	ersatzSchluessel?: string;
};

const UMGEBUNG: Record<Dienst, { url?: string; token?: string; link?: string }> = {
	alertmanager: { url: ALERTMANAGER_URL, token: ALERTMANAGER_TOKEN },
	regeln: { url: REGELN_URL, token: REGELN_TOKEN, link: REGELN_OEFFENTLICH },
	messwerte: { url: MESSWERTE_URL, token: MESSWERTE_TOKEN },
	ersatz: { url: ERSATZ_URL, token: ERSATZ_TOKEN }
};

export const ersatz_name = () => ERSATZ_NAME ?? 'Ersatzweg';

/** Ein Prozess, also genügt es, die Tabelle nach jeder Änderung neu zu lesen. */
let speicher: Promise<Map<Dienst, Zugang>> | undefined;

async function lesen(): Promise<Map<Dienst, Zugang>> {
	const aus = new Map<Dienst, Zugang>();
	for (const d of DIENSTE) {
		const u = UMGEBUNG[d];
		if (u.url) aus.set(d, { url: u.url, token: u.token ?? null, link: u.link ?? null, aus: 'umgebung' });
	}
	for (const z of await db.select().from(verbindung)) {
		if (ist_dienst(z.dienst)) aus.set(z.dienst, { url: z.url, token: z.token, link: z.link, aus: 'app', ...(z.ersatzSchluessel ? { ersatzSchluessel: z.ersatzSchluessel } : {}) });
	}
	return aus;
}

const beim_wechsel: ((d?: Dienst) => void)[] = [];
/** Für Module, die etwas von einer Verbindung zwischenspeichern. Ohne `d` kann sich jede geändert haben. */
export function bei_wechsel(f: (d?: Dienst) => void) {
	beim_wechsel.push(f);
}

export function verbindungen_vergessen(d?: Dienst) {
	speicher = undefined;
	for (const f of beim_wechsel) f(d);
}

export async function zugang(d: Dienst): Promise<Zugang | null> {
	speicher ??= lesen();
	try {
		return (await speicher).get(d) ?? null;
	} catch (f) {
		speicher = undefined;
		throw f;
	}
}

/** Kurz vor dem Versand prüfen. In der Warteschlange kann sich der Zugang geändert haben. */
export async function ersatz_details(z: Zugang): Promise<boolean> {
	if (!z.ersatzSchluessel) {
		if (await zugang('ersatz') !== z) throw new EingabeFehler('Der Ersatzweg hat sich inzwischen geändert.', 409);
		return true;
	}
	const [s] = await db.select({ freigaben: apiSchluessel.freigaben }).from(verbindung)
		.innerJoin(apiSchluessel, eq(apiSchluessel.id, verbindung.ersatzSchluessel))
		.where(and(eq(verbindung.dienst, 'ersatz'), eq(verbindung.url, z.url), eq(apiSchluessel.id, z.ersatzSchluessel)));
	if (!s || (s.freigaben !== null && !s.freigaben.ersatzweg)) throw new EingabeFehler('Der Ersatzweg ist nicht mehr freigegeben.', 403);
	return s.freigaben === null || s.freigaben.details === true;
}

/** Fürs Anzeigen: ohne Token und Passwort. */
export async function verbindung_zeigen(d: Dienst) {
	const z = await zugang(d);
	return z ? { adresse: adresse_zeigen(z.url), link: z.link, mit_token: Boolean(z.token), aus: z.aus } : null;
}

/* ------------------------------------------------------------------ */
/* Einrichten                                                          */
/* ------------------------------------------------------------------ */

const NAMEN: Record<Dienst, string> = {
	alertmanager: 'Alertmanager',
	regeln: 'vmalert oder Prometheus',
	messwerte: 'Prometheus oder VictoriaMetrics',
	ersatz: 'Der Ersatzweg'
};

/** Eingetippte Adresse prüfen; ohne Vorsatz gilt http://. */
export function adresse_lesen(roh: string, was = 'Die Adresse'): string {
	const t = roh.trim();
	if (!t) throw new EingabeFehler(`${was} fehlt.`);
	const mit = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`;
	let u: URL;
	try {
		u = new URL(mit);
	} catch {
		throw new EingabeFehler(`${was} ist keine gültige Adresse.`);
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new EingabeFehler(`${was} muss mit http:// oder https:// beginnen.`);
	return mit.replace(/\/+$/, '');
}

/**
 * Fragt nach, ob dort das Richtige antwortet, und sagt, was. Wirft einen
 * `EingabeFehler`, der sagt, woran es liegt.
 */
export async function verbindung_pruefen(d: Dienst, ziel: Ziel): Promise<string> {
	try {
		switch (d) {
			case 'alertmanager': {
				const s = await json_abrufen<{ versionInfo?: { version?: string }; cluster?: unknown }>(ziel, '/api/v2/status');
				if (!s?.versionInfo && !s?.cluster) throw new EingabeFehler('Dort antwortet etwas, aber kein Alertmanager.', 422);
				// Der in Grafana eingebaute nennt als Fassung „N/A“. Seine Alarme bringt
				// schon der Contact Point; über beide Wege stünden sie doppelt da.
				if (s.versionInfo?.version === 'N/A') {
					throw new EingabeFehler('Das ist der Alertmanager in Grafana. Den braucht Vink nicht: Die Alarme kommen über einen Contact Point, stumm schaltet Vink sie selbst.', 422);
				}
				return s.versionInfo?.version ? `Fassung ${s.versionInfo.version}` : 'antwortet';
			}
			case 'regeln': {
				const w = regeln_lesen(await json_abrufen(ziel, '/api/v1/rules'));
				return `${w.art === 'vmalert' ? 'vmalert' : 'Prometheus'}, ${w.regeln.length} ${w.regeln.length === 1 ? 'Alarmregel' : 'Alarmregeln'}`;
			}
			case 'messwerte': {
				const r = await json_abrufen<{ status?: string }>(ziel, '/api/v1/query?query=vector(1)');
				if (r?.status !== 'success') throw new EingabeFehler('Dort antwortet etwas, aber keine Prometheus-API.', 422);
				return 'Messwerte lesbar';
			}
			case 'ersatz':
				await abrufen(ziel, '', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(probe_eingang()) });
				return 'Probe geschickt';
		}
	} catch (f) {
		if (f instanceof EingabeFehler) throw f;
		if (f instanceof AbrufFehler) throw new EingabeFehler(fehler_erklaeren(d, f), 422);
		throw f;
	}
}

function fehler_erklaeren(d: Dienst, f: AbrufFehler): string {
	const wer = NAMEN[d];
	if (f.status === 401 || f.status === 403) return `${wer} verlangt eine Anmeldung: Token prüfen, oder Benutzer und Passwort in die Adresse schreiben.`;
	if (f.status === 404) return 'Unter dieser Adresse gibt es die Schnittstelle nicht. Fehlt ein Pfad?';
	if (f.status >= 300 && f.status < 400) return 'Die Adresse leitet um, vermutlich zu einer Anmeldeseite. Am besten die Adresse im internen Netz nehmen.';
	if (f.status === 200) return `Dort antwortet etwas, aber nicht ${wer}.`;
	if (fremde_stelle(f)) return keine_antwort(f);
	if (f.status === 0) return `Keine Verbindung (${f.message}). Von dem Rechner aus, auf dem Vink läuft, muss die Adresse erreichbar sein.`;
	return `${wer} meldet einen Fehler (HTTP ${f.status}).`;
}

/** So sieht eine Probe an den Ersatzweg aus: ein Eingang wie von Alertmanager. */
function probe_eingang() {
	const jetzt = new Date().toISOString();
	const labels = { alertname: 'VinkProbe', severity: 'info' };
	const annotations = { summary: 'Probe von Vink', description: 'Alarme kommen auf diesem Weg an, wenn kein Gerät erreichbar ist.' };
	return {
		version: '4',
		groupKey: '{}:{alertname="VinkProbe"}',
		truncatedAlerts: 0,
		status: 'firing',
		receiver: 'vink',
		groupLabels: { alertname: 'VinkProbe' },
		commonLabels: labels,
		commonAnnotations: annotations,
		externalURL: '',
		alerts: [{ status: 'firing', labels, annotations, startsAt: jetzt, endsAt: '0001-01-01T00:00:00Z', generatorURL: '', fingerprint: 'vinkprobe' }]
	};
}

export type NeueVerbindung = { url: string; token: string | null; link: string | null };

/** Prüft und sichert. Ohne neues Token gilt das alte, solange die Adresse dieselbe bleibt. */
export async function verbinden(d: Dienst, neu: NeueVerbindung, ersatzSchluessel?: string): Promise<string> {
	const alt = await zugang(d);
	// Das Passwort in einer unveränderten Adresse kommt nie in den Browser zurück.
	const url = !ersatzSchluessel && alt && neu.url.trim() === adresse_zeigen(alt.url) ? alt.url : adresse_lesen(neu.url);
	const [vorher, jetzt] = [alt && new URL(alt.url), new URL(url)];
	// Von https auf http nicht: Dort ginge es unverschlüsselt durchs Netz.
	const dasselbe = vorher?.host === jetzt.host && !(vorher.protocol === 'https:' && jetzt.protocol === 'http:');
	const token = ersatzSchluessel ? null : neu.token?.trim() || (dasselbe ? alt?.token ?? null : null);
	const link = neu.link?.trim() ? adresse_lesen(neu.link, 'Die Adresse im Browser') : null;
	const befund = await verbindung_pruefen(d, { url, token });
	// Beim Sichern derselben Adresse unter Quellen bleiben die Freigaben erhalten.
	const zuordnung = ersatzSchluessel ?? (alt?.url === url ? alt.ersatzSchluessel : null) ?? null;
	const werte = { url, token, link, ersatzSchluessel: zuordnung, geaendertAm: new Date() };
	await db.transaction(async (tx) => {
		// Während der Probe kann der Zugang entzogen worden sein.
		if (zuordnung) {
			const [s] = await tx.select().from(apiSchluessel).where(eq(apiSchluessel.id, zuordnung)).for('update');
			if (!s || (s.freigaben !== null && !s.freigaben.ersatzweg)) throw new EingabeFehler('Der Ersatzweg ist nicht mehr freigegeben.', 403);
		}
		await tx.insert(verbindung).values({ dienst: d, ...werte }).onConflictDoUpdate({ target: verbindung.dienst, set: werte });
	});
	verbindungen_vergessen(d);
	// Beim Ersatzweg steckt das Geheimnis meist im Pfad (…/api/webhook/<Kennung>).
	console.log(`[verbindung] ${d}: ${d === 'ersatz' ? new URL(url).origin : adresse_zeigen(url)} (${befund}).`);
	return befund;
}

/** Trennt, was in der App eingetragen wurde. `false`, wenn die Umgebung danach weiter gilt. */
export async function trennen(d: Dienst): Promise<boolean> {
	await db.delete(verbindung).where(eq(verbindung.dienst, d));
	verbindungen_vergessen(d);
	console.log(`[verbindung] ${d} getrennt.`);
	return (await zugang(d)) === null;
}
