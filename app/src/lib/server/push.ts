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
import { ueberholt } from '#lib/marke';
import { in_ruhe } from '#lib/zeit';
import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import { VAPID_PRIVATE_KEY, VAPID_SUBJECT } from '$app/env/private';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { mit_geduld, Verstummt } from './abruf';
import { db } from './db';
import { pushAnmeldung, type PushAnmeldung } from './db/schema';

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

export function nutzlast(m: Mitteilung & { nr?: string }): string {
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

/** Eine Mitteilung, fertig zum Verschicken. */
type Fertig = Gemeldet & Pick<Mitteilung, 'marke' | 'daneben'> & { inhalt: string };
function fertig(m: Mitteilung): Fertig {
	const nr = randomUUID();
	return { nr, pfad: m.pfad ?? '/aktiv', titel: kuerzen(m.titel, 200), marke: m.marke, daneben: m.daneben, inhalt: nutzlast({ ...m, nr }) };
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
/** So lange bis zum zweiten Versuch, wenn der Push-Dienst nur kurz nicht konnte. Kurz, denn so lange warten auch alle anderen Alarme. */
const PAUSE_MS = 500;

function senden(g: PushAnmeldung, inhalt: string, eilt: boolean): Promise<unknown> {
	const { origin, host } = new URL(g.endpunkt);
	return mit_geduld(origin, GEDULD_MS, (ms) => {
		let uhr: NodeJS.Timeout | undefined;
		const zu_lange = new Promise<never>((_, nein) => (uhr = setTimeout(() => nein(new Verstummt(host, ms)), ms)));
		const antwort = sendNotification(
			{ endpoint: g.endpunkt, keys: { p256dh: g.p256dh, auth: g.auth } },
			inhalt,
			// Ein Alarm von gestern Nacht hilft morgen früh nicht mehr als
			// Mitteilung, die App zeigt ihn ohnehin. Kritische Alarme
			// verfallen nach einer Stunde, alle anderen nach zwölf.
			{ timeout: ms, TTL: eilt ? 3600 : 12 * 3600, urgency: eilt ? 'high' : 'normal' }
		);
		return Promise.race([antwort, zu_lange]).finally(() => clearTimeout(uhr));
	});
}

/** Überlastet, gestört oder die Leitung gerissen: Gleich noch einmal, dann geht es meist. Wer gar nicht antwortet, hat schon lange genug aufgehalten. */
function nur_kurz(f: unknown): boolean {
	if (f instanceof WebPushError) return f.statusCode === 429 || f.statusCode >= 500;
	return typeof (f as { code?: unknown } | null)?.code === 'string';
}

/** `spaeter`: Der Push-Dienst konnte gerade nicht. `nein`: Diese Mitteilung nimmt er so nie an. */
type Ausgang = 'ja' | 'spaeter' | 'nein';

async function an_geraet(g: PushAnmeldung, m: Fertig, eilt: boolean): Promise<Ausgang> {
	try {
		try {
			await senden(g, m.inhalt, eilt);
		} catch (f) {
			if (!nur_kurz(f)) throw f;
			await new Promise((weiter) => setTimeout(weiter, PAUSE_MS));
			await senden(g, m.inhalt, eilt);
		}
	} catch (fehler) {
		const code = fehler instanceof WebPushError ? fehler.statusCode : 0;
		if (code === 404 || code === 410) {
			// Die Anmeldung ist tot: vom Home-Bildschirm geworfen oder vom
			// Browser aufgeräumt. Sonst sammeln sich Leichen.
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.id, g.id)).catch(() => undefined);
			zuletzt.delete(g.endpunkt);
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
		return code === 0 || nur_kurz(fehler) ? 'spaeter' : 'nein';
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

/**
 * Schickt eine Mitteilung an alle Geräte, die diesen Anlass wollen.
 * `gewollt` sind die Geräte, die es haben wollten, `zugestellt` die, bei
 * denen der Push-Dienst angenommen hat. Ist `gewollt` > 0 und
 * `zugestellt` 0, ist der Push-Weg kaputt – dann greift der Ersatzweg.
 * `in_ruhe` sind die, denen es morgens die Zusammenfassung sagt
 * (`ruhe_merken`).
 */
export async function an_alle(mitteilung: Mitteilung, anlass: Anlass): Promise<{ gewollt: number; zugestellt: number; in_ruhe: string[] }> {
	if (!push_bereit()) return { gewollt: 0, zugestellt: 0, in_ruhe: [] };
	// Einmal gefragt, für alle: Sonst fiele zur vollen Stunde ein Gerät zwischen „Ruhe“ und „ja“ hindurch.
	const jetzt = new Date();
	const alle = (await db.select().from(pushAnmeldung)).map((g) => ({ g, will: geraet_will(g, anlass, jetzt) }));
	const m = fertig(mitteilung);
	const ergebnisse = await Promise.all(alle.filter((x) => x.will === 'ja').map((x) => an_geraet(x.g, m, eilig(anlass))));
	return { gewollt: ergebnisse.length, zugestellt: ergebnisse.filter((e) => e === 'ja').length, in_ruhe: alle.filter((x) => x.will === 'ruhe').map((x) => x.g.id) };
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
	const m = fertig(mitteilung);
	const ergebnisse = await Promise.all(geraete.map((g) => an_geraet(g, m, true)));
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
	for (const g of offen) {
		if (in_ruhe(g.ruheVon, g.ruheBis, jetzt)) continue;
		const n = g.ruheVerpasst;
		// Erst zurücksetzen: Eine Zusammenfassung lieber verlieren als doppelt schicken.
		const [frei] = await db
			.update(pushAnmeldung)
			.set({ ruheVerpasst: 0 })
			.where(and(eq(pushAnmeldung.id, g.id), eq(pushAnmeldung.ruheVerpasst, n)))
			.returning({ id: pushAnmeldung.id });
		if (!frei) continue;
		const zusammenfassung: Mitteilung = {
			titel: 'Während der Nachtruhe',
			text: n === 1 ? 'Eine Mitteilung kam leise an. Nichts davon war kritisch.' : `${n} Mitteilungen kamen leise an. Nichts davon war kritisch.`,
			pfad: '/verlauf?ansicht=mitteilungen',
			marke: 'nachtruhe',
			schwere: 'info'
		};
		// Konnte der Push-Dienst gerade nicht, ist sie noch offen und kommt in der nächsten Minute wieder dran.
		if ((await an_geraet(g, fertig(zusammenfassung), false)) === 'spaeter') {
			await db
				.update(pushAnmeldung)
				.set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + ${n}` })
				.where(eq(pushAnmeldung.id, g.id));
		}
	}
}
