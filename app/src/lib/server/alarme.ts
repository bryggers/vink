/**
 * Alarme in der Datenbank: eintragen, mit Alertmanager abgleichen (jede
 * Minute) und für die Seiten lesen.
 *
 * Ein Alarm ist eine Zeile von seinem Beginn bis zur Entwarnung. Feuert
 * derselbe Alarm (gleicher Fingerabdruck) später wieder, beginnt eine
 * neue Zeile.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import { TZ } from '$app/env/public';
import { IGNORIEREN } from '$app/env/private';
import { normale_schwere } from '#lib/schwere';
import { aktive_alarme, am_verbunden } from './alertmanager';
import { db } from './db';
import { alarm, meldung, stummschaltung, type Alarm } from './db/schema';
import { melden } from './live';
import { laufende, stumm_durch } from './stummschaltungen';
import { texte, type AmAlarm } from './text';

/** Absender von allem, was über Alertmanager kommt. */
export const ALERTMANAGER = 'alertmanager';

/** Zeitpunkt als ISO-Text für rohes SQL: postgres.js nimmt dort kein Date. */
const iso = (d: Date) => d.toISOString();

/** Hilfsalarme, die nie jemanden stören sollen (Variable IGNORIEREN). */
export const ignoriert = (name: string | undefined) => name !== undefined && (IGNORIEREN ?? []).includes(name);

/** Beim Feuern steht `endsAt` in der Zukunft oder auf dem Nulljahr. */
function ende_lesen(a: { status: string; endsAt: string }): Date | null {
	if (a.status !== 'resolved') return null;
	const d = new Date(a.endsAt);
	return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 ? new Date() : d;
}

/** Beginn; fehlt er oder ist er Unsinn, gilt jetzt. */
function beginn_lesen(s: string): Date {
	const d = new Date(s);
	return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 ? new Date() : d;
}

/**
 * Fingerabdruck aus den Labels, für Absender, die keinen schicken. Der
 * Absender steckt mit drin: Zwei Programme dürfen denselben Alarm melden,
 * ohne sich in die Quere zu kommen.
 */
export function fingerabdruck_bilden(absender: string, labels: Record<string, string>): string {
	const h = createHash('sha256');
	for (const k of Object.keys(labels).sort()) h.update(`${k}\u0000${labels[k]}\u0000`);
	return `${absender}:${h.digest('hex').slice(0, 16)}`;
}

/** Trägt einen Alarm ein oder frischt ihn auf. Gibt seine Kennung zurück. */
export async function eintragen(a: AmAlarm, absender = ALERTMANAGER): Promise<number> {
	const beginn = beginn_lesen(a.startsAt);
	const zustand = a.status === 'resolved' ? 'behoben' : 'feuert';
	const ende = ende_lesen(a);
	const fingerabdruck = a.fingerprint
		? absender === ALERTMANAGER
			? a.fingerprint
			: `${absender}:${a.fingerprint}`
		: fingerabdruck_bilden(absender, a.labels);
	const werte = {
		zustand,
		ende,
		schwere: normale_schwere(a.labels.severity),
		labels: texte(a.labels),
		annotationen: texte(a.annotations),
		quelle: a.generatorURL ?? null,
		zuletztGesehenAm: new Date()
	};
	const [zeile] = await db
		.insert(alarm)
		.values({ fingerabdruck, name: a.labels.alertname ?? 'Alarm', beginn, absender, ...werte })
		.onConflictDoUpdate({
			target: [alarm.fingerabdruck, alarm.beginn],
			// Eine Entwarnung hebt auch „stumm“ auf.
			set: { ...werte, ...(zustand === 'behoben' ? { unterdrueckt: false } : {}) }
		})
		.returning({ id: alarm.id });
	// Derselbe Alarm kann nur einmal zugleich feuern. Kommt er mit neuem
	// Beginn (etwa nach einem Neustart der Quelle), ist die ältere Folge
	// vorbei – sonst stünde er bis zum nächsten Abgleich doppelt in „Aktiv“.
	if (zustand === 'feuert') {
		await db
			.update(alarm)
			.set({ zustand: 'behoben', ende: beginn, unterdrueckt: false })
			.where(and(eq(alarm.fingerabdruck, fingerabdruck), eq(alarm.zustand, 'feuert'), lt(alarm.beginn, beginn)));
	}
	return zeile.id;
}

/** Vermerkt, dass diese Alarme gemeldet wurden (oder bewusst als gemeldet gelten). */
export async function als_gemeldet(ids: number[]) {
	if (ids.length === 0) return;
	await db
		.update(alarm)
		.set({ gemeldetAm: new Date(), meldungen: sql`${alarm.meldungen} + 1` })
		.where(inArray(alarm.id, ids));
}

let letzter_abgleich: { am: Date; ok: boolean; fehler?: string } | null = null;
/** Letzter Abgleich mit Alertmanager; `null`, wenn keiner verbunden ist oder noch keiner lief. */
export const abgleich_stand = () => letzter_abgleich;

/**
 * Gleicht mit Alertmanager ab: Was dort aktiv ist, feuert hier; was von
 * dort kam und dort nicht mehr steht, ist behoben. Damit stimmt „Aktiv“
 * auch dann, wenn ein Webhook verloren ging, und beim ersten Start sind
 * die laufenden Alarme sofort da. Alarme anderer Absender fasst das nicht
 * an, die kennt Alertmanager nicht.
 */
export async function abgleichen(): Promise<{ aktiv: number; behoben: number }> {
	if (!(await am_verbunden())) {
		letzter_abgleich = null;
		return { aktiv: 0, behoben: 0 };
	}
	try {
		const liste = (await aktive_alarme()).filter((a) => !ignoriert(a.labels.alertname));
		const jetzt = new Date();
		const gesehen = new Set<string>();
		let geaendert = false;

		for (const a of liste) {
			const beginn = new Date(a.startsAt);
			gesehen.add(`${a.fingerprint}|${beginn.getTime()}`);
			const unterdrueckt = a.status.state === 'suppressed';
			const [vorher] = await db
				.select({ id: alarm.id, zustand: alarm.zustand, unterdrueckt: alarm.unterdrueckt })
				.from(alarm)
				.where(and(eq(alarm.fingerabdruck, a.fingerprint), eq(alarm.beginn, beginn)))
				.limit(1);
			const id = vorher?.id ?? (await eintragen({ ...a, status: 'firing' }));
			if (!vorher || vorher.zustand !== 'feuert' || vorher.unterdrueckt !== unterdrueckt) geaendert = true;
			await db
				.update(alarm)
				.set({
					zustand: 'feuert',
					ende: null,
					unterdrueckt,
					labels: a.labels,
					annotationen: a.annotations,
					zuletztGesehenAm: jetzt,
					// Ums Melden kümmert sich hier Alertmanager, nicht der Takt (eingang.ts).
					gemeldetAm: sql`coalesce(${alarm.gemeldetAm}, now())`
				})
				.where(eq(alarm.id, id));
		}

		// Was hier noch feuert, dort aber fehlt, ist vorbei.
		const offen = await db
			.select({ id: alarm.id, fingerabdruck: alarm.fingerabdruck, beginn: alarm.beginn })
			.from(alarm)
			.where(and(eq(alarm.zustand, 'feuert'), eq(alarm.absender, ALERTMANAGER)));
		const vorbei = offen.filter((o) => !gesehen.has(`${o.fingerabdruck}|${o.beginn.getTime()}`)).map((o) => o.id);
		if (vorbei.length) await db.update(alarm).set({ zustand: 'behoben', ende: jetzt, unterdrueckt: false }).where(inArray(alarm.id, vorbei));

		letzter_abgleich = { am: jetzt, ok: true };
		if (geaendert || vorbei.length > 0) melden();
		return { aktiv: liste.length, behoben: vorbei.length };
	} catch (fehler) {
		const text = fehler instanceof Error ? fehler.message : String(fehler);
		letzter_abgleich = { am: new Date(), ok: false, fehler: text };
		console.error('[abgleich] Alertmanager nicht erreichbar:', text);
		return { aktiv: -1, behoben: 0 };
	}
}

/**
 * Alarme, bei denen Vink selbst auf Stummschaltungen achten muss: alle,
 * die nicht über einen verbundenen Alertmanager laufen.
 */
export async function selbst_betreut() {
	return (await am_verbunden()) ? ne(alarm.absender, ALERTMANAGER) : undefined;
}

/** Zieht „stumm“ bei den selbst betreuten Alarmen nach. Gibt zurück, ob sich etwas änderte. */
export async function stumm_nachziehen(): Promise<boolean> {
	const zeilen = await db
		.select({ id: alarm.id, labels: alarm.labels, unterdrueckt: alarm.unterdrueckt })
		.from(alarm)
		.where(and(eq(alarm.zustand, 'feuert'), await selbst_betreut()));
	if (zeilen.length === 0) return false;
	const laufend = await laufende();
	const wechsel = zeilen.filter((z) => stumm_durch(z.labels, laufend) !== z.unterdrueckt);
	for (const z of wechsel) await db.update(alarm).set({ unterdrueckt: !z.unterdrueckt }).where(eq(alarm.id, z.id));
	if (wechsel.length) melden();
	return wechsel.length > 0;
}

const RANG = sql`case ${alarm.schwere} when 'critical' then 0 when 'warning' then 1 else 2 end`;

export function aktive(): Promise<Alarm[]> {
	return db
		.select()
		.from(alarm)
		.where(eq(alarm.zustand, 'feuert'))
		.orderBy(alarm.unterdrueckt, RANG, desc(alarm.beginn));
}

export async function zahl_aktiv(): Promise<{ alle: number; laut: number; kritisch: number }> {
	const [z] = await db
		.select({
			alle: sql<number>`count(*)::int`,
			laut: sql<number>`count(*) filter (where not ${alarm.unterdrueckt})::int`,
			kritisch: sql<number>`count(*) filter (where not ${alarm.unterdrueckt} and ${alarm.schwere} = 'critical')::int`
		})
		.from(alarm)
		.where(eq(alarm.zustand, 'feuert'));
	return z ?? { alle: 0, laut: 0, kritisch: 0 };
}

/** Verlauf: alle Alarme, die in den letzten `tage` Tagen begonnen haben. */
export function verlauf(tage = 30, vor?: Date): Promise<Alarm[]> {
	const ab = new Date(Date.now() - tage * 24 * 3600 * 1000);
	return db
		.select()
		.from(alarm)
		.where(vor ? and(gte(alarm.beginn, ab), lt(alarm.beginn, vor)) : gte(alarm.beginn, ab))
		.orderBy(desc(alarm.beginn))
		.limit(400);
}

export async function einzeln(id: number): Promise<Alarm | null> {
	const [a] = await db.select().from(alarm).where(eq(alarm.id, id)).limit(1);
	return a ?? null;
}

/** Frühere Male desselben Alarms (gleicher Fingerabdruck). */
export function frueher(fingerabdruck: string, ohne: number): Promise<Alarm[]> {
	return db
		.select()
		.from(alarm)
		.where(and(eq(alarm.fingerabdruck, fingerabdruck), sql`${alarm.id} <> ${ohne}`))
		.orderBy(desc(alarm.beginn))
		.limit(20);
}

/**
 * Was in den letzten `tage` Tagen am häufigsten gefeuert hat, je Name und
 * Gruppe. `gruppe` ist `null`, wo der Alarm keine trägt (Prometheus schreibt
 * sie nicht ans Label, andere Absender haben keine Regel).
 */
export async function am_lautesten(tage = 30, hoechstens = 20): Promise<{ name: string; gruppe: string | null; n: number }[]> {
	const ab = new Date(Date.now() - tage * 24 * 3600 * 1000);
	const gruppe = sql<string | null>`${alarm.labels}->>'alertgroup'`;
	return db
		.select({ name: alarm.name, gruppe, n: sql<number>`count(*)::int` })
		.from(alarm)
		.where(sql`${alarm.beginn} >= ${iso(ab)}::timestamptz`)
		.groupBy(alarm.name, gruppe)
		.having(sql`count(*) > 1`)
		.orderBy(sql`count(*) desc`, alarm.name)
		.limit(hoechstens);
}

/** Alarme einer Regel: gleicher Name, und die Gruppe, soweit der Alarm eine trägt. */
const von_regel = (name: string, gruppe: string) =>
	and(eq(alarm.name, name), sql`coalesce(${alarm.labels}->>'alertgroup', ${gruppe}) = ${gruppe}`);

/** Die letzten Male einer Regel, neueste zuerst. */
export function letzte_einer_regel(name: string, gruppe: string, hoechstens = 10): Promise<Alarm[]> {
	return db.select().from(alarm).where(von_regel(name, gruppe)).orderBy(desc(alarm.beginn)).limit(hoechstens);
}

/** Wie oft hat dieser Alarm (Name) in den letzten 30 Tagen gefeuert? */
export async function haeufigkeit(name: string): Promise<number> {
	const ab = new Date(Date.now() - 30 * 24 * 3600 * 1000);
	const [z] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(alarm)
		.where(and(eq(alarm.name, name), sql`${alarm.beginn} >= ${iso(ab)}::timestamptz`));
	return z?.n ?? 0;
}

/** Die Zone als SQL-Text. env.ts hat sie geprüft; hier kommt trotzdem nichts anderes durch. */
const ZONE = sql.raw(`'${(TZ || 'Europe/Berlin').replace(/[^A-Za-z0-9_+/-]/g, '')}'`);

/**
 * Wie oft eine Alarmart je Tag gefeuert hat, die letzten `tage` Tage nach
 * dem Kalender der eingestellten Zone. Liefert nur Tage mit Alarmen:
 * `{ 'JJJJ-MM-TT': Anzahl }`.
 */
export async function je_tag(tage = 30, name?: string): Promise<Record<string, number>> {
	const ab = new Date(Date.now() - tage * 24 * 3600 * 1000);
	const tag = sql<string>`to_char(${alarm.beginn} at time zone ${ZONE}, 'YYYY-MM-DD')`;
	const zeilen = await db
		.select({ tag, n: sql<number>`count(*)::int` })
		.from(alarm)
		.where(
			name
				? and(eq(alarm.name, name), sql`${alarm.beginn} >= ${iso(ab)}::timestamptz`)
				: sql`${alarm.beginn} >= ${iso(ab)}::timestamptz`
		)
		.groupBy(tag);
	return Object.fromEntries(zeilen.map((z) => [z.tag, z.n]));
}

/** Was in den letzten Stunden behoben wurde, neueste zuerst – für „Aktiv“. */
export async function kuerzlich_behoben(stunden = 3, hoechstens = 4): Promise<Alarm[]> {
	const ab = new Date(Date.now() - stunden * 3600_000);
	const zeilen = await db
		.select()
		.from(alarm)
		.where(
			and(
				eq(alarm.zustand, 'behoben'),
				sql`${alarm.ende} >= ${iso(ab)}::timestamptz`,
				// Feuert er schon wieder, steht er oben – nicht auch hier.
				sql`not exists (select 1 from alarm a2 where a2.fingerabdruck = ${alarm.fingerabdruck} and a2.zustand = 'feuert')`
			)
		)
		.orderBy(desc(alarm.ende))
		.limit(hoechstens * 5);
	// Je Alarm nur die letzte Folge: Ein Gerät, das dreimal kurz weg war,
	// steht einmal da.
	const gesehen = new Set<string>();
	return zeilen.filter((z) => !gesehen.has(z.fingerabdruck) && gesehen.add(z.fingerabdruck)).slice(0, hoechstens);
}

/** Aufräumen: Alarme und Mitteilungen von vor über einem Jahr, abgelaufene eigene Stummschaltungen. */
export async function aufraeumen() {
	const jahr = new Date(Date.now() - 365 * 86400_000);
	await db.delete(alarm).where(and(eq(alarm.zustand, 'behoben'), lt(alarm.ende, jahr)));
	await db.delete(meldung).where(lt(meldung.empfangenAm, jahr));
	await db.delete(stummschaltung).where(lt(stummschaltung.ende, new Date(Date.now() - 30 * 86400_000)));
}

/** Alarme mit diesen Kennungen beenden, ohne Mitteilung. */
export async function beenden(wo: Parameters<typeof and>[0]) {
	const weg = await db
		.update(alarm)
		.set({ zustand: 'behoben', ende: new Date(), unterdrueckt: false })
		.where(and(eq(alarm.zustand, 'feuert'), wo))
		.returning({ id: alarm.id });
	if (weg.length) melden();
	return weg.length;
}

/**
 * Für die Ruhe-Ansicht: seit wann nichts mehr feuert, wann der letzte
 * kritische Alarm war und seit wann Vink überhaupt aufzeichnet.
 */
export async function ruhe(): Promise<{
	ruhig_seit: Date | null;
	letzter_kritisch: Date | null;
	aufzeichnung_seit: Date | null;
}> {
	const [z] = await db
		.select({
			ruhig_seit: sql<string | null>`max(${alarm.ende})`,
			letzter_kritisch: sql<string | null>`max(${alarm.beginn}) filter (where ${alarm.schwere} = 'critical')`,
			aufzeichnung_seit: sql<string | null>`min(${alarm.beginn})`
		})
		.from(alarm);
	const d = (s: string | null | undefined) => (s ? new Date(s) : null);
	return {
		ruhig_seit: d(z?.ruhig_seit),
		letzter_kritisch: d(z?.letzter_kritisch),
		aufzeichnung_seit: d(z?.aufzeichnung_seit)
	};
}
