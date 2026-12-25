/**
 * Alarme in der Datenbank: eintragen, mit Alertmanager abgleichen (jede
 * Minute) und für die Seiten lesen.
 *
 * Ein Alarm ist eine Zeile von seinem Beginn bis zur Entwarnung. Feuert
 * derselbe Alarm (gleicher Fingerabdruck) später wieder, beginnt eine
 * neue Zeile.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, lt, lte, ne, or, sql } from 'drizzle-orm';
import { TZ } from '$app/env/public';
import { IGNORIEREN } from '$app/env/private';
import { normale_schwere } from '#lib/schwere';
import { aktive_alarme, am_gestartet, am_verbunden } from './alertmanager';
import { db } from './db';
import { alarm, meldung, stummschaltung, type Alarm } from './db/schema';
import { melden } from './live';
import { laufende_oder_gemerkte, stumm_durch, type Stummschaltung } from './stummschaltungen';
import { speicherbar, texte, type AmAlarm } from './text';
import { bei_wechsel } from './verbindungen';

/** Absender von allem, was über Alertmanager kommt. */
export const ALERTMANAGER = 'alertmanager';

/** Zeitpunkt als ISO-Text für rohes SQL: postgres.js nimmt dort kein Date. */
const iso = (d: Date) => d.toISOString();

/** Hilfsalarme, die nie jemanden stören sollen (Variable IGNORIEREN). */
export const ignoriert = (name: string | undefined) => name !== undefined && (IGNORIEREN ?? []).includes(name);

/** Uhren gehen nicht überall gleich. Was weiter in der Zukunft liegt, ist kein Beginn. */
const VORAUS_MS = 3600_000;

/** Ein Zeitpunkt aus einer Meldung. `null`, wenn er fehlt oder keiner sein kann: das Nulljahr, 2099, „gestern“. */
function zeitpunkt(s: string, jetzt: Date): Date | null {
	const d = new Date(s);
	return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getTime() > jetzt.getTime() + VORAUS_MS ? null : d;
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

/** Länger ist keiner, der von Alertmanager oder Grafana kommt; und länger passt er in keinen Index. */
const ABDRUCK_LAENGE = 200;
function fingerabdruck_von(a: Pick<AmAlarm, 'fingerprint'>, absender: string, labels: Record<string, string>): string {
	const eigener = speicherbar(a.fingerprint ?? '');
	if (!eigener) return fingerabdruck_bilden(absender, labels);
	const kurz = eigener.length > ABDRUCK_LAENGE ? createHash('sha256').update(eigener).digest('hex') : eigener;
	return absender === ALERTMANAGER ? kurz : `${absender}:${kurz}`;
}

/** Ein Alarm kommt nicht eben herein, sondern steht auf der Liste, nach der Vink um `gefragt` gefragt hat. */
type AusListe = { gefragt: Date; unterdrueckt: boolean };
/**
 * Was sich seit der Frage selbst gemeldet hat, weiß es besser als die Liste und
 * bleibt, wie es ist. Nur die Minute danach zählt: Ging die Uhr einmal vor,
 * rührte der Abgleich ihn sonst lange nicht mehr an.
 */
const seither_still = (gefragt: Date) => or(lte(alarm.zuletztGesehenAm, gefragt), gt(alarm.zuletztGesehenAm, new Date(gefragt.getTime() + 60_000)));

/**
 * Trägt einen Alarm ein oder frischt ihn auf. Gibt seine Kennung zurück.
 *
 * Derselbe Alarm feuert nur einmal zugleich, und welcher gemeint ist, sagt
 * der Beginn nicht immer: Eine Quelle, die neu startet, zählt von vorn; von
 * zwei Prometheus hat es eines früher bemerkt; manche nennen gar keinen.
 * Deshalb meint eine Meldung den, der gerade feuert, außer sie nennt einen
 * späteren Beginn (dann ist es ein neues Mal), oder sie entwarnt für die Zeit
 * davor.
 */
export async function eintragen(a: AmAlarm, absender = ALERTMANAGER, liste?: AusListe): Promise<number> {
	const jetzt = new Date();
	const labels = texte(a.labels);
	const fingerabdruck = fingerabdruck_von(a, absender, labels);
	const beginn = zeitpunkt(a.startsAt, jetzt);
	const genannt = zeitpunkt(a.endsAt, jetzt);
	const ende = a.status !== 'resolved' ? null : genannt && genannt < jetzt ? genannt : jetzt;
	const werte = {
		zustand: ende ? 'behoben' : 'feuert',
		ende,
		schwere: normale_schwere(labels.severity),
		labels,
		annotationen: texte(a.annotations),
		quelle: a.generatorURL ? speicherbar(a.generatorURL) : null,
		zuletztGesehenAm: liste?.gefragt ?? jetzt,
		// Eine Entwarnung hebt auch „stumm“ auf.
		...(ende ? { unterdrueckt: false } : {}),
		// Ums Melden kümmert sich dann Alertmanager, nicht der Takt (eingang.ts).
		...(liste ? { unterdrueckt: liste.unterdrueckt, gemeldetAm: sql`coalesce(${alarm.gemeldetAm}, now())` } : {})
	};
	const darf = liste && seither_still(liste.gefragt);
	const derselbe = and(eq(alarm.fingerabdruck, fingerabdruck), eq(alarm.zustand, 'feuert'));

	const [laeuft] = await db.select({ id: alarm.id, beginn: alarm.beginn }).from(alarm).where(derselbe).orderBy(desc(alarm.beginn)).limit(1);
	if (laeuft && (!beginn || (ende ? laeuft.beginn <= ende : beginn <= laeuft.beginn))) {
		await db.update(alarm).set(werte).where(and(eq(alarm.id, laeuft.id), liste && derselbe, darf));
		return laeuft.id;
	}

	const ab = beginn ?? ende ?? jetzt;
	const [zeile] = await db
		.insert(alarm)
		.values({ fingerabdruck, name: labels.alertname ?? 'Alarm', beginn: ab, absender, ...werte, gemeldetAm: liste ? jetzt : null })
		.onConflictDoUpdate({ target: [alarm.fingerabdruck, alarm.beginn], set: werte, setWhere: darf })
		.returning({ id: alarm.id });
	// Ein neues Mal: Das vorige ist damit vorbei.
	if (!ende) await db.update(alarm).set({ zustand: 'behoben', ende: ab, unterdrueckt: false }).where(and(derselbe, lt(alarm.beginn, ab)));
	if (zeile) return zeile.id;
	const [da] = await db.select({ id: alarm.id }).from(alarm).where(and(eq(alarm.fingerabdruck, fingerabdruck), eq(alarm.beginn, ab)));
	return da.id;
}

/** Vermerkt, dass diese Alarme gemeldet wurden (oder bewusst als gemeldet gelten, dann mit `zaehlt: 0`). */
export async function als_gemeldet(ids: number[], zaehlt = 1) {
	if (ids.length === 0) return;
	await db
		.update(alarm)
		.set({ gemeldetAm: new Date(), meldungen: sql`${alarm.meldungen} + ${zaehlt}` })
		.where(inArray(alarm.id, ids));
}

/** So lange nach seinem Start weiß Alertmanager womöglich noch nicht alles: Er merkt sich keine Alarme, die Quellen schicken sie ihm nach und nach wieder. */
const ANLAUF_MS = 10 * 60_000;

let letzter_abgleich: { am: Date; ok: boolean; /** Von wann stammt, was Vink weiß? `null`: Es hat noch nie geklappt. */ stand: Date | null; fehler?: string } | null = null;
/** Letzter Abgleich mit Alertmanager; `null`, wenn keiner verbunden ist oder noch keiner lief. */
export const abgleich_stand = () => letzter_abgleich;
/** Weiß Vink, was gerade feuert? Mit Alertmanager erst, wenn der geantwortet hat. Gleich nach einem Neustart steht in der Datenbank nur, was vorher war. */
export const zahl_gilt = async () => !(await am_verbunden()) || letzter_abgleich?.ok === true;

/** Abgleiche laufen auch nebeneinander, jede Aktion stößt einen an. `begonnen` zählt sie, `ausgewertet` ist der jüngste, der etwas ergab. */
let begonnen = 0;
let ausgewertet = 0;
let auswertung: Promise<unknown> = Promise.resolve();
// Ein anderer Alertmanager: Was über den vorigen noch unterwegs ist, gilt nicht mehr.
bei_wechsel((d) => {
	if (d && d !== 'alertmanager') return;
	letzter_abgleich = null;
	ausgewertet = ++begonnen;
});

/**
 * Gleicht mit Alertmanager ab: Was dort aktiv ist, feuert hier; was von
 * dort kam und dort nicht mehr steht, ist behoben. Damit stimmt „Aktiv“
 * auch dann, wenn ein Webhook verloren ging, und beim ersten Start sind
 * die laufenden Alarme sofort da. Alarme anderer Absender fasst das nicht
 * an, die kennt Alertmanager nicht.
 *
 * Bis die Liste ankommt, vergehen bis zu acht Sekunden. Sie gilt für den
 * Moment, in dem Vink fragte: Was sich danach über den Webhook gemeldet hat,
 * bleibt, wie es ist. Und kurz nach einem Neustart von Alertmanager heißt
 * „fehlt“ noch nichts.
 *
 * Überholt ihn ein späterer Abgleich, zählt dieser hier nicht mehr, auch wenn
 * der spätere nur ergab, dass niemand antwortet: Eine leere Liste von davor
 * hieße sonst „Alles ruhig“.
 */
export async function abgleichen(): Promise<{ aktiv: number; behoben: number }> {
	if (!(await am_verbunden())) {
		letzter_abgleich = null;
		return { aktiv: 0, behoben: 0 };
	}
	const ich = ++begonnen;
	const gefragt = new Date();
	const liste = await aktive_alarme().catch((f: unknown) => (f instanceof Error ? f : new Error(String(f))));
	// Eintragen immer nur einer, sonst schöbe sich ein älterer dazwischen.
	const dran = auswertung.then(() => (ich < ausgewertet ? { aktiv: -1, behoben: 0 } : ((ausgewertet = ich), auswerten(gefragt, liste))));
	auswertung = dran.catch(() => undefined);
	return dran;
}

async function auswerten(gefragt: Date, antwort: Awaited<ReturnType<typeof aktive_alarme>> | Error): Promise<{ aktiv: number; behoben: number }> {
	/** Antwortet er zum ersten Mal, schweigt er jetzt oder spricht er wieder, sollen offene Seiten das erfahren: „Alles ruhig“ gilt nur, solange er antwortet. */
	const fertig = (stand: NonNullable<typeof letzter_abgleich>, geaendert = false) => {
		const anders = letzter_abgleich?.ok !== stand.ok;
		letzter_abgleich = stand;
		if (geaendert || anders) melden();
	};
	try {
		if (antwort instanceof Error) throw antwort;
		const liste = antwort.filter((a) => !ignoriert(a.labels.alertname));
		const von_dort = and(eq(alarm.zustand, 'feuert'), eq(alarm.absender, ALERTMANAGER));
		const vorher = new Map(
			(await db.select({ id: alarm.id, unterdrueckt: alarm.unterdrueckt }).from(alarm).where(von_dort)).map((z) => [z.id, z.unterdrueckt])
		);
		const gesehen = new Set<number>();
		let geaendert = false;
		for (const a of liste) {
			const unterdrueckt = a.status.state === 'suppressed';
			const id = await eintragen({ ...a, status: 'firing' }, ALERTMANAGER, { gefragt, unterdrueckt });
			gesehen.add(id);
			if (vorher.get(id) !== unterdrueckt) geaendert = true;
		}

		// Was hier noch feuert, dort aber fehlt, ist vorbei.
		const fehlt = [...vorher.keys()].filter((id) => !gesehen.has(id));
		// Sagt er nicht, seit wann er läuft, vielleicht erst seit eben.
		const seit = fehlt.length > 0 ? await am_gestartet() : null;
		const anlauf = !seit || Math.abs(gefragt.getTime() - seit.getTime()) < ANLAUF_MS;
		const vorbei = fehlt.length && !anlauf
			? await db
					.update(alarm)
					.set({ zustand: 'behoben', ende: new Date(), unterdrueckt: false })
					.where(and(inArray(alarm.id, fehlt), von_dort, seither_still(gefragt)))
					.returning({ id: alarm.id })
			: [];

		fertig({ am: new Date(), ok: true, stand: gefragt }, geaendert || vorbei.length > 0);
		return { aktiv: liste.length, behoben: vorbei.length };
	} catch (fehler) {
		const text = fehler instanceof Error ? fehler.message : String(fehler);
		fertig({ am: new Date(), ok: false, stand: letzter_abgleich?.stand ?? null, fehler: text });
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

/**
 * Zieht „stumm“ bei den selbst betreuten Alarmen nach. Weiß Vink gerade von
 * keiner Schaltung (`null`), bleibt alles, wie es ist.
 */
export async function stumm_nachziehen(schaltungen?: Stummschaltung[] | null) {
	const zeilen = await db
		.select({ id: alarm.id, labels: alarm.labels, unterdrueckt: alarm.unterdrueckt })
		.from(alarm)
		.where(and(eq(alarm.zustand, 'feuert'), await selbst_betreut()));
	if (zeilen.length === 0) return;
	const laufend = schaltungen === undefined ? await laufende_oder_gemerkte() : schaltungen;
	if (!laufend) return;
	const wechsel = zeilen.filter((z) => stumm_durch(z.labels, laufend) !== z.unterdrueckt);
	for (const z of wechsel) await db.update(alarm).set({ unterdrueckt: !z.unterdrueckt }).where(eq(alarm.id, z.id));
	if (wechsel.length) melden();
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

/** Größer wird keine Kennung in der Datenbank; danach gefragt, meldet sie einen Fehler statt „gibt es nicht“. */
export const ist_kennung = (id: number) => Number.isInteger(id) && id > 0 && id < 2 ** 31;

export async function einzeln(id: number): Promise<Alarm | null> {
	if (!ist_kennung(id)) return null;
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
