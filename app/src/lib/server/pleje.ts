/**
 * Pleje fragen: Welche Zelle braucht das Gerät, ist sie da, welche Aufgabe
 * ist gemeint – und dort eintragen, was am Alarm erledigt wurde. Den
 * Vorrat und die Einkaufsliste kennt Pleje aus Styr.
 *
 * Pleje ist Beiwerk, der Alarm die Hauptsache: Antwortet es nicht, fehlt
 * die Karte, und eine Mitteilung geht ohne den Zusatz hinaus. Warten tut
 * darauf niemand länger als einen Augenblick.
 */
import type { Alarm } from './db/schema';
import { aufgabe_id_aus, aufgabe_karte, batterie_karte, batterie_zusatz, zelltyp_karte, type Aufgabe, type Batterien, type Karte } from '#lib/pleje';
import { tag_mit_jahr, tag_schluessel } from '#lib/zeit';
import { EingabeFehler } from './fehler';
import { an_pleje, bei_verbund_wechsel, pleje_zugang } from './verbund';

/** Eine Anfrage, deren Ergebnis jemand braucht: wirft mit einem Text zum Anzeigen. */
async function verlangen<T>(methode: 'GET' | 'POST' | 'DELETE', pfad: string, koerper?: unknown): Promise<T> {
	const z = await pleje_zugang();
	if (!z) throw new EingabeFehler('Pleje ist nicht verbunden.', 409);
	const r = await an_pleje(z, methode, `/api/v1${pfad}`, koerper).catch((f) => {
		console.warn('[pleje]', methode, pfad, (f as Error).message);
		throw new EingabeFehler('Pleje antwortet gerade nicht.', 409);
	});
	if (r.ok) return r.daten as T;
	if (r.status === 401) throw new EingabeFehler('Pleje nimmt den Schlüssel nicht mehr an. Bitte unter Einstellungen › Apps neu verbinden.', 409);
	const grund = typeof r.daten?.fehler === 'string' ? r.daten.fehler : `Pleje meldet einen Fehler (${r.status}).`;
	throw new EingabeFehler(grund, r.status === 404 ? 404 : 409);
}

/* ------------------------------------------------------------------ */
/* Batterien, mit Zwischenspeicher                                     */
/* ------------------------------------------------------------------ */

const FRISCH_MS = 60_000;
/** Für Mitteilungen und Listen darf es älter sein: Der Zelltyp ändert sich nie, der Vorrat selten. */
const BRAUCHBAR_MS = 30 * 60_000;

let speicher: { am: number; daten: Batterien } | null = null;
let laeuft: Promise<Batterien | null> | null = null;
/** Zählt mit, wie oft vergessen wurde: Eine Antwort von davor zählt nicht mehr. */
let fassung = 0;

function vergessen() {
	speicher = null;
	laeuft = null;
	fassung++;
}
bei_verbund_wechsel(vergessen);

const alter = () => (speicher ? Date.now() - speicher.am : Infinity);

async function holen(): Promise<Batterien | null> {
	const vorher = fassung;
	const z = await pleje_zugang();
	if (!z) return null;
	try {
		const r = await an_pleje(z, 'GET', '/api/v1/batterien');
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const daten = r.daten as unknown as Batterien;
		// `bekannt: false`: Pleje erreicht Home Assistant gerade nicht und kennt keine Batterien.
		if (daten.bekannt && fassung === vorher) speicher = { am: Date.now(), daten };
	} catch (f) {
		console.warn('[pleje] Batterien nicht lesbar:', (f as Error).message);
	}
	return alter() < BRAUCHBAR_MS ? speicher!.daten : null;
}

export async function batterien({ frisch = false } = {}): Promise<Batterien | null> {
	if (!frisch && alter() < FRISCH_MS) return speicher!.daten;
	if (!laeuft) {
		const dieser = holen().finally(() => {
			if (laeuft === dieser) laeuft = null;
		});
		laeuft = dieser;
	}
	return laeuft;
}

/** Nimmt, was da ist, und wartet sonst höchstens `ms`. Bei 0 fragt es Pleje gar nicht erst. */
async function batterien_schnell(ms: number): Promise<Batterien | null> {
	if (alter() < BRAUCHBAR_MS) {
		// Nebenbei: Scheitert das, bleibt es beim alten Stand. Unbeachtet beendete eine gescheiterte Zusage den ganzen Prozess.
		if (alter() > FRISCH_MS) void batterien().catch((f) => console.warn('[pleje] Batterien nicht aufgefrischt:', (f as Error).message));
		return speicher!.daten;
	}
	if (ms === 0) return null;
	let uhr: NodeJS.Timeout | undefined;
	const zu_spaet = new Promise<null>((fertig) => (uhr = setTimeout(() => fertig(null), ms)));
	return Promise.race([batterien(), zu_spaet]).finally(() => clearTimeout(uhr));
}

/** Damit beim nächsten Alarm schon alles da ist (takt.ts). */
export const batterien_bereithalten = async () => void ((await pleje_zugang()) && (await batterien({ frisch: true })));

/**
 * Zu jedem dieser Alarme der Zusatz „AAA × 2, keine im Vorrat“, sonst
 * `null`. Wirft nie und wartet höchstens `ms`: Davon hängt ab, wann eine
 * Mitteilung hinausgeht.
 */
export async function batterie_zusaetze(alarme: { labels: Record<string, string> }[], ms: number): Promise<(string | null)[]> {
	const keine = alarme.map(() => null);
	try {
		if (alarme.length === 0 || !(await pleje_zugang())) return keine;
		const b = await batterien_schnell(ms);
		return b ? alarme.map((a) => batterie_zusatz(a.labels, b.batterien)) : keine;
	} catch (f) {
		console.warn('[pleje] Kein Zusatz:', (f as Error).message);
		return keine;
	}
}

/* ------------------------------------------------------------------ */
/* Am Alarm                                                            */
/* ------------------------------------------------------------------ */

type FuerKarte = Pick<Alarm, 'labels' | 'annotationen'>;

/**
 * Kommt der Alarm von Pleje? Nur dann meinen `aufgabe_id` und `zelltyp`
 * etwas aus Pleje. Über Prometheus und Alertmanager verrät es die
 * Anmerkung `pleje`, der Link zurück.
 */
const von_pleje = (a: FuerKarte) => a.labels.quelle === 'pleje' || Boolean(a.annotationen.pleje);

/** Was Pleje dazu weiß, oder `null`. Wirft nie. `frisch`: nicht aus dem Zwischenspeicher. */
export async function pleje_karte(a: FuerKarte, { frisch = false } = {}): Promise<Karte | null> {
	try {
		const z = await pleje_zugang();
		if (!z) return null;
		const basis = z.link ?? z.url;
		const id = von_pleje(a) ? aufgabe_id_aus(a.labels) : null;
		if (id) {
			const r = await an_pleje(z, 'GET', `/api/v1/aufgaben/${id}`);
			return r.ok ? aufgabe_karte(r.daten!.aufgabe as Aufgabe, basis, tag_schluessel(new Date())) : null;
		}
		return karte_aus(a, await batterien({ frisch }), basis);
	} catch (f) {
		console.warn('[pleje] Keine Karte:', (f as Error).message);
		return null;
	}
}

function karte_aus(a: FuerKarte, b: Batterien | null, basis: string): Karte | null {
	if (!b) return null;
	if (von_pleje(a) && a.labels.zelltyp) return zelltyp_karte(a.labels.zelltyp, b, basis);
	return batterie_karte(a.labels, b, basis, tag_schluessel(new Date()));
}

/** So lange wartet die Seite eines Alarms auf Pleje. Meist antwortet es viel schneller, dann schiebt sich nichts mehr dazwischen. */
const SEITE_MS = 150;

export type KarteZurSeite = {
	/** Dauert es länger, kommt sie nach. */
	karte: Karte | Promise<Karte | null> | null;
	/** Bis dahin: was Pleje zuletzt über die Batterien sagte. */
	vorerst: Karte | null;
	/** Dass eine kommt, steht schon fest: Der Alarm nennt eine Aufgabe. Die Seite hält ihr den Platz frei. */
	kommt: boolean;
};

/** Für die Seite eines Alarms: die Karte gleich mit. Antwortet Pleje nicht schnell genug, vorerst das, was es zuletzt über die Batterien sagte. */
export async function karte_zur_seite(a: FuerKarte): Promise<KarteZurSeite> {
	const spaeter = pleje_karte(a);
	let uhr: NodeJS.Timeout | undefined;
	const zu_spaet = new Promise<undefined>((fertig) => (uhr = setTimeout(() => fertig(undefined), SEITE_MS)));
	const gleich = await Promise.race([spaeter, zu_spaet]).finally(() => clearTimeout(uhr));
	if (gleich !== undefined) return { karte: gleich, vorerst: null, kommt: false };
	if (von_pleje(a) && aufgabe_id_aus(a.labels)) return { karte: spaeter, vorerst: null, kommt: true };
	const z = await pleje_zugang();
	return { karte: spaeter, vorerst: z && alter() < BRAUCHBAR_MS ? karte_aus(a, speicher!.daten, z.link ?? z.url) : null, kommt: false };
}

/* ------------------------------------------------------------------ */
/* Erledigen                                                           */
/* ------------------------------------------------------------------ */

/** Was sich zurücknehmen lässt. */
export type Rueckweg = { art: 'wechsel' | 'erledigt'; id: number };
export const ist_rueckweg_art = (w: unknown): w is Rueckweg['art'] => w === 'wechsel' || w === 'erledigt';

/** Neue Batterie: Pleje trägt den Wechsel ein, sagt es Home Assistant und nimmt die Zellen aus dem Vorrat. */
export async function batterie_gewechselt(id: string): Promise<{ text: string; zurueck: Rueckweg }> {
	const r = await verlangen<{ wechsel_id: number; name: string; hinweise: string[] }>('POST', '/batterien/gewechselt', { id });
	vergessen();
	return { text: ['Wechsel in Pleje eingetragen.', ...r.hinweise].join(' '), zurueck: { art: 'wechsel', id: r.wechsel_id } };
}

export async function aufgabe_erledigt(id: number): Promise<{ text: string; zurueck: Rueckweg }> {
	const r = await verlangen<{ erledigt_id: number; naechste: { faellig_am: string | null; text: string }; material: string | null }>('POST', `/aufgaben/${id}/erledigen`, {});
	const wieder = r.naechste.faellig_am ? `Wieder am ${tag_mit_jahr(r.naechste.faellig_am)}.` : null;
	return { text: ['In Pleje erledigt.', wieder, r.material].filter(Boolean).join(' '), zurueck: { art: 'erledigt', id: r.erledigt_id } };
}

export async function zuruecknehmen(z: Rueckweg) {
	await verlangen('DELETE', z.art === 'wechsel' ? `/batteriewechsel/${z.id}` : `/erledigt/${z.id}`);
	vergessen();
}

/** Setzt alles, was an Zellen fehlt, in Styr auf die Einkaufsliste. */
export async function auf_die_liste(): Promise<string> {
	const { eingetragen } = await verlangen<{ eingetragen: { typ: string; menge: number }[] }>('POST', '/batterien/auf-die-liste');
	vergessen();
	return eingetragen.length ? `Auf der Einkaufsliste: ${eingetragen.map((e) => `${e.menge} × ${e.typ}`).join(', ')}` : 'Stand schon auf der Einkaufsliste';
}
