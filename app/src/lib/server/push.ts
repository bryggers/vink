/**
 * Mitteilungen aufs Handy (Web Push).
 *
 * Jede Mitteilung geht an **alle** angemeldeten Geräte: Wer ein Konto in
 * Vink hat, soll die Alarme bekommen. Je Gerät lässt sich der Umfang
 * einschränken (nur kritische, ohne Entwarnungen, Nachtruhe).
 *
 * Auf dem iPhone entsteht eine Anmeldung erst, wenn Vink über „Zum
 * Home-Bildschirm“ installiert ist.
 *
 * Kein Aufruf hier wirft nach außen: Ein Eingang darf nicht scheitern,
 * nur weil ein Push-Dienst gerade nicht antwortet.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Gemeldet } from '#lib/angetippt';
import { stand_schreiben } from '#lib/frische';
import { ueberholt } from '#lib/marke';
import { in_ruhe } from '#lib/zeit';
import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import { VAPID_PRIVATE_KEY, VAPID_SUBJECT } from '$app/env/private';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { mit_geduld, Verstummt } from './abruf';
import { db } from './db';
import { pushAnmeldung, type PushAnmeldung } from './db/schema';
import { stand } from './live';
import { schlange, type Ausgang, type Posten } from './reihen';

let eingerichtet: boolean | undefined;
/**
 * Kann Vink Mitteilungen schicken? Ohne alle drei Werte nicht, und auch nicht
 * mit unbrauchbaren: Dann soll ein Alarm den Ersatzweg nehmen, statt jedes Mal
 * an ihnen zu scheitern.
 */
export function push_bereit(): boolean {
	if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return false;
	if (eingerichtet === undefined) {
		try {
			setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
			eingerichtet = true;
		} catch (f) {
			console.error('[push] Die VAPID-Werte sind unbrauchbar, es gibt keine Mitteilungen:', (f as Error).message);
			eingerichtet = false;
		}
	}
	return eingerichtet;
}

export type Mitteilung = {
	titel: string;
	text?: string;
	/** Wohin ein Tipp auf die Mitteilung führt. */
	pfad?: string;
	/** Gleiche Marke ersetzt die vorige Mitteilung (Service Worker, `tag`). */
	marke?: string;
	/** Von derselben Alarmart feuert noch etwas, das hier nicht vorkommt: Dessen Mitteilung bleibt (lib/marke.ts). */
	daneben?: boolean;
	/** Zahl am App-Symbol: so viele Alarme feuern gerade. */
	aktiv?: number;
	/** Schwere, für das Symbol in der Mitteilung. */
	schwere?: string;
};

/**
 * Mehr als 4096 Bytes nimmt kein Push-Dienst an, verschlüsselt gerechnet, und
 * zu Großes lehnt er ganz ab. Ein gekürzter Text ist besser als keiner.
 */
const NUTZLAST_BYTES = 3800;
/** Kürzt auf `n` Zeichen, ohne eines zu zerteilen. */
const kuerzen = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`);

/** Dazu kommt beim Verschicken: `nr` zum Wiedererkennen, `folge` für die Reihenfolge, `stand` für offene Seiten (lib/frische.ts). */
type Beigabe = { nr?: string; folge?: number; stand?: string };

export function nutzlast(m: Mitteilung & Beigabe): string {
	let s = JSON.stringify(m);
	for (let n = 2000; Buffer.byteLength(s) > NUTZLAST_BYTES && n > 50; n = Math.floor(n * 0.8)) {
		s = JSON.stringify({ ...m, titel: kuerzen(m.titel, 200), text: m.text && kuerzen(m.text, n) });
	}
	return s;
}

/**
 * Was die Geräte zuletzt bekommen haben, je Endpunkt das Neueste zuerst.
 * Die Seite fragt danach, wenn iOS einen Tipp verschluckt hat
 * (lib/angetippt.ts). Nur im Speicher: Nach einem Neustart fehlt höchstens
 * ein Angebot, und in der Datenbank stünde es für nichts.
 */
const zuletzt = new Map<string, (Gemeldet & { marke?: string; um: number })[]>();
const ZULETZT_HOECHSTENS = 10;
const ZULETZT_MS = 12 * 3600_000;

/** Was in den letzten `seit_ms` an dieses Gerät ging, höchstens zwölf Stunden zurück. */
export function zuletzt_gemeldet(endpunkt: string, seit_ms: number): Gemeldet[] {
	const ab = Date.now() - Math.min(seit_ms, ZULETZT_MS);
	return (zuletzt.get(endpunkt) ?? []).filter((x) => x.um >= ab).map(({ nr, pfad, titel }) => ({ nr, pfad, titel }));
}

let zuletzt_vergeben = 0;
/**
 * Die wievielte Mitteilung das ist. Der Push-Dienst liefert nicht immer der Reihe
 * nach, und daran merkt es das Gerät (lib/marke.ts). Jede steht über der vorigen und
 * mindestens bei der Uhrzeit in Millisekunden: Spielt jemand eine Sicherung der
 * Datenbank ein, zählte sie sonst unter dem weiter, was die Geräte schon kennen, und
 * jeder neue Alarm gälte dort als überholt. In Sekunden liefe sie bei einer Flut der
 * Uhr davon. Antwortet die Datenbank nicht, zählt Vink von der letzten weiter. Kennt es
 * noch keine, geht die Mitteilung ohne hinaus.
 */
async function naechste_folge(): Promise<number | undefined> {
	try {
		const [z] = await db
			.select({ n: sql<string>`n` })
			.from(sql`(select setval('push_folge', greatest(nextval('push_folge'), (extract(epoch from clock_timestamp()) * 1000)::bigint, ${zuletzt_vergeben + 1}::bigint)) as n) as folge`);
		return (zuletzt_vergeben = Number(z.n));
	} catch (f) {
		console.error('[push] ohne Folge:', (f as Error).message);
		return zuletzt_vergeben ? ++zuletzt_vergeben : undefined;
	}
}

/** `zahl` für das App-Symbol. Erst in der Schlange des Geräts rufen: Was es später bekommt, braucht die höhere Folge und nennt, was dann gilt. */
async function packen(m: Mitteilung, nr: string, zahl?: () => Promise<number | undefined>): Promise<string> {
	const aktiv = zahl ? await zahl().catch(() => undefined) : m.aktiv;
	return nutzlast({ ...m, aktiv, nr, folge: await naechste_folge(), stand: stand_schreiben(stand()) });
}

export type Anlass = {
	/** Es geht um einen kritischen Alarm. */
	kritisch: boolean;
	/** Entwarnung statt Alarm. */
	entwarnung: boolean;
};

/** Sofort zustellen, auch im Stromsparmodus und in der Nachtruhe. */
const eilig = (a: Anlass) => a.kritisch && !a.entwarnung;

/**
 * Ob ein Gerät diesen Anlass gemeldet haben will: `ja`, `nein`, oder
 * `ruhe` – eigentlich ja, aber gerade ist Nachtruhe und es eilt
 * nicht. Das zählt für die Zusammenfassung am Morgen.
 */
export function geraet_will(
	g: Pick<PushAnmeldung, 'umfang' | 'entwarnungen' | 'ruheVon' | 'ruheBis'>,
	anlass: Anlass,
	jetzt = new Date()
): 'ja' | 'nein' | 'ruhe' {
	if (anlass.entwarnung && !g.entwarnungen) return 'nein';
	if (g.umfang === 'kritisch' && !anlass.kritisch) return 'nein';
	if (!eilig(anlass) && in_ruhe(g.ruheVon, g.ruheBis, jetzt)) return 'ruhe';
	return 'ja';
}

/** Wie viele Geräte überhaupt angemeldet sind – entscheidet über den Ersatzweg. */
export async function geraete_zahl(): Promise<number> {
	if (!push_bereit()) return 0;
	const zeilen = await db.select({ id: pushAnmeldung.id }).from(pushAnmeldung);
	return zeilen.length;
}

/** Danach gilt der Push-Dienst als verstummt. Von allein endet eine abgerissene Antwort nie, und alles Weitere wartete für immer. */
const GEDULD_MS = 8000;
/** So lange bis zum zweiten Versuch, wenn der Push-Dienst nur kurz nicht konnte. Kurz, denn so lange warten auch die nächsten Alarme für dieses Gerät. */
const PAUSE_MS = 500;

/** Danach hilft auch eine Mitteilung nicht mehr, und die App zeigt es ohnehin. So lange behält sie der Push-Dienst für ein Handy ohne Netz, und so lange versucht es Vink. */
const FRIST_MS = 12 * 3600_000;

function senden(g: PushAnmeldung, inhalt: string, eilt: boolean, bis: number): Promise<unknown> {
	const { host } = new URL(g.endpunkt);
	return mit_geduld(g.endpunkt, GEDULD_MS, (ms) => {
		let uhr: NodeJS.Timeout | undefined;
		const zu_lange = new Promise<never>((_, nein) => (uhr = setTimeout(() => nein(new Verstummt(host, ms)), ms)));
		const antwort = sendNotification(
			{ endpoint: g.endpunkt, keys: { p256dh: g.p256dh, auth: g.auth } },
			inhalt,
			{ timeout: ms, TTL: Math.max(0, Math.ceil((bis - Date.now()) / 1000)), urgency: eilt ? 'high' : 'normal' }
		);
		return Promise.race([antwort, zu_lange]).finally(() => clearTimeout(uhr));
	});
}

/** Überlastet, gestört oder die Leitung gerissen: Gleich noch einmal, dann geht es meist. Wer gar nicht antwortet, hat schon lange genug aufgehalten. */
function nur_kurz(f: unknown): boolean {
	if (f instanceof WebPushError) return f.statusCode === 429 || f.statusCode >= 500;
	return typeof (f as { code?: unknown } | null)?.code === 'string';
}

/** Was eine Mitteilung zu einem Alarm sagt: welcher, ob er feuert oder vorbei ist, und welches Mal. Das spätere ist größer. */
export type Aussage = { wer: string; feuert: boolean; kritisch: boolean; mal: number };
/** Steht das schon da? Ein späteres Mal desselben Alarms spricht für die früheren mit. */
const steht_in = (da: Aussage[]) => (x: Aussage) => da.some((y) => y.wer === x.wer && y.feuert === x.feuert && y.mal >= x.mal);
/** Sagt die eine alles, was die andere sagt? */
export const sagt_alles = (eine: Aussage[], andere: Aussage[]) => andere.length > 0 && andere.every(steht_in(eine));

type Sache = {
	/** Dieselbe `nr` bei jedem Versuch: Hatte das Gerät sie schon, klingelt es nicht noch einmal. */
	nr?: string;
	/** Was sie sagt, zu jedem Alarm darin. */
	sagt?: Aussage[];
	/** Für das App-Symbol, gelesen erst beim Verschicken. */
	zahl?: () => Promise<number | undefined>;
};
/** Eine Mitteilung auf dem Weg zu einem Gerät. */
type Sendung = Posten & Gemeldet & Pick<Mitteilung, 'marke' | 'daneben'> & { sagt: Aussage[] };

const enthaelt = (eine: Sendung, andere: Sendung) => sagt_alles(eine.sagt, andere.sagt);
/**
 * Je Gerät eine: Hängt eines, warten die anderen nicht mit, und jedes bekommt seine
 * Mitteilungen in der richtigen Folge. Was liegen blieb, ersetzt eine neuere mit
 * derselben Marke. Nur Kritisches muss sie auch nennen: Von einem kurzen Brand soll das
 * Gerät nicht erst durch „Behoben“ erfahren. Muss die ältere deshalb bleiben und sagt
 * alles, was in der neueren steht, klingelt es dafür nicht zweimal.
 */
const schlangen = new Map<string, ReturnType<typeof schlange<Sendung>>>();
const ersetzt = (neu: Sendung, alt: Sendung) => enthaelt(neu, alt) || (ueberholt(alt, neu) && alt.sagt.filter((x) => x.kritisch && x.feuert).every(steht_in(neu.sagt)));
function schlange_von(g: PushAnmeldung) {
	if (!schlangen.has(g.id)) schlangen.set(g.id, schlange<Sendung>({ ersetzt, enthaelt, folgt: (neu, alt) => ueberholt(alt, neu) }));
	return schlangen.get(g.id)!;
}
/** Das Gerät gibt es nicht mehr. Ohne Angabe alle, beim Beenden: Was dann noch fehlt, ist verloren, und niemand wartet darauf. */
export function schlangen_aufloesen(ids = [...schlangen.keys()]) {
	for (const id of ids) schlangen.get(id)?.aufloesen(), schlangen.delete(id);
}

/** Eine Mitteilung für ein Gerät, vom ersten Versuch bis zum letzten. */
function sendung(g: PushAnmeldung, m: Mitteilung, anlass: Anlass, { nr = randomUUID(), sagt = [], zahl }: Sache, angekommen?: () => void): Sendung {
	const eilt = eilig(anlass);
	const bis = Date.now() + FRIST_MS;
	const kopf = { nr, pfad: m.pfad ?? '/aktiv', titel: kuerzen(m.titel, 200), marke: m.marke, daneben: m.daneben };
	return {
		...kopf,
		eilt,
		sagt,
		angekommen,
		async tun(spaet) {
			if (spaet) {
				if (Date.now() > bis) return 'entfaellt';
				// Inzwischen kann es abgemeldet sein, Nachtruhe haben oder weniger wissen wollen.
				const [heute] = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.id, g.id)).catch(() => [g]);
				if (!heute) return schlangen_aufloesen([g.id]), 'entfaellt';
				g = heute;
				const will = geraet_will(g, anlass);
				if (will === 'ruhe') await ruhe_merken([g.id]).catch(() => undefined);
				if (will !== 'ja') return 'entfaellt';
			}
			return an_geraet(g, { ...kopf, inhalt: await packen(m, nr, zahl) }, eilt, bis);
		}
	};
}

/** Nur über die Schlange des Geräts rufen. */
async function an_geraet(g: PushAnmeldung, m: Gemeldet & Pick<Mitteilung, 'marke' | 'daneben'> & { inhalt: string }, eilt: boolean, bis: number): Promise<Ausgang> {
	try {
		try {
			await senden(g, m.inhalt, eilt, bis);
		} catch (f) {
			if (!nur_kurz(f)) throw f;
			await new Promise((weiter) => setTimeout(weiter, PAUSE_MS));
			await senden(g, m.inhalt, eilt, bis);
		}
	} catch (fehler) {
		const code = fehler instanceof WebPushError ? fehler.statusCode : 0;
		if (code === 404 || code === 410) {
			// Die Anmeldung ist tot: vom Home-Bildschirm geworfen oder vom
			// Browser aufgeräumt. Sonst sammeln sich Leichen.
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.id, g.id)).catch(() => undefined);
			zuletzt.delete(g.endpunkt);
			schlangen_aufloesen([g.id]);
			console.warn(`[push] Anmeldung ${g.geraetename ?? g.id} ist abgelaufen, entfernt.`);
			return 'nein';
		}
		const text = fehler instanceof Error ? fehler.message : String(fehler);
		console.error(`[push] an ${g.geraetename ?? g.id} fehlgeschlagen:`, text);
		await db
			.update(pushAnmeldung)
			.set({ letzterFehler: `${new Date().toISOString()} ${text}`.slice(0, 300) })
			.where(eq(pushAnmeldung.id, g.id))
			.catch(() => undefined);
		return fehler instanceof Verstummt ? 'schweigt' : code === 0 || nur_kurz(fehler) ? 'spaeter' : 'nein';
	}
	// Was sie auf dem Gerät wegnimmt, fehlt dort nicht, weil jemand getippt hat.
	const vorige = (zuletzt.get(g.endpunkt) ?? []).filter((x) => !ueberholt(x, m));
	zuletzt.set(g.endpunkt, [{ nr: m.nr, pfad: m.pfad, titel: m.titel, marke: m.marke, um: Date.now() }, ...vorige].slice(0, ZULETZT_HOECHSTENS));
	// Angekommen ist angekommen, auch wenn sich das gerade nicht aufschreiben lässt.
	await db
		.update(pushAnmeldung)
		.set({ zuletztBenutztAm: new Date(), letzterFehler: null })
		.where(eq(pushAnmeldung.id, g.id))
		.catch(() => undefined);
	return 'ja';
}

/** So lange wartet Vink noch auf die übrigen, wenn ein Gerät die Mitteilung schon hat. */
const NACHZUEGLER_MS = 1000;

export type Empfaenger = {
	/** So viele sind angemeldet. */
	angemeldet: number;
	/** Die wollen sie haben. */
	wollen: PushAnmeldung[];
	/** Denen sagt es morgens die Zusammenfassung (`ruhe_merken`). */
	in_ruhe: string[];
};

/** Wer diesen Anlass gemeldet haben will. */
export async function empfaenger(anlass: Anlass): Promise<Empfaenger> {
	if (!push_bereit()) return { angemeldet: 0, wollen: [], in_ruhe: [] };
	// Einmal gefragt, für alle: Sonst fiele zur vollen Stunde ein Gerät zwischen „Ruhe“ und „ja“ hindurch.
	const jetzt = new Date();
	const alle = (await db.select().from(pushAnmeldung)).map((g) => ({ g, will: geraet_will(g, anlass, jetzt) }));
	return { angemeldet: alle.length, wollen: alle.filter((x) => x.will === 'ja').map((x) => x.g), in_ruhe: alle.filter((x) => x.will === 'ruhe').map((x) => x.g.id) };
}

export type Verschickt = {
	/** Bei so vielen hat der Push-Dienst sie bisher angenommen. Wollte sie jemand und steht hier 0, geht es gerade bei keinem: Dann greift der Ersatzweg. */
	zugestellt: number;
	/** Löst sich ein, wenn es jedes Gerät einmal versucht hat. */
	am_ende: Promise<unknown>;
	/** Hat sie noch keines: Behalten sie die Geräte, bis es wieder geht? Nicht, wenn sie über den Ersatzweg ankam. */
	behalten: (ja: boolean) => void;
	/** Ruft bei jedem Gerät, das sie erst jetzt bekommt, mit der Zahl derer, die sie haben. */
	spaeter: (f: (zugestellt: number) => void) => void;
};

/**
 * Schickt eine Mitteilung an alle, die sie wollen (`empfaenger`). Hat sie ein Gerät,
 * geht es weiter: Eines, das hängt, hält die anderen nicht auf und bekommt sie, sobald
 * es wieder antwortet. Steht sofort in jeder Schlange, vor dem ersten Warten.
 */
export async function an_alle(wollen: PushAnmeldung[], mitteilung: Mitteilung, anlass: Anlass, sache: Sache): Promise<Verschickt> {
	let zugestellt = 0;
	let hoert: ((n: number) => void) | undefined;
	let eines = () => {};
	const hat_eines = new Promise<void>((f) => (eines = f));
	const behalten = (ja: boolean) => plaetze.forEach((p) => p.behalten(ja));
	const plaetze = wollen.map((g) => {
		const s = schlange_von(g);
		// Steht dort schon etwas an, dauert es: Dann wartet Vink darauf nicht noch einmal.
		const frei = !s.besetzt();
		return { frei, ...s.anstellen(sendung(g, mitteilung, anlass, sache, () => (zugestellt++, behalten(true), eines(), hoert?.(zugestellt)))) };
	});
	const am_ende = Promise.all(plaetze.map((p) => p.ausgang));
	const gleich = Promise.all(plaetze.filter((p) => p.frei).map((p) => p.ausgang));
	await Promise.race([am_ende, hat_eines.then(() => Promise.race([gleich, new Promise((um) => setTimeout(um, NACHZUEGLER_MS))]))]);
	const bisher = zugestellt;
	return { zugestellt: bisher, am_ende, behalten, spaeter: (f) => ((hoert = f), zugestellt > bisher && f(zugestellt)) };
}

/** Diese Geräte haben in ihrer Nachtruhe eine Mitteilung verpasst. */
export async function ruhe_merken(geraete: string[]) {
	if (geraete.length === 0) return;
	await db
		.update(pushAnmeldung)
		.set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + 1` })
		.where(inArray(pushAnmeldung.id, geraete));
}

/** Probe an die Geräte eines Benutzers (Einstellungen). */
export async function an_benutzer(benutzer_id: string, mitteilung: Mitteilung): Promise<number> {
	if (!push_bereit()) return 0;
	const geraete = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, benutzer_id));
	// Wer sie angefordert hat, erfährt gleich, ob sie ankam. Nachkommen soll sie nicht.
	const ergebnisse = await Promise.all(geraete.map((g) => schlange_von(g).anstellen(sendung(g, mitteilung, { kritisch: true, entwarnung: false }, {}), false).ausgang));
	return ergebnisse.filter((e) => e === 'ja').length;
}

/**
 * Ende der Nachtruhe: Wer in der Nacht etwas verpasst hat, bekommt eine
 * stille Zusammenfassung mit Weg in den Verlauf. Läuft jede Minute
 * (takt.ts); am Tag tut es nichts, weil niemand etwas verpasst.
 */
export async function nachtruhe_pruefen(jetzt = new Date()) {
	if (!push_bereit()) return;
	const offen = await db.select().from(pushAnmeldung).where(gt(pushAnmeldung.ruheVerpasst, 0));
	await Promise.all(offen.filter((g) => !in_ruhe(g.ruheVon, g.ruheBis, jetzt)).map(zusammenfassen));
}

async function zusammenfassen(g: PushAnmeldung) {
	const n = g.ruheVerpasst;
	// Erst zurücksetzen: Eine Zusammenfassung lieber verlieren als doppelt schicken.
	const [frei] = await db
		.update(pushAnmeldung)
		.set({ ruheVerpasst: 0 })
		.where(and(eq(pushAnmeldung.id, g.id), eq(pushAnmeldung.ruheVerpasst, n)))
		.returning({ id: pushAnmeldung.id });
	if (!frei) return;
	const m: Mitteilung = {
		titel: 'Während der Nachtruhe',
		text: n === 1 ? 'Eine Mitteilung kam leise an. Nichts davon war kritisch.' : `${n} Mitteilungen kamen leise an. Nichts davon war kritisch.`,
		pfad: '/verlauf?ansicht=mitteilungen',
		marke: 'nachtruhe',
		schwere: 'info'
	};
	// Konnte der Push-Dienst gerade nicht, ist sie noch offen und kommt in der nächsten Minute wieder dran.
	const a = await schlange_von(g).anstellen(sendung(g, m, { kritisch: false, entwarnung: false }, {}), false).ausgang;
	if (a === 'spaeter' || a === 'schweigt') {
		await db
			.update(pushAnmeldung)
			.set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + ${n}` })
			.where(eq(pushAnmeldung.id, g.id));
	}
}
