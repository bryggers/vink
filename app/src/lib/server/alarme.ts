/**
 * Alarme in der Datenbank: eintragen, mit Alertmanager abgleichen (jede
 * Minute) und für die Seiten lesen.
 *
 * Ein Alarm ist eine Zeile von seinem Beginn bis zur Entwarnung. Feuert
 * derselbe Alarm (gleicher Fingerabdruck) später wieder, beginnt eine
 * neue Zeile.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { TZ } from '$app/env/public';
import { IGNORIEREN } from '$app/env/private';
import { ueberschrift } from '#lib/alarm';
import type { Kritischer } from '#lib/lage_ansage.svelte';
import { normale_schwere } from '#lib/schwere';
import { aktive_alarme, am_gestartet, am_verbunden, type AmAktiv } from './alertmanager';
import { db } from './db';
import { alarm, auftrag, benutzer, meldung, stummschaltung, type Alarm } from './db/schema';
import { melden } from './live';
import { regeln_schweigen, regeln_zuletzt } from './regeln';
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
export function fingerabdruck_von(a: Pick<AmAlarm, 'fingerprint'>, absender: string, labels: Record<string, string>): string {
	const eigener = speicherbar(a.fingerprint ?? '');
	if (!eigener) return fingerabdruck_bilden(absender, labels);
	const kurz = eigener.length > ABDRUCK_LAENGE ? createHash('sha256').update(eigener).digest('hex') : eigener;
	return absender === ALERTMANAGER ? kurz : `${absender}:${kurz}`;
}

/** Steht dieser Alarm auf der Liste von Alertmanager, und meint sie dasselbe Mal? Ein späterer Beginn ist ein neues (`eintragen`). */
export function dieses_mal(a: Pick<Alarm, 'fingerabdruck' | 'beginn'>, liste: AmAktiv[]): boolean {
	const dort = liste.find((x) => fingerabdruck_von(x, ALERTMANAGER, texte(x.labels)) === a.fingerabdruck);
	const beginn = dort && zeitpunkt(dort.startsAt, new Date());
	return dort !== undefined && (!beginn || beginn <= a.beginn);
}

/** Ein Alarm kommt nicht eben herein, sondern steht auf der Liste, nach der Vink um `gefragt` gefragt hat. */
type AusListe = { gefragt: Date; unterdrueckt: boolean };
/**
 * Was sich seit der Frage selbst gemeldet hat, weiß es besser als die Liste und
 * bleibt, wie es ist. Nur die Minute danach zählt: Ging die Uhr einmal vor,
 * rührte der Abgleich ihn sonst lange nicht mehr an.
 */
const seither_still = (gefragt: Date) => or(lte(alarm.zuletztGesehenAm, gefragt), gt(alarm.zuletztGesehenAm, new Date(gefragt.getTime() + 60_000)));

/** Aus der Liste von Alertmanager weiß Vink nur, dass es einen Alarm gibt. Hinausgegangen ist er erst über einen Webhook. */
const HINAUSGEGANGEN_AM = sql<Date | null>`case when ${alarm.meldungen} > 0 then ${alarm.gemeldetAm} end`;

/**
 * Ein Alarm endet, ohne dass sein Absender es Vink eigens sagt. War er laut und ging
 * noch nie hinaus, muss Vink ihn noch melden und danach, dass er vorbei ist
 * (eingang.ts). War er stumm, bleibt auch das still: Dann ist `gemeldet_am` leer und
 * nichts offen. Hat ihn Vink an Stelle von Alertmanager gemeldet (`ende_selbst_sagen`),
 * sagt es auch sein Ende.
 */
const ENDET = {
	zustand: 'behoben',
	unterdrueckt: false,
	stillGeendet: sql<boolean>`${alarm.unterdrueckt}`,
	entwarnungOffen: sql<boolean>`(${alarm.gemeldetAm} is null or ${alarm.entwarnungOffen}) and not ${alarm.unterdrueckt}`,
	gemeldetAm: sql<Date | null>`case when ${alarm.unterdrueckt} then ${HINAUSGEGANGEN_AM} else ${alarm.gemeldetAm} end`
};

/**
 * Alertmanager hält zwei Male kurz hintereinander für eins: Steht vom vorigen noch
 * die Mitteilung da, weil dazwischen niemand „Behoben“ sagte, meldet er das neue
 * nicht eigens, nur dessen Ende.
 */
async function steht_noch(fingerabdruck: string, bis: Date): Promise<boolean> {
	const [zuletzt] = await db
		.select({ gemeldet: alarm.gemeldetAm, ende: alarm.ende })
		.from(alarm)
		.where(and(eq(alarm.fingerabdruck, fingerabdruck), lte(alarm.beginn, bis), gt(alarm.meldungen, 0)))
		.orderBy(desc(alarm.beginn))
		.limit(1);
	return Boolean(zuletzt?.gemeldet && (!zuletzt.ende || zuletzt.gemeldet < zuletzt.ende));
}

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
export async function eintragen(a: AmAlarm, absender = ALERTMANAGER, { liste, entwarnen = false }: { liste?: AusListe; /** Endet er damit, muss Vink es selbst sagen. */ entwarnen?: boolean } = {}): Promise<number> {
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
		...(ende ? { unterdrueckt: false } : liste ? { unterdrueckt: liste.unterdrueckt } : {})
	};
	const darf = liste && seither_still(liste.gefragt);
	const derselbe = and(eq(alarm.fingerabdruck, fingerabdruck), eq(alarm.zustand, 'feuert'));

	const [laeuft] = await db.select({ id: alarm.id, beginn: alarm.beginn }).from(alarm).where(derselbe).orderBy(desc(alarm.beginn)).limit(1);
	const mit_davor_gemeldet = ende !== null && !entwarnen && (await steht_noch(fingerabdruck, ende));
	const gemeldet_am = liste || mit_davor_gemeldet ? sql`${alarm.gemeldetAm}` : HINAUSGEGANGEN_AM;
	/** Endet er damit: Was muss Vink noch sagen? */
	const noch_offen = entwarnen ? sql`true` : sql`(${gemeldet_am} is null or ${alarm.entwarnungOffen}) and not ${alarm.unterdrueckt}`;
	// Geht die Uhr des Absenders vor, liegt der Beginn vielleicht noch vor uns. Angefangen hat er trotzdem schon, und die Entwarnung meint ihn.
	const vorgegangen = ende !== null && laeuft && laeuft.beginn > jetzt;
	if (laeuft && (ende ? laeuft.beginn <= ende || vorgegangen : !beginn || beginn <= laeuft.beginn)) {
		await db
			.update(alarm)
			.set({ ...werte, ...(vorgegangen ? { beginn: ende } : {}), gemeldetAm: gemeldet_am, ...(ende ? { entwarnungOffen: noch_offen } : {}) })
			.where(and(eq(alarm.id, laeuft.id), liste && derselbe, darf));
		return laeuft.id;
	}

	// Kommt eine Entwarnung zu spät oder noch einmal und nennt keinen Beginn, meint sie das letzte Mal davor. Das ist schon vorbei. Ging die Uhr vor, liegt der
	// genannte Beginn noch vor uns, und in der Zeile steht dafür das Ende: Dann ist es eins, das eben erst endete.
	if (ende && (!beginn || beginn > jetzt)) {
		const [davor] = await db
			.select({ id: alarm.id })
			.from(alarm)
			.where(and(eq(alarm.fingerabdruck, fingerabdruck), beginn ? or(eq(alarm.beginn, beginn), and(lte(alarm.beginn, ende), gt(alarm.ende, new Date(jetzt.getTime() - VORAUS_MS)))) : lte(alarm.beginn, ende)))
			.orderBy(desc(alarm.beginn))
			.limit(1);
		if (davor) return davor.id;
	}

	const ab = beginn ?? ende ?? jetzt;
	// Ein neues Mal: Das vorige ist damit vorbei. Zuerst das, sonst feuerte es nach einer Störung dazwischen für immer.
	if (!ende) await db.update(alarm).set({ ...ENDET, ende: ab }).where(and(derselbe, lt(alarm.beginn, ab)));
	const [zeile] = await db
		.insert(alarm)
		// Erfährt Vink von ihm erst mit seinem Ende, hat ihn noch niemand gesehen. Außer er feuert schon wieder: Dann sagt es der.
		.values({ fingerabdruck, name: labels.alertname ?? 'Alarm', beginn: ab, absender, ...werte, gemeldetAm: liste || mit_davor_gemeldet ? jetzt : null, entwarnungOffen: ende !== null && !laeuft && !mit_davor_gemeldet })
		.onConflictDoUpdate({
			target: [alarm.fingerabdruck, alarm.beginn],
			// Geht die Zeile wieder auf, ist es ein neues Mal, und das ging noch nicht hinaus. Kennt Vink es nur aus der Liste, meldet es Alertmanager.
			set: ende
				? {
						...werte,
						gemeldetAm: gemeldet_am,
						// War er schon vorbei, sagt es Vink nicht noch einmal. Außer Alertmanager entwarnt, was Vink nur aus seiner Liste kennt.
						entwarnungOffen: sql`case when ${alarm.zustand} = 'feuert' ${entwarnen ? sql`` : sql`or (${alarm.gemeldetAm} is not null and ${gemeldet_am} is null)`} then ${noch_offen} else ${alarm.entwarnungOffen} end`
					}
				: {
						...werte,
						mal: sql`${alarm.mal} + case when ${alarm.zustand} = 'behoben' then 1 else 0 end`,
						gemeldetAm: liste ? gemeldet_am : sql`case when ${alarm.zustand} = 'behoben' then null else ${gemeldet_am} end`,
						entwarnungOffen: false,
						stillGeendet: false
					},
			setWhere: darf
		})
		.returning({ id: alarm.id });
	if (zeile) return zeile.id;
	const [da] = await db.select({ id: alarm.id }).from(alarm).where(and(eq(alarm.fingerabdruck, fingerabdruck), eq(alarm.beginn, ab)));
	return da.id;
}

/** Ein Alarm und sein wievieltes Mal: Geht dieselbe Zeile wieder auf, ist das ein anderer. */
export type Mal = Pick<Alarm, 'id' | 'mal'>;
const mal_text = (z: Mal) => `${z.id}.${z.mal}`;
const genau_diese = (male: Mal[]) => and(inArray(alarm.id, male.map((z) => z.id)), inArray(sql<string>`${alarm.id} || '.' || ${alarm.mal}`, male.map(mal_text)));

const jetzt_gemeldet = () => ({ gemeldetAm: new Date(), meldungen: sql`${alarm.meldungen} + 1` });
/** Vermerkt, dass diese Alarme hinausgegangen sind. */
export async function als_gemeldet(male: Mal[]) {
	if (male.length === 0) return;
	await db.update(alarm).set(jetzt_gemeldet()).where(genau_diese(male));
	await davor_gemeldet(male);
}

/** Ein früheres Mal desselben Alarms, von dem noch niemand wusste, ist damit auch gesagt. */
export async function davor_gemeldet(male: Mal[]) {
	if (male.length === 0) return;
	const spaeter = sql`exists (select 1 from alarm s where s.fingerabdruck = ${alarm.fingerabdruck} and s.beginn > ${alarm.beginn} and ${inArray(sql`s.id`, male.map((z) => z.id))})`;
	await db.update(alarm).set({ ...jetzt_gemeldet(), entwarnungOffen: false }).where(and(eq(alarm.entwarnungOffen, true), isNull(alarm.gemeldetAm), spaeter));
}

/**
 * Das Ende von diesen sagt Alertmanager nicht (noch einmal), also tut es Vink. Was feuert, hat Vink an
 * seiner Stelle gemeldet, weil er nicht antwortete, und er weiß nichts davon, bis er es selbst noch einmal
 * schickt. Was vorbei ist, dessen Ende kam, als derselbe schon wieder feuerte.
 */
export async function ende_selbst_sagen(male: Mal[], zustand: Alarm['zustand'] = 'feuert') {
	if (male.length > 0) await db.update(alarm).set({ entwarnungOffen: true }).where(and(genau_diese(male), eq(alarm.zustand, zustand)));
}

/** Dass diese vorbei sind, muss Vink nicht mehr sagen. */
export async function als_entwarnt(male: Mal[]) {
	if (male.length > 0) await db.update(alarm).set({ entwarnungOffen: false }).where(and(genau_diese(male), eq(alarm.entwarnungOffen, true)));
}

/** Rückt zurecht, was nicht zusammenpasst, etwa nach einem Ausflug auf eine ältere Fassung: Eine Entwarnung braucht einen, der vorbei ist (außer `ende_selbst_sagen`), und was vorbei ist, ein Ende. */
export async function zurechtruecken() {
	const nicht_vorgemerkt = (await am_verbunden()) ? or(ne(alarm.absender, ALERTMANAGER), isNull(alarm.gemeldetAm)) : undefined;
	await db.update(alarm).set({ entwarnungOffen: false }).where(and(eq(alarm.entwarnungOffen, true), ne(alarm.zustand, 'behoben'), nicht_vorgemerkt));
	await db.update(alarm).set({ ende: sql`greatest(${alarm.beginn}, ${alarm.zuletztGesehenAm})` }).where(and(eq(alarm.zustand, 'behoben'), isNull(alarm.ende)));
}

/** So lange nach seinem Start weiß Alertmanager womöglich noch nicht alles: Er merkt sich keine Alarme, die Quellen schicken sie ihm nach und nach wieder. */
const ANLAUF_MS = 10 * 60_000;
/** Seit wann er ohne Lücke antwortet. Sagt er nicht, seit wann er läuft, zählt das. */
let antwortet_seit: Date | null = null;
/** Was er schon als seinen Beginn nannte. Mehrere hinter einer Adresse antworten abwechselnd, jeder mit seinem. */
const starts = new Set<string>();
/** Ab wann Vink zuletzt mit einem Neustart rechnete. */
let neustart = 0;

/**
 * Fehlt auf seiner Liste vielleicht noch etwas? Nach der Liste fragen: Startet er
 * dazwischen neu, soll es auffallen. Nennt er einen neuen Beginn, zählt der
 * Augenblick, in dem Vink das merkt, denn seine Uhr geht womöglich nach. Was er
 * selbst sagt, kann den Anlauf nur verlängern. Nur beim ersten Mal weiß es Vink
 * nicht besser als er.
 */
async function im_anlauf(gefragt: Date): Promise<boolean> {
	const sagt = await am_gestartet();
	const dort = new Date(sagt);
	// Das Nulljahr und die ferne Zukunft sagen nichts.
	const brauchbar = dort.getFullYear() >= 2000 && dort.getTime() < gefragt.getTime() + ANLAUF_MS;
	if (sagt && !starts.has(sagt)) {
		neustart = (starts.size === 0 && brauchbar && dort < gefragt ? dort : gefragt).getTime();
		starts.add(sagt);
	}
	const ab = Math.max(neustart, (brauchbar ? dort : (antwortet_seit ?? gefragt)).getTime());
	return gefragt.getTime() - ab < ANLAUF_MS;
}

type Abgleich = {
	am: Date;
	/** Hat Alertmanager geantwortet? */
	ok: boolean;
	/** Er ist erst seit Kurzem da und kennt vielleicht noch nicht alles. */
	anlauf?: boolean;
	/** Von wann stammt, was Vink weiß? `null`: Es hat noch nie geklappt. */
	stand: Date | null;
	fehler?: string;
};
let letzter_abgleich: Abgleich | null = null;
/** Wann Vink zuletzt sicher wusste, was in Alertmanager feuert. */
let gesichert: Date | null = null;
/** Letzter Abgleich mit Alertmanager; `null`, wenn keiner verbunden ist oder noch keiner lief. */
export const abgleich_stand = () => letzter_abgleich;
/** Weiß Vink, was gerade feuert? Mit Alertmanager erst, wenn der geantwortet hat und lange genug läuft. Gleich nach einem Neustart steht in der Datenbank nur, was vorher war. Und nicht, solange die Quelle der Regeln schweigt. */
export const zahl_gilt = async () => !regeln_schweigen() && (!(await am_verbunden()) || (letzter_abgleich?.ok === true && !letzter_abgleich.anlauf));
/** Und von wann das ist. Ohne Alertmanager weiß es Vink immer selbst. */
export async function gesichert_um(): Promise<Date | null> {
	const abgeglichen = (await am_verbunden()) ? gesichert : new Date();
	if (!regeln_schweigen()) return abgeglichen;
	const geprueft = regeln_zuletzt();
	return abgeglichen && geprueft && (geprueft < abgeglichen ? geprueft : abgeglichen);
}

/** Abgleiche laufen auch nebeneinander, jede Aktion stößt einen an. `begonnen` zählt sie, `ausgewertet` ist der jüngste, der etwas ergab. */
let begonnen = 0;
let ausgewertet = 0;
let auswertung: Promise<unknown> = Promise.resolve();
// Ein anderer Alertmanager: Was über den vorigen noch unterwegs ist, gilt nicht mehr.
bei_wechsel((d) => {
	if (d && d !== 'alertmanager') return;
	letzter_abgleich = antwortet_seit = gesichert = null;
	starts.clear();
	neustart = 0;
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
	/** Antwortet er zum ersten Mal, schweigt er jetzt, spricht er wieder oder weiß er endlich alles, sollen offene Seiten das erfahren: „Alles ruhig“ hängt daran. */
	const fertig = (stand: Abgleich, geaendert = false) => {
		const anders = letzter_abgleich?.ok !== stand.ok || !letzter_abgleich.anlauf !== !stand.anlauf;
		letzter_abgleich = stand;
		if (geaendert || anders) melden();
	};
	try {
		if (antwort instanceof Error) throw antwort;
		antwortet_seit ??= gefragt;
		const anlauf = await im_anlauf(gefragt);
		const liste = antwort.filter((a) => a && !ignoriert(a.labels?.alertname));
		const von_dort = and(eq(alarm.zustand, 'feuert'), eq(alarm.absender, ALERTMANAGER));
		const vorher = new Map(
			(await db.select({ id: alarm.id, unterdrueckt: alarm.unterdrueckt, fingerabdruck: alarm.fingerabdruck }).from(alarm).where(von_dort)).map((z) => [z.id, z])
		);
		const gesehen = new Set<number>();
		/** Wer sich nicht eintragen lässt, hält die anderen nicht auf. Vorbei ist er damit nicht, und „Alles ruhig“ stimmt auch nicht. */
		const kaputt = new Set<string>();
		let gescheitert: Error | undefined;
		let geaendert = false;
		for (const a of liste) {
			try {
				const unterdrueckt = a.status?.state === 'suppressed';
				const id = await eintragen({ ...a, status: 'firing' }, ALERTMANAGER, { liste: { gefragt, unterdrueckt } });
				gesehen.add(id);
				if (vorher.get(id)?.unterdrueckt !== unterdrueckt) geaendert = true;
			} catch (f) {
				kaputt.add(fingerabdruck_von(a, ALERTMANAGER, texte(a.labels)));
				gescheitert ??= f as Error;
			}
		}

		// Was hier noch feuert, dort aber fehlt, ist vorbei.
		const fehlt = [...vorher.values()].filter((z) => !gesehen.has(z.id) && !kaputt.has(z.fingerabdruck)).map((z) => z.id);
		const vorbei = fehlt.length && !anlauf
			? await db
					.update(alarm)
					.set({ ...ENDET, ende: new Date() })
					.where(and(inArray(alarm.id, fehlt), von_dort, seither_still(gefragt)))
					.returning({ id: alarm.id })
			: [];
		if (gescheitert) {
			if (geaendert || vorbei.length > 0) melden();
			throw gescheitert;
		}

		if (!anlauf) gesichert = gefragt;
		fertig({ am: new Date(), ok: true, anlauf, stand: gefragt }, geaendert || vorbei.length > 0);
		return { aktiv: liste.length, behoben: vorbei.length };
	} catch (fehler) {
		const text = fehler instanceof Error ? fehler.message : String(fehler);
		if (antwort instanceof Error) antwortet_seit = null;
		fertig({ am: new Date(), ok: false, stand: letzter_abgleich?.stand ?? null, fehler: text });
		console.error(`[abgleich] ${antwort instanceof Error ? 'Alertmanager nicht erreichbar' : 'gescheitert'}:`, text);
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
	const wechsel = zeilen.filter((z) => stumm_durch(texte(z.labels), laufend) !== z.unterdrueckt);
	for (const z of wechsel) await db.update(alarm).set({ unterdrueckt: !z.unterdrueckt }).where(eq(alarm.id, z.id));
	if (wechsel.length) melden();
}

/** So lange darf Alertmanager für den ersten brauchen. `group_wait` steht meist auf Sekunden. */
const ERSTER_MS = 10 * 60_000;
/** Kennt Vink Alarme nur aus der Liste, und kam noch nie einer über den Webhook? Dann fehlt er in alertmanager.yml, und kein Handy klingelt. */
export async function nie_gemeldet(aktiv: Alarm[]): Promise<boolean> {
	const wartet = aktiv.some((a) => a.absender === ALERTMANAGER && !a.unterdrueckt && a.meldungen === 0 && Date.now() - a.beginn.getTime() > ERSTER_MS);
	if (!wartet || !(await am_verbunden())) return false;
	const [einer] = await db.select({ id: alarm.id }).from(alarm).where(and(eq(alarm.absender, ALERTMANAGER), gt(alarm.meldungen, 0))).limit(1);
	return !einer;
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

/** Mehr davon liest nachts niemand vor. */
const VORLESEN_ZEICHEN = 200;

/** Kritisches, auch stummes: Wird etwas davon laut, sagt eine offene Seite es an (lib/lage_ansage.svelte.ts). */
export async function kritische(): Promise<Kritischer[]> {
	const zeilen = await db
		.select({ id: alarm.id, mal: alarm.mal, stumm: alarm.unterdrueckt, name: alarm.name, labels: alarm.labels, annotationen: alarm.annotationen })
		.from(alarm)
		.where(and(eq(alarm.zustand, 'feuert'), eq(alarm.schwere, 'critical')))
		.orderBy(desc(alarm.beginn));
	return zeilen.map((a) => {
		const text = a.annotationen.description?.trim() || a.annotationen.message?.trim() || '';
		return { id: a.id, mal: a.mal, stumm: a.stumm, titel: ueberschrift(a), text: speicherbar(text.split('\n', 1)[0].slice(0, VORLESEN_ZEICHEN)) };
	});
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

/**
 * Von jedem Alarm mit einem dieser Namen das letzte Mal, auch wenn er vorbei ist,
 * aus den letzten 90 Tagen. Derselbe heißt: dieselben Labels, egal, wer ihn schickt.
 */
export function je_alarm_zuletzt(namen: string[]): Promise<Alarm[]> {
	const ab = new Date(Date.now() - 90 * 86400_000);
	return db
		.selectDistinctOn([alarm.labels])
		.from(alarm)
		.where(and(inArray(alarm.name, namen), or(isNull(alarm.ende), gt(alarm.ende, ab))))
		.orderBy(alarm.labels, desc(alarm.beginn));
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

/** Wie oft hat dieser Alarm (Name) in den letzten 30 Tagen gefeuert? Auch, was früher begann und noch lief. */
export async function haeufigkeit(name: string): Promise<number> {
	const ab = new Date(Date.now() - 30 * 24 * 3600 * 1000);
	const [z] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(alarm)
		.where(and(eq(alarm.name, name), or(gte(alarm.beginn, ab), ne(alarm.zustand, 'behoben'), gte(alarm.ende, ab))));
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
	await db.delete(auftrag).where(lt(auftrag.angelegtAm, new Date(Date.now() - 86400_000)));
}

/** Alarme beenden, ohne dass Vink es sagt. Nur wer noch nie hinausging, kommt noch dran, außer mit `still`. */
export async function beenden(wo: Parameters<typeof and>[0], { still = false } = {}) {
	const weg = await db
		.update(alarm)
		.set({ ...ENDET, ende: new Date(), ...(still ? { entwarnungOffen: false, stillGeendet: true } : {}) })
		.where(and(eq(alarm.zustand, 'feuert'), wo))
		.returning({ id: alarm.id });
	if (weg.length) melden();
	return weg.length;
}

/**
 * Für die Ruhe-Ansicht: seit wann nichts mehr feuert, wann der letzte
 * kritische Alarm war und seit wann Vink überhaupt aufzeichnet. Der erste
 * Alarm kann schon Wochen gefeuert haben, als Vink dazukam: Dann zählt das
 * erste Konto.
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
			aufzeichnung_seit: sql<string | null>`case when count(*) > 0 then greatest(min(${alarm.beginn}), (select min(${benutzer.angelegtAm}) from ${benutzer})) end`
		})
		.from(alarm);
	const d = (s: string | null | undefined) => (s ? new Date(s) : null);
	return {
		ruhig_seit: d(z?.ruhig_seit),
		letzter_kritisch: d(z?.letzter_kritisch),
		aufzeichnung_seit: d(z?.aufzeichnung_seit)
	};
}
