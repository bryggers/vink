/**
 * Alarmregeln mit Zustand aus vmalert oder Prometheus, für den Bereich
 * „Regeln“, die Wartung und den Weg vom Alarm zur Regel.
 *
 * Der Zustand muss frisch sein: „bahnt sich an“ kommt nie bei
 * Alertmanager an, nur die Quelle weiß es. Darum nur zehn Sekunden
 * Zwischenspeicher – genug, damit Liste, Bereich und Detail beim
 * Durchtippen nicht dreimal fragen. Und nur, solange sich nichts getan hat:
 * Kam seitdem ein Alarm, stünde sonst „Alle 82 Regeln ruhig“ neben der roten 1.
 */
import { NIE_STUMM_GRUPPEN } from '#lib/bereiche';
import { regeln_lesen, type Regel, type RegelKurz, type Regelwerk } from '#lib/regeln';
import { OHNE_KRITISCH } from '#lib/wartung';
import { json_abrufen, mit_geduld } from './abruf';
import { melden, stand } from './live';
import { laufende, passt, type Abgleicher, type Stummschaltung } from './stummschaltungen';
import { bei_wechsel, zugang, type Zugang } from './verbindungen';

export type { Regel } from '#lib/regeln';

const FRISCH_MS = 10_000;
let speicher: { am: number; nummer: number; werk: Regelwerk } | null = null;
/** Schwieg die Quelle beim letzten Mal? */
let schweigt = false;
bei_wechsel(() => ((speicher = null), (schweigt = false)));

/** Ohne eigene Verbindung liest Vink die Regeln dort, wo auch die Messwerte liegen. */
const regeln_zugang = async (): Promise<Zugang | null> => (await zugang('regeln')) ?? (await zugang('messwerte'));

export const regeln_verbunden = async () => (await regeln_zugang()) !== null;

const alter = () => (speicher ? Date.now() - speicher.am : Infinity);
/** Zählt die Abrufe. Eine Antwort, die ein späterer überholt hat, gilt nicht mehr. */
let begonnen = 0;
let gilt = 0;

async function holen(): Promise<Regelwerk> {
	const z = await regeln_zugang();
	if (!z) throw new Error('Keine Quelle für Regeln verbunden.');
	const ich = ++begonnen;
	const { nummer } = stand();
	/** Offene Seiten sollen es gleich erfahren: Daran hängt „Alles ruhig“. */
	const vermerken = (stumm: boolean) => {
		gilt = ich;
		if (schweigt !== stumm) (schweigt = stumm), melden();
	};
	try {
		const werk = regeln_lesen(await mit_geduld(z.url, 8000, (ms) => json_abrufen(z, '/api/v1/rules', { ms })));
		if (ich < gilt) return speicher?.werk ?? werk;
		speicher = { am: Date.now(), nummer, werk };
		vermerken(false);
		return werk;
	} catch (f) {
		// Wo nur die Messwerte liegen, gibt es vielleicht gar keine Regeln. Dann fehlt auch nichts.
		if (ich >= gilt && (speicher || (await zugang('regeln')))) vermerken(true);
		throw f;
	}
}

/** Antwortet die Quelle der Regeln gerade nicht? Dann prüft vielleicht niemand mehr, ob etwas los ist, und was in Alertmanager noch aktiv war, läuft dort ab. */
export const regeln_schweigen = () => schweigt;
/** Wann sie zuletzt antwortete. */
export const regeln_zuletzt = () => (speicher ? new Date(speicher.am) : null);

/** Jede Minute (takt.ts), sonst fiele es erst auf, wenn jemand die Regeln öffnet. */
export async function regeln_pruefen() {
	if (await regeln_verbunden()) await regelwerk(true).catch((f) => console.warn('[regeln]', (f as Error).message));
}

/**
 * Regelwerk mit Zustand. Wirft, wenn die Quelle fehlt oder nicht antwortet.
 * `zweifel` (locals): Die Seite war weg und will wissen, was jetzt ist, dann
 * genügt auch der Stand von eben nicht.
 */
export async function regelwerk(zweifel = false): Promise<Regelwerk> {
	return speicher && !zweifel && speicher.nummer === stand().nummer && alter() < FRISCH_MS ? speicher.werk : holen();
}

export const LEERES_WERK: Regelwerk = { art: 'prometheus', regeln: [] };

/** Dasselbe, aber leer statt Fehler, wo die Regeln nur helfen. */
export async function regelwerk_wenn_da(hoechstens_alt = 60_000): Promise<Regelwerk> {
	try {
		if (!(await regeln_verbunden())) return LEERES_WERK;
		return speicher && alter() < hoechstens_alt ? speicher.werk : await holen();
	} catch {
		return speicher?.werk ?? LEERES_WERK;
	}
}

/** Wie die Quelle in Sätzen heißt. */
export const quelle_name = (art: Regelwerk['art']) => (art === 'vmalert' ? 'vmalert' : 'Prometheus');

/**
 * Die Labels, die jeder Alarm dieser Regel sicher trägt. Eine
 * Stummschaltung, die darauf passt, trifft die ganze Regel.
 */
export function regel_labels(r: Pick<Regel, 'name' | 'gruppe' | 'labels'>, art: Regelwerk['art']): Record<string, string> {
	const fest = Object.fromEntries(Object.entries(r.labels).filter(([, v]) => !v.includes('{{')));
	return { ...fest, alertname: r.name, ...(art === 'vmalert' ? { alertgroup: r.gruppe } : {}) };
}

/**
 * Die Abgleicher, die diese Regel stumm schalten. Nennt sie keine feste Schwere,
 * bleibt Kritisches laut, solange es niemand ausdrücklich will: Unter demselben
 * Namen gibt es oft noch eine Stufe darüber.
 */
export function regel_abgleicher(r: Regel, art: Regelwerk['art'], auch_kritisches = false): Abgleicher[] {
	const l = regel_labels(r, art);
	return [
		{ name: 'alertname', value: l.alertname, isRegex: false },
		// Gleichnamige Regeln anderer Gruppen bleiben laut, wo sich das unterscheiden lässt.
		...(l.alertgroup ? [{ name: 'alertgroup', value: l.alertgroup, isRegex: false }] : []),
		// Dieselbe Regel gibt es oft in zwei Stufen: nur diese Stufe.
		...(l.severity ? [{ name: 'severity', value: l.severity, isRegex: false }] : auch_kritisches ? [] : [OHNE_KRITISCH])
	];
}

/** Welche anderen Regeln das noch träfe. Labels mit Vorlagen stehen erst am Alarm fest, da gilt: im Zweifel ja. */
export function trifft_auch(r: Regel, werk: Regelwerk): Regel[] {
	const m = regel_abgleicher(r, werk.art, true);
	return werk.regeln.filter((x) => x !== r && m.every((a) => x.labels[a.name]?.includes('{{') || passt([a], regel_labels(x, werk.art))));
}

/** Die Regeln über Vink selbst bleiben immer laut. */
export const stummbar = (r: Pick<Regel, 'gruppe'>) => !NIE_STUMM_GRUPPEN.has(r.gruppe);

/** Laufende Stummschaltungen; `null`, wenn sie sich nicht lesen lassen. */
export const laufende_wenn_da = () => laufende().catch(() => null);

/** Die laufenden Stummschaltungen, die die ganze Regel treffen. */
export function stumm_fuer(r: Regel, art: Regelwerk['art'], laufend: Stummschaltung[] | null): Stummschaltung[] {
	const l = regel_labels(r, art);
	return (laufend ?? []).filter((s) => passt(s.matchers, l));
}

/** Für Listen: ohne Ausdruck, Vorlagen und einzelne Alarme. */
export function kurz(r: Regel, art: Regelwerk['art'], laufend: Stummschaltung[] | null = null): RegelKurz {
	const stumm = stumm_fuer(r, art, laufend);
	return {
		stumm_bis: stumm.length ? stumm.map((s) => s.endsAt).sort().at(-1)! : null,
		gruppe: r.gruppe,
		name: r.name,
		nr: r.nr,
		titel: r.titel,
		schwere: r.schwere,
		zustand: r.zustand,
		feuernd: r.feuernd,
		anstehend: r.anstehend,
		wartezeit: r.wartezeit,
		seit: r.seit,
		fehler: r.fehler,
		ungeprueft: r.ungeprueft
	};
}

/* ------------------------------------------------------------------ */
/* Links in die Oberfläche der Quelle                                   */
/* ------------------------------------------------------------------ */

/** Link auf die Regel dort, wenn eine Adresse für den Browser bekannt ist. */
export async function regel_link(r: Regel, art: Regelwerk['art']): Promise<string | null> {
	const basis = (await regeln_zugang())?.link;
	if (!basis) return null;
	return art === 'vmalert'
		? `${basis}/vmalert/rule?group_id=${encodeURIComponent(r.gruppe_id)}&rule_id=${encodeURIComponent(r.id)}`
		: `${basis}/graph?g0.expr=${encodeURIComponent(r.ausdruck)}&g0.tab=0`;
}

/**
 * Link zur Quelle eines Alarms (`generatorURL`). Oft steht dort nur der
 * Name des Containers, den kein Handy auflöst. Mit bekannter Adresse
 * tauscht Vink den Host aus, sonst zeigt es den Link nur, wenn der Host
 * wie eine erreichbare Adresse aussieht (mit Punkt).
 */
export async function quelle_link(quelle: string | null, absender: string): Promise<string | null> {
	if (!quelle) return null;
	let u: URL;
	try {
		u = new URL(quelle);
	} catch {
		return null;
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
	const basis = absender === 'alertmanager' ? (await regeln_zugang())?.link : null;
	if (basis) return `${basis}${u.pathname}${u.search}`;
	return u.hostname.includes('.') ? u.href : null;
}
