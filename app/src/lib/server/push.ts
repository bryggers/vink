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
import { PUSH_FRIST_MS, ueberholt } from '#lib/marke';
import { in_ruhe, tag_schluessel } from '#lib/zeit';
import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import { VAPID_PRIVATE_KEY, VAPID_SUBJECT } from '$app/env/private';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { mit_geduld, nie_verbunden, Verstummt } from './abruf';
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

/** Dazu kommt beim Verschicken: `nr` zum Wiedererkennen (`nummer`), `folge` für die Reihenfolge, `stand` für offene Seiten (lib/frische.ts). */
type Beigabe = { nr?: string; folge?: number; stand?: string };

export function nutzlast(m: Mitteilung & Beigabe, auch: string[] = []): string {
	let s = JSON.stringify(m);
	for (let n = 2000; Buffer.byteLength(s) > NUTZLAST_BYTES && n > 50; n = Math.floor(n * 0.8)) {
		m = { ...m, titel: kuerzen(m.titel, 200), text: m.text && kuerzen(m.text, n) };
		s = JSON.stringify(m);
	}
	// Weitere passende Nummern nur, soweit sie neben den Alarmtext passen.
	for (let n = auch.length; n > 0; n = Math.floor(n / 2)) {
		const mit = JSON.stringify({ ...m, auch: auch.slice(0, n) });
		if (Buffer.byteLength(mit) <= NUTZLAST_BYTES) return mit;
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
async function packen(m: Mitteilung, nr: string, auch: string[], zahl?: () => Promise<number | undefined>): Promise<string> {
	const aktiv = zahl ? await zahl().catch(() => undefined) : m.aktiv;
	return nutzlast({ ...m, aktiv, nr, folge: await naechste_folge(), stand: stand_schreiben(stand()) }, auch);
}

export type Anlass = {
	/** Es geht um einen kritischen Alarm. */
	kritisch: boolean;
	/** Entwarnung statt Alarm. */
	entwarnung: boolean;
	/** Kritisch war daran nur, was schon länger vorbei ist. */
	vorbei?: boolean;
};

/** Sofort zustellen, auch im Stromsparmodus und in der Nachtruhe. */
export const eilig = (a: Anlass) => a.kritisch && !a.entwarnung && !a.vorbei;

/**
 * Ob ein Gerät diesen Anlass gemeldet haben will: `ja`, `nein`, oder
 * `ruhe` – eigentlich ja, aber gerade ist Nachtruhe und es eilt
 * nicht. Das zählt für die Zusammenfassung am Morgen. Die sagt, nichts davon sei
 * kritisch gewesen. War es das, kommt es stattdessen am Morgen selbst (`morgen`).
 */
export function geraet_will(
	g: Pick<PushAnmeldung, 'umfang' | 'entwarnungen' | 'ruheVon' | 'ruheBis'>,
	anlass: Anlass,
	jetzt = new Date()
): 'ja' | 'nein' | 'ruhe' | 'morgen' {
	if (anlass.entwarnung && !g.entwarnungen) return 'nein';
	if (g.umfang === 'kritisch' && !anlass.kritisch) return 'nein';
	if (eilig(anlass) || !in_ruhe(g.ruheVon, g.ruheBis, jetzt)) return 'ja';
	return anlass.kritisch && anlass.vorbei ? 'morgen' : 'ruhe';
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
/** Steht das schon da? Ein späteres Mal desselben Alarms spricht für die früheren mit. Dass er brennt, sagt keine Warnung von vorhin. */
export const steht_in = (da: Aussage[]) => (x: Aussage) => da.some((y) => y.wer === x.wer && y.feuert === x.feuert && y.mal >= x.mal && (y.kritisch || !x.kritisch || !x.feuert));
/** Sagt die eine alles, was die andere sagt? */
export const sagt_alles = (eine: Aussage[], andere: Aussage[]) => andere.length > 0 && andere.every(steht_in(eine));

/**
 * Steht der Alarm dort noch, zu dem es jetzt „Behoben“ heißen soll? Ein früheres Mal genügt, wenn
 * danach nichts mehr kam: Alertmanager hält zwei kurz hintereinander für eines. `da`: das Neueste zuerst.
 */
export const alarm_steht = (da: Aussage[]) => (x: Aussage) => steht_in(da)({ ...x, feuert: true }) || da.find((y) => y.wer === x.wer)?.feuert === true;

/** Was jedes Gerät schon las, je Alarm das letzte Mal, das Neueste zuerst. Nur im Speicher: Nach einem Neustart klingelt es höchstens einmal zu viel. */
const gelesen = new Map<string, Aussage[]>();
const GELESEN_HOECHSTENS = 1000;
/** Seit wann Vink das weiß. */
let gelesen_seit = Date.now();
function las(id: string, sagt: Aussage[]) {
	/** Kommt der Alarm dort noch einmal, steht sein „Behoben“ von vorhin nicht mehr da. */
	const wieder_da = (x: Aussage) => !x.feuert && sagt.some((y) => y.wer === x.wer && y.feuert && y.mal === x.mal);
	gelesen.set(id, [...sagt, ...(gelesen.get(id) ?? []).filter((x) => !steht_in(sagt)(x) && !wieder_da(x))].slice(0, GELESEN_HOECHSTENS));
}

/** Was hinausging, ohne dass es der Push-Dienst annahm, je Gerät das Letzte zuerst. `offen`: So oft kam gar keine Antwort. Dann ist es vielleicht trotzdem da. `um`: Wann der letzte Versuch endete. */
const ungewiss = new Map<string, { nr: string; id: string; sagt: Aussage[]; offen: number; um: number }[]>();
const UNGEWISS_HOECHSTENS = 200;

/** Eine Mitteilung, und was sie zu jedem Alarm darin sagt. */
export type Brief = { m: Mitteilung; anlass: Anlass; sagt: Aussage[] };
/** Wofür sie klingeln soll: für jedes Mal darin, auch wenn nur sein Ende dasteht, und als „Behoben“ für jedes Ende. */
const klingelt_fuer = ({ sagt, anlass }: Brief) => sagt.map((x) => ({ ...x, feuert: !anlass.entwarnung }));
/**
 * Wie sie lauten muss, wenn sie erst später ankommt (eingang.ts). `kennt`: Das las das Gerät
 * schon. `stumm`: Davon will gerade niemand hören, vielleicht aber später. Fehlt beides,
 * braucht sie niemand mehr.
 */
type Auffrischen = (kennt: Aussage[]) => Promise<{ brief?: Brief; stumm?: Rest }>;
export type Rest = { sagt: Aussage[]; auffrischen: Auffrischen };

type Sache = {
	/** Dieselbe bei jedem Versuch, auch wenn ihn der Takt oder der Absender von vorn beginnt. */
	id?: string;
	/** Etwas davon wusste noch niemand. Sonst erinnert nur jemand daran, und das soll noch einmal klingeln. */
	neu?: boolean;
	auffrischen?: Auffrischen;
	/** Zu welchen Alarmarten sie gehört (eingang.ts › `stichwort`), und ob dahinter schon etwas Kritisches wartet. */
	arten?: string[];
	draengt?: boolean;
	/** Für das App-Symbol, gelesen erst beim Verschicken. */
	zahl?: () => Promise<number | undefined>;
};
/** Eine Mitteilung auf dem Weg zu einem Gerät. */
type Sendung = Posten & Omit<Gemeldet, 'nr'> & Pick<Mitteilung, 'marke' | 'daneben'> & { /** Solange sie liegt, auch, was gerade stumm ist. */ sagt: Aussage[]; arten: string[] };

const enthaelt = (eine: Sendung, andere: Sendung) => sagt_alles(eine.sagt, andere.sagt);
/**
 * Je Gerät eine: Hängt eines, warten die anderen nicht mit, und jedes bekommt seine
 * Mitteilungen in der richtigen Folge. Was liegen blieb, ersetzt eine neuere mit
 * derselben Marke. Nur Kritisches muss sie auch nennen: Von jedem Brand soll das Gerät
 * erfahren, auch wenn es inzwischen woanders brennt. Muss die ältere deshalb bleiben und
 * sagt alles, was in der neueren steht, klingelt es dafür nicht zweimal.
 */
const schlangen = new Map<string, ReturnType<typeof schlange<Sendung>>>();
const ersetzt = (neu: Sendung, alt: Sendung) => enthaelt(neu, alt) || (ueberholt(alt, neu) && alt.sagt.filter((x) => x.kritisch && x.feuert).every(steht_in(neu.sagt)));
function schlange_von(g: PushAnmeldung) {
	if (!schlangen.has(g.id)) schlangen.set(g.id, schlange<Sendung>({ ersetzt, enthaelt, folgt: (neu, alt) => ueberholt(alt, neu) }));
	return schlangen.get(g.id)!;
}
/** Dahinter wartet etwas Kritisches: Dann eilt auch, was bei den Geräten davor steht. */
export function schlangen_vorlassen(arten: string[]) {
	for (const s of schlangen.values()) s.vorlassen((x) => x.arten.some((a) => arten.includes(a)));
}
/** Vielleicht ist wieder laut, was stumm war, oder die Nacht vorbei (jede Minute, eingang.ts › `takten`). */
export function schlangen_wecken() {
	for (const s of schlangen.values()) s.wecken();
}
/** Das Gerät gibt es nicht mehr. Ohne Angabe alle, beim Beenden: Was dann noch fehlt, ist verloren, und niemand wartet darauf. */
export function schlangen_aufloesen(ids?: string[]) {
	if (!ids) gelesen_seit = Date.now();
	for (const id of ids ?? [...schlangen.keys()]) schlangen.get(id)?.aufloesen(), schlangen.delete(id), gelesen.delete(id), ungewiss.delete(id);
}

/** Was die Schlange und das Gerät von einem Brief wissen müssen. */
function umschlag(brief: Brief) {
	const { titel, pfad = '/aktiv', marke, daneben } = brief.m;
	return { titel: kuerzen(titel, 200), pfad, marke, daneben, sagt: brief.sagt, eilt: eilig(brief.anlass) };
}

/**
 * Eine Mitteilung für ein Gerät, vom ersten Versuch bis zum letzten. Wer sie erst später
 * bekommt, liest, was dann gilt: Vielleicht ist der Alarm inzwischen vorbei oder stumm.
 */
function sendung(g: PushAnmeldung, brief: Brief, { id = randomUUID(), neu = false, arten = [], draengt = false, zahl, auffrischen }: Sache, angekommen?: (wie: Brief) => void): Sendung {
	let bis = Date.now() + PUSH_FRIST_MS;
	/** Diese Alarme hat das Gerät wohl: Was es vor dem Start las, weiß Vink nicht mehr. */
	const von_frueher = brief.anlass.entwarnung ? brief.sagt.filter((x) => x.mal < gelesen_seit * 1000).map((x) => ({ ...x, feuert: true })) : [];
	const kennt = () => [...(gelesen.get(g.id) ?? []), ...von_frueher];
	/**
	 * Eine frühere Nummer passt, wenn darunter schon alles stand, wofür es klingeln soll und was
	 * das Gerät nicht sicher weiß. Für den Rest einer Gruppe passen manchmal mehrere. Welche ankam,
	 * weiß nur das Gerät. Die wahrscheinlichste steht vorn, falls nur für eine Platz ist.
	 * Erinnert jemand eigens, zählen nur Versuche für diese Erinnerung.
	 */
	const nummer = () => {
		const neues = klingelt_fuer(brief).filter((x) => !steht_in(gelesen.get(g.id) ?? [])(x));
		const erinnert = !neu && brief.m.schwere !== 'behoben';
		const passend = (ungewiss.get(g.id) ?? []).filter((u) => (!erinnert || u.id === id) && sagt_alles(u.sagt, neues.length ? neues : brief.sagt));
		const [nr = randomUUID(), ...auch] = passend.sort((x, y) => y.offen - x.offen).map((u) => u.nr);
		return { nr, auch };
	};
	/** So lange läuft auch die Frist nicht. */
	const ruhen = () => ((bis = Date.now() + PUSH_FRIST_MS), 'ruht' as const);
	const s: Sendung = {
		...umschlag(brief),
		eilt: eilig(brief.anlass) || draengt,
		arten,
		angekommen: () => angekommen?.(brief),
		async tun(spaet, noch_noetig) {
			// Das las es schon: den Alarm, als er aus dieser Schlange kam, oder statt „Behoben“ gleich „Vorbei: …“. Beim späteren Versuch achtet darauf `auffrischen`, da hängt vielleicht noch etwas Stummes daran.
			if (!spaet && (neu || brief.anlass.entwarnung) && sagt_alles(kennt(), brief.sagt)) return 'ja';
			// Steht der Alarm dort gar nicht, sagt ihm „Behoben“ nichts.
			spaet ||= brief.anlass.entwarnung && !brief.sagt.every(alarm_steht(kennt()));
			let stumm: Rest | undefined;
			if (spaet) {
				if (Date.now() > bis) return 'entfaellt';
				const jetzt = (await auffrischen?.(kennt())) ?? { brief };
				if (!jetzt.brief) return jetzt.stumm ? ruhen() : 'leer';
				brief = jetzt.brief;
				stumm = jetzt.stumm;
				// Solange beides zusammen liegt, geht es um mehrere: „Behoben“ für den einen räumt den anderen nicht weg.
				Object.assign(s, umschlag(brief), stumm && { pfad: '/aktiv', sagt: [...brief.sagt, ...stumm.sagt] });
				if (!noch_noetig()) return 'entfaellt';
				// Inzwischen kann es abgemeldet sein, Nachtruhe haben oder weniger wissen wollen.
				const [da] = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.id, g.id));
				if (!da) return schlangen_aufloesen([g.id]), 'entfaellt';
				g = da;
			}
			const will = geraet_will(g, brief.anlass);
			if (will === 'morgen') return ruhen();
			if (spaet && will === 'ruhe') await ruhe_merken([g.id], id);
			let a: Ausgang = 'entfaellt';
			if (!spaet || will === 'ja') {
				const { nr, auch } = nummer();
				const bisher = ungewiss.get(g.id) ?? [];
				let offen = bisher.find((u) => u.nr === nr)?.offen ?? 0;
				a = await an_geraet(g, { nr, ...umschlag(brief) }, await packen(brief.m, nr, auch, zahl), eilig(brief.anlass), bis, () => offen++);
				if (a === 'ja') las(g.id, brief.sagt);
				if (a !== 'nein') ungewiss.set(g.id, [...(a === 'ja' ? [] : [{ nr, id, sagt: [...brief.sagt, ...klingelt_fuer(brief)], offen, um: Date.now() }]), ...bisher.filter((u) => u.nr !== nr)].slice(0, UNGEWISS_HOECHSTENS));
			}
			// Was davon stumm ist, bleibt für sich liegen, auch wenn der Push-Dienst das andere ablehnt, und „Behoben“, wenn der Alarm dort steht. Ging es gerade nicht, noch alles zusammen.
			if (stumm?.sagt.some((x) => x.feuert || alarm_steht(kennt())(x)) && a !== 'spaeter' && a !== 'schweigt') {
				Object.assign(s, umschlag(brief));
				const { sagt, auffrischen } = stumm;
				const rest = { m: { ...brief.m, pfad: '/aktiv' }, anlass: { kritisch: sagt.some((x) => x.kritisch), entwarnung: !sagt.some((x) => x.feuert) }, sagt };
				// Kam vom ersten Teil nichts an, ist es noch dieselbe: Der Morgen zählt sie einmal.
				schlange_von(g).nachlegen(a === 'ja' ? sendung(g, rest, { neu: true, arten, zahl, auffrischen }) : sendung(g, rest, { id, neu: true, arten, zahl, auffrischen }, angekommen));
			}
			return a;
		}
	};
	return s;
}

/** Nur über die Schlange des Geräts rufen. `ohne_antwort`: Es kam keine, und vielleicht ist es trotzdem da. */
async function an_geraet(g: PushAnmeldung, m: Gemeldet & Pick<Sendung, 'marke' | 'daneben'>, inhalt: string, eilt: boolean, bis: number, ohne_antwort: () => void): Promise<Ausgang> {
	const versuchen = () => senden(g, inhalt, eilt, bis).catch((f) => (f instanceof WebPushError || nie_verbunden(f) || ohne_antwort(), Promise.reject(f)));
	try {
		try {
			await versuchen();
		} catch (f) {
			if (!nur_kurz(f)) throw f;
			await new Promise((weiter) => setTimeout(weiter, PAUSE_MS));
			await versuchen();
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
		// `web-push` sagt nur „unexpected response code“. Woran es lag, steht in der Antwort, bei Apple etwa BadJwtToken.
		const text = fehler instanceof WebPushError ? `Antwort ${code} ${String(fehler.body ?? '').replace(/[\p{C}\s]+/gu, ' ').slice(0, 200)}`.trim() : fehler instanceof Error ? fehler.message : String(fehler);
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
	/** Die wollen sie haben, manche erst am Morgen. */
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
	return { angemeldet: alle.length, wollen: alle.filter((x) => x.will === 'ja' || x.will === 'morgen').map((x) => x.g), in_ruhe: alle.filter((x) => x.will === 'ruhe').map((x) => x.g.id) };
}

export type Verschickt = {
	/** Bei so vielen hat der Push-Dienst sie bisher angenommen. Wollte sie jemand und steht hier 0, geht es gerade bei keinem: Dann greift der Ersatzweg. */
	zugestellt: number;
	/** Alle, die sie wollen, wollen sie erst am Morgen. */
	schlafen: boolean;
	/** Löst sich ein, wenn es jedes Gerät einmal versucht hat. */
	am_ende: Promise<unknown>;
	/** Hat sie noch keines: Behalten sie die Geräte, bis es wieder geht? Nicht, wenn sie über den Ersatzweg ankam. */
	behalten: (ja: boolean) => void;
	/** Ruft bei jedem Gerät, das sie erst jetzt bekommt, mit der Zahl derer, die sie haben, und wie sie dort lautete. */
	spaeter: (f: (zugestellt: number, brief: Brief) => void) => void;
};

/**
 * Schickt eine Mitteilung an alle, die sie wollen (`empfaenger`). Hat sie ein Gerät,
 * geht es weiter: Eines, das hängt, hält die anderen nicht auf und bekommt sie, sobald
 * es wieder antwortet. Steht sofort in jeder Schlange, vor dem ersten Warten.
 */
export async function an_alle(wollen: PushAnmeldung[], brief: Brief, sache: Sache): Promise<Verschickt> {
	let zugestellt = 0;
	let zuletzt_so = brief;
	let hoert: Parameters<Verschickt['spaeter']>[0] | undefined;
	let eines = () => {};
	const hat_eines = new Promise<void>((f) => (eines = f));
	const behalten = (ja: boolean) => plaetze.forEach((p) => p.behalten(ja));
	const plaetze = wollen.map((g) => {
		const s = schlange_von(g);
		// Steht dort schon etwas an, dauert es: Dann wartet Vink darauf nicht noch einmal.
		const frei = !s.besetzt();
		return { frei, ...s.anstellen(sendung(g, brief, sache, (wie) => (zugestellt++, (zuletzt_so = wie), behalten(true), eines(), hoert?.(zugestellt, wie)))) };
	});
	const am_ende = Promise.all(plaetze.map((p) => p.ausgang));
	const gleich = Promise.all(plaetze.filter((p) => p.frei).map((p) => p.ausgang));
	await Promise.race([am_ende, hat_eines.then(() => Promise.race([gleich, new Promise((um) => setTimeout(um, NACHZUEGLER_MS))]))]);
	const bisher = zugestellt;
	// Kam sie nirgends an, hat es jedes schon versucht.
	const schlafen = bisher === 0 && plaetze.length > 0 && (await am_ende).every((a) => a === 'ruht');
	return { zugestellt: bisher, schlafen, am_ende, behalten, spaeter: (f) => ((hoert = f), zugestellt > bisher && f(zugestellt, zuletzt_so)) };
}

/** Welche Mitteilungen je Gerät für die Zusammenfassung schon zählen. Dieselbe holen die Schlange und der Takt hervor, jeder für sich. */
const gezaehlt = new Map<string, Set<string>>();

/** Diese Geräte haben in ihrer Nachtruhe die Mitteilung `welche` verpasst. */
export async function ruhe_merken(geraete: string[], welche: string) {
	const neu = geraete.filter((id) => !gezaehlt.get(id)?.has(welche));
	if (neu.length === 0) return;
	for (const id of neu) gezaehlt.set(id, (gezaehlt.get(id) ?? new Set()).add(welche));
	await db
		.update(pushAnmeldung)
		.set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + 1` })
		.where(inArray(pushAnmeldung.id, neu))
		.catch((f) => {
			for (const id of neu) gezaehlt.get(id)?.delete(welche);
			throw f;
		});
}

/** Probe an die Geräte eines Benutzers (Einstellungen). */
export async function an_benutzer(benutzer_id: string, mitteilung: Mitteilung): Promise<number> {
	if (!push_bereit()) return 0;
	const geraete = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, benutzer_id));
	// Wer sie angefordert hat, erfährt gleich, ob sie ankam. Nachkommen soll sie nicht.
	const ergebnisse = await Promise.all(geraete.map((g) => schlange_von(g).anstellen(sendung(g, { m: mitteilung, anlass: { kritisch: true, entwarnung: false }, sagt: [] }, {}), false).ausgang));
	return ergebnisse.filter((e) => e === 'ja').length;
}

/**
 * Ende der Nachtruhe: Wer in der Nacht etwas verpasst hat, bekommt eine
 * Zusammenfassung mit Weg in den Verlauf. Läuft jede Minute
 * (takt.ts); am Tag tut es nichts, weil niemand etwas verpasst.
 */
export async function nachtruhe_pruefen(jetzt = new Date()) {
	if (!push_bereit()) return;
	const offen = await db.select().from(pushAnmeldung).where(gt(pushAnmeldung.ruheVerpasst, 0));
	await Promise.all(offen.filter((g) => !in_ruhe(g.ruheVon, g.ruheBis, jetzt) && !liegt_wohl_da(g, jetzt)).map((g) => zusammenfassen(g, jetzt)));
}

const ZUSAMMENFASSUNG = 'nachtruhe';
/**
 * Kam vom Push-Dienst keine Antwort, ist die Zusammenfassung vielleicht trotzdem da. Dann schickt
 * Vink sie immer seltener noch einmal, nach zwei Minuten, vier, acht und dann alle fünfzehn.
 * Riss die Verbindung zweimal ab, zählt der Anlauf doppelt (`an_geraet`), dann nach vier und fünfzehn.
 * Klingeln tut sie nicht mehr, aber sie läge sonst jede Minute wieder obenauf.
 */
function liegt_wohl_da(g: PushAnmeldung, jetzt: Date): boolean {
	const u = ungewiss.get(g.id)?.find((x) => x.id === ZUSAMMENFASSUNG);
	if (!u?.offen) return false;
	// Unter null: Damals ging die Uhr vor.
	const her = jetzt.getTime() - u.um;
	return her >= 0 && her < Math.min(2 ** u.offen, 15) * 60_000;
}

async function zusammenfassen(g: PushAnmeldung, jetzt: Date) {
	const n = g.ruheVerpasst;
	// Erst zurücksetzen: Eine Zusammenfassung lieber verlieren als doppelt schicken.
	const [frei] = await db
		.update(pushAnmeldung)
		.set({ ruheVerpasst: 0 })
		.where(and(eq(pushAnmeldung.id, g.id), eq(pushAnmeldung.ruheVerpasst, n)))
		.returning({ id: pushAnmeldung.id });
	if (!frei) return;
	gezaehlt.delete(g.id);
	const m: Mitteilung = {
		titel: 'Während der Nachtruhe',
		text: n === 1 ? 'Eine Mitteilung kam leise an. Nichts davon war kritisch.' : `${n} Mitteilungen kamen leise an. Nichts davon war kritisch.`,
		pfad: '/verlauf?ansicht=mitteilungen',
		marke: ZUSAMMENFASSUNG,
		schwere: 'info'
	};
	// Jeder Versuch desselben Morgens ist dieselbe, solange nichts dazukam: Daran erkennt sie das Gerät und klingelt nur einmal.
	const mal = Number(tag_schluessel(jetzt).replaceAll('-', '')) * 1000 + n;
	const sagt = [{ wer: ZUSAMMENFASSUNG, feuert: true, kritisch: false, mal }];
	// Konnte der Push-Dienst gerade nicht, ist sie noch offen und kommt wieder dran.
	const a = await schlange_von(g).anstellen(sendung(g, { m, anlass: { kritisch: false, entwarnung: false }, sagt }, { id: ZUSAMMENFASSUNG }), false).ausgang;
	if (a === 'spaeter' || a === 'schweigt') {
		await db
			.update(pushAnmeldung)
			.set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + ${n}` })
			.where(eq(pushAnmeldung.id, g.id));
	}
}
