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
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { in_ruhe } from '#lib/zeit';
import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import { VAPID_PRIVATE_KEY, VAPID_SUBJECT } from '$app/env/private';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { db } from './db';
import { pushAnmeldung, type PushAnmeldung } from './db/schema';

/** Ohne alle drei Werte gibt es keine Mitteilungen. */
export function push_bereit(): boolean {
	return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT);
}

let eingerichtet = false;
function einrichten(): boolean {
	if (!push_bereit()) return false;
	if (!eingerichtet) {
		setVapidDetails(VAPID_SUBJECT!, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
		eingerichtet = true;
	}
	return true;
}

export type Mitteilung = {
	titel: string;
	text?: string;
	/** Wohin ein Tipp auf die Mitteilung führt. */
	pfad?: string;
	/** Gleiche Marke ersetzt die vorige Mitteilung (Service Worker, `tag`). */
	marke?: string;
	/** Zahl am App-Symbol: so viele Alarme feuern gerade. */
	aktiv?: number;
	/** Schwere, für das Symbol in der Mitteilung. */
	schwere?: string;
};

export type Anlass = {
	/** Kritischer Alarm: sofort zustellen, auch im Stromsparmodus. */
	kritisch: boolean;
	/** Entwarnung statt Alarm. */
	entwarnung: boolean;
};

/**
 * Ob ein Gerät diesen Anlass gemeldet haben will: `ja`, `nein`, oder
 * `ruhe` – eigentlich ja, aber gerade ist Nachtruhe und es ist nicht
 * kritisch. Das zählt für die Zusammenfassung am Morgen.
 */
export function geraet_will(
	g: Pick<PushAnmeldung, 'umfang' | 'entwarnungen' | 'ruheVon' | 'ruheBis'>,
	anlass: Anlass,
	jetzt = new Date()
): 'ja' | 'nein' | 'ruhe' {
	if (anlass.entwarnung && !g.entwarnungen) return 'nein';
	if (g.umfang === 'kritisch' && !anlass.kritisch) return 'nein';
	if (!anlass.kritisch && in_ruhe(g.ruheVon, g.ruheBis, jetzt)) return 'ruhe';
	return 'ja';
}

/** Wie viele Geräte überhaupt angemeldet sind – entscheidet über den Ersatzweg. */
export async function geraete_zahl(): Promise<number> {
	if (!push_bereit()) return 0;
	const zeilen = await db.select({ id: pushAnmeldung.id }).from(pushAnmeldung);
	return zeilen.length;
}

async function an_geraet(g: PushAnmeldung, nutzlast: string, eilig: boolean): Promise<boolean> {
	try {
		await sendNotification(
			{ endpoint: g.endpunkt, keys: { p256dh: g.p256dh, auth: g.auth } },
			nutzlast,
			// Ein Alarm von gestern Nacht hilft morgen früh nicht mehr als
			// Mitteilung, die App zeigt ihn ohnehin. Kritische Alarme
			// verfallen nach einer Stunde, alle anderen nach zwölf.
			{ timeout: 8000, TTL: eilig ? 3600 : 12 * 3600, urgency: eilig ? 'high' : 'normal' }
		);
		await db
			.update(pushAnmeldung)
			.set({ zuletztBenutztAm: new Date(), letzterFehler: null })
			.where(eq(pushAnmeldung.id, g.id));
		return true;
	} catch (fehler) {
		const code = fehler instanceof WebPushError ? fehler.statusCode : 0;
		if (code === 404 || code === 410) {
			// Die Anmeldung ist tot: vom Home-Bildschirm geworfen oder vom
			// Browser aufgeräumt. Sonst sammeln sich Leichen.
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.id, g.id));
			console.warn(`[push] Anmeldung ${g.geraetename ?? g.id} ist abgelaufen, entfernt.`);
		} else {
			const text = fehler instanceof Error ? fehler.message : String(fehler);
			console.error(`[push] an ${g.geraetename ?? g.id} fehlgeschlagen:`, text);
			await db
				.update(pushAnmeldung)
				.set({ letzterFehler: `${new Date().toISOString()} ${text}`.slice(0, 300) })
				.where(eq(pushAnmeldung.id, g.id))
				.catch(() => undefined);
		}
		return false;
	}
}

/**
 * Schickt eine Mitteilung an alle Geräte, die diesen Anlass wollen.
 * `gewollt` sind die Geräte, die es haben wollten, `zugestellt` die, bei
 * denen der Push-Dienst angenommen hat. Ist `gewollt` > 0 und
 * `zugestellt` 0, ist der Push-Weg kaputt – dann greift der Ersatzweg.
 */
export async function an_alle(
	mitteilung: Mitteilung,
	anlass: Anlass
): Promise<{ gewollt: number; zugestellt: number }> {
	if (!einrichten()) return { gewollt: 0, zugestellt: 0 };
	const alle = await db.select().from(pushAnmeldung);
	const geraete = alle.filter((g) => geraet_will(g, anlass) === 'ja');
	const in_ruhe_ids = alle.filter((g) => geraet_will(g, anlass) === 'ruhe').map((g) => g.id);
	if (in_ruhe_ids.length > 0) {
		await db
			.update(pushAnmeldung)
			.set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + 1` })
			.where(inArray(pushAnmeldung.id, in_ruhe_ids));
	}
	if (geraete.length === 0) return { gewollt: 0, zugestellt: 0 };
	const nutzlast = JSON.stringify(mitteilung);
	const ergebnisse = await Promise.all(geraete.map((g) => an_geraet(g, nutzlast, anlass.kritisch)));
	return { gewollt: geraete.length, zugestellt: ergebnisse.filter(Boolean).length };
}

/** Probe an die Geräte eines Benutzers (Einstellungen). */
export async function an_benutzer(benutzer_id: string, mitteilung: Mitteilung): Promise<number> {
	if (!einrichten()) return 0;
	const geraete = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, benutzer_id));
	const nutzlast = JSON.stringify(mitteilung);
	const ergebnisse = await Promise.all(geraete.map((g) => an_geraet(g, nutzlast, true)));
	return ergebnisse.filter(Boolean).length;
}

/**
 * Ende der Nachtruhe: Wer in der Nacht etwas verpasst hat, bekommt eine
 * stille Zusammenfassung mit Weg in den Verlauf. Läuft jede Minute
 * (takt.ts); am Tag tut es nichts, weil niemand etwas verpasst.
 */
export async function nachtruhe_pruefen(jetzt = new Date()) {
	if (!einrichten()) return;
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
		const nutzlast: Mitteilung = {
			titel: 'Während der Nachtruhe',
			text: n === 1 ? 'Eine Mitteilung kam leise an. Nichts davon war kritisch.' : `${n} Mitteilungen kamen leise an. Nichts davon war kritisch.`,
			pfad: '/verlauf?ansicht=mitteilungen',
			marke: 'nachtruhe',
			schwere: 'info'
		};
		await an_geraet(g, JSON.stringify(nutzlast), false);
	}
}
