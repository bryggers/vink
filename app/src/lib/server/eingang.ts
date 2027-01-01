/**
 * Alarme annehmen und melden. Es gibt zwei Wege hinein:
 *
 * - **Webhook** (`POST /eingang`), wie Alertmanager und Grafana ihn
 *   schicken. Der Absender bündelt und entscheidet, wann er sich meldet;
 *   jeder Aufruf wird eine Mitteilung.
 * - **Voller Stand** (`PUT /api/v1/alarme`) für Apps und Skripte: Sie
 *   schicken, was gerade gilt, und Vink meldet nur, was neu oder vorbei ist.
 *
 * **Kein Alarm bleibt ungemeldet.** Was hinausgeht, liest Vink erst, wenn es an
 * der Reihe ist, und lässt weg, was dann überholt ist, nur eines nie: die erste
 * Meldung. War ein Alarm bis dahin schon vorbei, geht er trotzdem noch als Alarm
 * hinaus und danach „Behoben“. Sonst erführe von einem kurzen niemand, der keine
 * Entwarnungen will.
 *
 * Der Ersatzweg: Ist kein Gerät für Mitteilungen angemeldet, oder sind
 * alle gescheitert, die den Alarm wollten, geht der Eingang
 * an einen Webhook (Einstellungen › Quellen › Ersatzweg). So geht vor der
 * ersten Anmeldung kein Alarm verloren, und ein kaputter Push-Weg fällt
 * nicht ins Leere.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import { UEBERNAHME_AM } from '$app/env/private';
import { normale_schwere } from '#lib/schwere';
import { ist_uuid } from '#lib/uuid';
import { zeitraum } from '#lib/zeit';
import { abrufen, mit_geduld, Verstummt } from './abruf';
import { abgleich_stand, ALERTMANAGER, als_entwarnt, als_gemeldet, beenden, davor_gemeldet, ende_selbst_sagen, eintragen, fingerabdruck_bilden, fingerabdruck_von, ignoriert, selbst_betreut, stumm_nachziehen, zahl_aktiv, zahl_gilt, zurechtruecken } from './alarme';
import { aktive_alarme, am_schweigt, am_verbunden } from './alertmanager';
import { am_schluessel, am_schluessel_merken, am_schluessel_vergessen, schluessel_da, verstummen } from './api_schluessel';
import { db } from './db';
import { alarm, meldung, type Alarm } from './db/schema';
import { EingabeFehler } from './fehler';
import { melden } from './live';
import { zaehlen } from './metriken';
import { batterie_zusaetze } from './pleje';
import { alarm_steht, an_alle, eilig, empfaenger, ruhe_merken, sagt_alles, schlangen_aufloesen, schlangen_vorlassen, schlangen_wecken, steht_in, type Aussage, type Brief, type Rest } from './push';
import { regeln_schweigen, regeln_zuletzt } from './regeln';
import { reihe, reihen, schlange, type Posten } from './reihen';
import { laufende_oder_gemerkte, stumm_durch } from './stummschaltungen';
import { gemeinsam, marke, schwerste, speicherbar, text_bauen, texte, type AmAlarm, type AmEingang, type Text } from './text';
import { bei_wechsel, ersatz_details, ersatz_name, zugang } from './verbindungen';

/** Alles vom selben Absender mit demselben Namen. Auf dem Handy steht davon nur die letzte Mitteilung. */
type Art = Pick<Alarm, 'absender' | 'name'>;
const stichwort = (a: Art) => `${a.absender}\n${a.name}`;
const arten_von = (e: AmEingang, absender: string): Art[] => [...new Set(e.alerts.map((a) => a.labels.alertname ?? 'Alarm'))].map((name) => ({ absender, name }));

/**
 * Zwei Reihen. Was hereinkommt, steht zuerst in der Datenbank und auf den offenen
 * Seiten. Erst danach geht es hinaus, und darauf wartet nichts, was noch
 * hereinkommt: Hängt der Push-Dienst, erführe Vink sonst nichts vom nächsten Brand.
 *
 * Hinaus geht es je Art der Reihe nach: Der Takt und zwei gleichzeitige Meldungen
 * sähen sonst beide denselben noch nicht gemeldeten Alarm und schickten ihn doppelt.
 * Verschiedene Arten warten nicht aufeinander.
 */
const herein = reihe();
const hinaus = reihen();
/** Was danach noch läuft: Geräte, die es gerade zum ersten Mal versuchen, und der Verlauf dazu. */
const nebenbei = new Set<Promise<unknown>>();
function danach(p: Promise<unknown>) {
	const q: Promise<unknown> = p.catch((f) => console.error('[eingang] nicht nachgetragen:', (f as Error).message)).finally(() => nebenbei.delete(q));
	nebenbei.add(q);
}
/** Löst sich ein, wenn alles unterwegs ist, was bis jetzt hinaus soll. Auf ein Gerät, das gerade nicht antwortet, wartet es nicht. */
export async function alles_hinaus() {
	do {
		await hinaus.leer();
		await Promise.all(nebenbei);
	} while (nebenbei.size > 0);
}

const zum_ersatz = schlange<Posten & { arten: string[] }>();

/** Arten, zu denen etwas Kritisches ansteht und noch nicht dran war. */
const draengende = new Set<string[]>();
const draengt = (arten: string[]) => [...draengende].some((x) => x.some((a) => arten.includes(a)));
/**
 * Reiht ein, was zu diesen Arten hinaus soll. Ist es kritisch, eilt auch, was von derselben
 * Art davor noch wartet: Sonst stünde ein Brand hinter einer Warnung, die selbst hinter
 * hundert anderen steht.
 */
function anstehen<T>(arten: string[], kritisch: boolean, tun: () => Promise<T>): Promise<T> {
	if (kritisch) {
		draengende.add(arten);
		zum_ersatz.vorlassen((x) => x.arten.some((a) => arten.includes(a)));
		schlangen_vorlassen(arten);
	}
	return hinaus.dran(arten, () => (draengende.delete(arten), tun()));
}

/** Home Assistant erwartet auch für Grafana und eigene Webhooks das Format von Alertmanager. */
function ha_webhook(e: AmEingang, details: boolean): string {
	if (details) {
		const n = e.truncatedAlerts;
		return JSON.stringify({ ...e, version: '4', truncatedAlerts: n && Number.isInteger(n) && n > 0 ? n : 0 });
	}
	// Auch Gruppenschlüssel und Fingerabdrücke können Namen enthalten. In einer laufenden
	// Gruppe bestimmen nur die noch offenen Alarme, wie dringend die Mitteilung ist.
	return JSON.stringify({
		version: '4',
		status: e.status,
		commonLabels: { severity: schwerste(e.alerts.filter((a) => a.status === e.status)) },
		commonAnnotations: {},
		groupLabels: {},
		alerts: e.alerts.map((a) => ({ status: a.status, labels: { severity: normale_schwere(a.labels.severity) }, annotations: {} }))
	});
}

/** `null`: Es ist keiner eingerichtet. */
async function ersatz(e: AmEingang, roh: string, eilt: boolean, arten: string[]): Promise<boolean | null> {
	const z = await zugang('ersatz');
	if (!z) return null;
	const tun = async () => {
		try {
			const details = await ersatz_details(z);
			const body = z.ersatzSchluessel ? ha_webhook(e, details) : roh;
			await mit_geduld(z.url, 8000, (ms) => abrufen(z, '', { method: 'POST', headers: { 'content-type': 'application/json' }, body, ms }));
			return 'ja';
		} catch (fehler) {
			console.error(`[ersatz] ${ersatz_name()} nicht erreicht:`, (fehler as Error).message);
			zaehlen('ersatz_fehler');
			// Lehnt er ab, kann es an diesem einen liegen. Der nächste bekommt seinen eigenen Versuch.
			return fehler instanceof Verstummt ? 'schweigt' : 'nein';
		}
	};
	return (await zum_ersatz.anstellen({ eilt: eilt || draengt(arten), arten, tun }, false).ausgang) === 'ja';
}

/**
 * Was jemand haben wollte und was bei niemandem ankam, weder auf einem Gerät
 * noch über den Ersatzweg. Es kommt wieder dran: Bei einem Webhook versucht es
 * der Absender noch einmal (503), sonst der Takt. Alle Versuche teilen sich
 * eine Zeile im Verlauf und die `id` (push.ts). Im Speicher genügt: Nach
 * einem Neustart gibt es höchstens eine Zeile mehr.
 */
const fehlschlaege = new Map<string, { versuche: number; wieder_ab: number; meldung: number; id: string; vorbei: boolean; male: Set<string> }>();
/** Ein Alarm in einer Mitteilung, und seine Zeile, wie sie jetzt ist. Ließ er sich nicht eintragen, fehlt sie. Dann steht in `wer`, welcher es ist. */
type Teil = { a: AmAlarm; z?: Alarm; wer?: string };
const welches_mal = (z: Alarm) => `${z.id}:${z.mal}`;
/** Auch in einer anderen Gruppe kann dieses Mal schon unterwegs gewesen sein. */
function schon_versucht(z: Alarm) {
	const mal = welches_mal(z);
	for (const f of fehlschlaege.values()) if (f.male.has(mal)) return true;
	return false;
}
const zeilen_von = (teile: Teil[]) => teile.flatMap(({ z }) => z ?? []);
const aussagen = (teile: Teil[]): Aussage[] =>
	teile.map(({ a, z, wer }) => ({
		wer: z?.fingerabdruck ?? wer ?? '',
		feuert: a.status === 'firing',
		kritisch: normale_schwere(a.labels.severity) === 'critical',
		// Geht dieselbe Zeile wieder auf, behält sie ihren Beginn und zählt weiter. Ohne Zeile zählt, wann er begann: Sonst gälte jedes frühere Mal als später.
		mal: z ? z.beginn.getTime() * 1000 + z.mal : (Date.parse(a.startsAt) || 0) * 1000
	}));
/** Dieselbe Mitteilung ist eine, die dasselbe sagt. */
const kennung = (teile: Teil[]) =>
	aussagen(teile)
		.map((x) => `${x.feuert} ${x.wer} ${x.mal}`)
		.sort()
		.join(', ');
const MINUTE = 60_000;
/** Gleich beim nächsten Takt, dann nach einer Minute, drei, sieben, höchstens zehn. */
const pause = (versuche: number) => Math.min(2 ** (versuche - 1) - 1, 10) * MINUTE - 5000;
/** Nur der Zeitgeber versucht es noch einmal. Wer gerade etwas stummschaltet oder seinen Stand schickt, wartet nicht darauf. */
function noch_nicht(welche: string, nachholen: boolean) {
	const f = fehlschlaege.get(welche);
	return f !== undefined && (!nachholen || f.wieder_ab > Date.now());
}

/**
 * Schon zugestellt, aber noch nicht überall abgehakt: Der Absender hatte
 * mittendrin aufgelegt, oder die Datenbank ließ sich nicht schreiben. Was sie
 * sagt, ist in den nächsten Minuten erledigt, auch wenn es wiederkommt.
 */
const draussen = new Map<string, { um: number; sagt: Aussage[]; ergebnis: Zustellung }>();
const DRAUSSEN_MS = 10 * MINUTE;
const zugestellt_eben = (sagt: Aussage[]): Zustellung | undefined => [...draussen.values()].find((d) => Date.now() - d.um < DRAUSSEN_MS && sagt_alles(d.sagt, sagt))?.ergebnis;

/** Für Tests. */
export function fehlschlaege_vergessen() {
	fehlschlaege.clear();
	draussen.clear();
	schlangen_aufloesen();
}

type Zustellung = {
	zugestellt: number;
	ersatz: boolean;
	still: boolean;
	stumm: boolean;
	/** Niemand war zu erreichen, obwohl es jemand haben wollte. */
	gescheitert: boolean;
	/** Es kam erst später an und steht schon so in der Datenbank. */
	vermerkt?: boolean;
};
const NICHTS: Zustellung = { zugestellt: 0, ersatz: false, still: false, stumm: false, gescheitert: false };

/** Feuert von dieser Alarmart noch etwas, das in der Mitteilung nicht vorkommt? Dann bleibt dessen Mitteilung liegen, im Zweifel auch. Zu dem, was Vink nur aus der Liste von Alertmanager kennt, gibt es keine. */
async function feuert_daneben(absender: string, name: string, ids: number[]): Promise<true | undefined> {
	const weitere = await db
		.select({ id: alarm.id })
		.from(alarm)
		.where(and(eq(alarm.zustand, 'feuert'), eq(alarm.absender, absender), eq(alarm.name, name), or(isNull(alarm.gemeldetAm), gt(alarm.meldungen, 0)), notInArray(alarm.id, ids)))
		.limit(1)
		.catch(() => [null]);
	return weitere.length > 0 || undefined;
}

const marke_von = (e: AmEingang, absender: string) => marke(e, absender === ALERTMANAGER ? '' : absender);
/** Ein Brief und seine Textteile, für den Verlauf und wer zuhört. */
type Verfasst = Brief & { t: Text };
/** „Vorbei: …“: der Alarm und sein Ende in einem. */
const ist_vorbei = ({ m, anlass }: Brief) => m.schwere === 'behoben' && !anlass.entwarnung;

/** Steht in Pleje, welche Zelle ein Gerät braucht, kommt das gleich mit. So lange wartet ein Alarm höchstens darauf, und nur beim ersten Versuch: Was danach bei einem Gerät liegt, hielte sonst einzeln alles auf. */
const ZUSATZ_MS = 1500;

/** Schreibt, was auf dem Handy steht. `teile`: die Alarme in `e`, in derselben Reihenfolge. `verpasst`: Alles darin ist vorbei, und dort stand davon noch nichts. */
async function verfassen(e: AmEingang, absender: string, teile: Teil[], { laut = true, verpasst = false, geduld = ZUSATZ_MS } = {}): Promise<Verfasst> {
	const zusaetze = verpasst ? e.alerts.map((a) => ([a.startsAt, a.endsAt].includes(NIE) ? null : zeitraum(a.startsAt, a.endsAt))) : laut && e.status === 'firing' ? await batterie_zusaetze(e.alerts, geduld) : [];
	const t = text_bauen(e, zusaetze, verpasst ? 'Vorbei' : 'Behoben');
	const zeilen = zeilen_von(teile);
	const ids = zeilen.map((z) => z.id);
	const vorbei = zeilen.length > 0 && zeilen.every((z) => z.zustand === 'behoben');
	// Ein einzelner Alarm öffnet direkt seine Seite, mehrere die Übersicht, auf der sie stehen.
	const pfad = ids.length === 1 && e.alerts.length === 1 ? `/alarm/${ids[0]}` : t.entwarnung || vorbei ? '/verlauf' : '/aktiv';
	const daneben = laut ? await feuert_daneben(absender, t.name, ids) : undefined;
	return {
		t,
		m: { titel: t.titel, text: t.text, pfad, marke: marke_von(e, absender), schwere: t.entwarnung ? 'behoben' : t.schwere, daneben },
		anlass: { kritisch: t.schwere === 'critical', entwarnung: t.entwarnung },
		sagt: aussagen(teile)
	};
}

/**
 * So lange nach seinem Ende gilt ein Alarm, der verspätet ankommt, noch als frisch. So lange
 * braucht auch einer, den nichts aufhält: Alertmanager sammelt eine halbe Minute, und
 * Abgleich und Takt kommen jede Minute.
 */
const FRISCH_MS = 2 * MINUTE;
/**
 * Endete er nur, weil die Quelle der Regeln schweigt? Dann schickt sie Alertmanager nicht mehr, was
 * feuert, und er lässt es ablaufen. Das dauert Minuten: Endete er, gleich nachdem sie zuletzt antwortete,
 * oder schon davor, stimmt es.
 */
const unbelegt = (z: Alarm) => z.absender === ALERTMANAGER && regeln_schweigen() && (z.ende ?? z.zuletztGesehenAm).getTime() > (regeln_zuletzt()?.getTime() ?? 0) + MINUTE;

/**
 * Dieselbe Mitteilung, nur später: Was gilt davon noch?
 *
 * - Was feuert, steht darin, und was noch keine zwei Minuten vorbei ist, auch: Das erfährt
 *   ein Gerät, das nichts aufhält, ja ebenso.
 * - Was länger vorbei ist, heißt „davon behoben“ wie in jeder Mitteilung. Ist sonst nichts
 *   übrig, heißt es „Vorbei: …“ und sagt, wann es war. Das drängt nicht mehr.
 * - Was gerade stumm ist, bleibt weg und kommt, sobald es wieder laut ist (`stumm`), wenn das
 *   Gerät es nicht schon kennt. Endete es stumm, will davon niemand mehr hören.
 * - Belegt niemand, dass er vorbei ist (`unbelegt`), bleibt er ein Alarm, und war er stumm, ruht er
 *   weiter. Schickt Alertmanager dazu „vorbei“, und der Alarm stand dort nie, kommt erst er und dann
 *   das (`stumm`).
 *
 * Feuert ein Alarm schon wieder von Neuem, geht es um das neue Mal. Ist auch das noch nicht
 * gemeldet, kommt es gleich selbst, und so lange wartet das alte. „Behoben“ vom vorigen Mal
 * wartet immer, bis auch das neue vorbei ist.
 *
 * `kennt`: Was dort schon zu lesen war. Dann zählt nur, was daran neu ist: Zu einem bekannten
 * Alarm genügt „Behoben“, und was noch immer feuert, klingelt nur noch einmal, wenn jemand
 * eigens daran erinnern wollte. Stand der Alarm dort nie, sagt „Behoben“ nichts: Dann heißt auch
 * das „Vorbei: …“. `ganz`: Es fehlt nichts, weil es stumm ist. `nur`: Bei einem neuen Webhook
 * mit schon versuchten Alarmen nur diese auffrischen. Der Rest geht hinaus, wie er kam.
 */
async function auffrischen(e: AmEingang, absender: string, teile: Teil[], kennt: Aussage[], geduld = 0, nur?: Set<Teil>): Promise<{ brief?: Verfasst; stumm?: Rest; ganz: boolean }> {
	const zeilen = zeilen_von(teile);
	const heutige = await db
		.select()
		.from(alarm)
		.where(or(inArray(alarm.id, zeilen.map((z) => z.id)), and(eq(alarm.zustand, 'feuert'), inArray(alarm.fingerabdruck, zeilen.map((z) => z.fingerabdruck)))));
	const als = (z: Alarm, status: AmAlarm['status']): Teil => ({ a: als_am(z, status), z });
	const bekannt = steht_in(kennt);
	const steht_dort = (t: Teil) => alarm_steht(kennt)(aussagen([t])[0]);
	/** `verpasst`: länger vorbei und noch nicht bekannt. `behoben`: Nur das Ende ist neu. */
	let [aktiv, verpasst, behoben, stumm]: Teil[][] = [[], [], [], []];
	let ganz = true;
	const ruhen = (t: Teil) => {
		ganz = false;
		if (!bekannt(aussagen([t])[0])) stumm.push(t);
	};
	for (const t of teile) {
		const { a, z } = t;
		const [sagt] = aussagen([t]);
		/** Stand er als Alarm darin, oder nur, dass er vorbei ist? */
		const als_alarm = a.status === 'firing';
		if (!z || (nur && !nur.has(t))) {
			(als_alarm ? aktiv : behoben).push(t);
			continue;
		}
		const feuert = heutige.find((x) => x.zustand === 'feuert' && x.fingerabdruck === z.fingerabdruck);
		const da = heutige.find((x) => x.id === z.id);
		if (feuert) {
			const dasselbe = feuert.id === z.id && feuert.mal === z.mal;
			const ungemeldet = als_alarm && feuert.gemeldetAm === null;
			if (als_alarm && !feuert.unterdrueckt && (dasselbe || !ungemeldet)) aktiv.push(als(feuert, 'firing'));
			else ruhen(t);
		} else if (!da || bekannt({ ...sagt, feuert: false })) continue;
		else if (als_alarm && da.stillGeendet) unbelegt(da) && ruhen(t);
		else if (unbelegt(da) && (als_alarm || !steht_dort(t))) {
			aktiv.push(als(da, 'firing'));
			if (!als_alarm) stumm.push(t);
		} else if (!als_alarm || bekannt(sagt)) behoben.push(als(da, 'resolved'));
		else if (Date.now() - (da.ende ?? da.zuletztGesehenAm).getTime() < FRISCH_MS) aktiv.push(als(da, 'firing'));
		else verpasst.push(als(da, 'resolved'));
	}
	// Wer an das vorige Mal erinnerte, meinte nicht das neue.
	const dasselbe_mal = ({ z }: Teil) => teile.some((t) => t.z?.id === z?.id && t.z?.mal === z?.mal);
	const erinnerung = aktiv.some(dasselbe_mal) && teile.every(({ a, z }) => a.status !== 'firing' || (z && z.gemeldetAm !== null));
	if (aussagen(aktiv).every(bekannt) && (verpasst.length > 0 || !erinnerung)) aktiv = [];
	if (aktiv.length === 0) [verpasst, behoben] = [[...verpasst, ...behoben.filter((t) => !steht_dort(t))], behoben.filter(steht_dort)];
	const rest = stumm.length ? { sagt: aussagen(stumm), auffrischen: (kennt: Aussage[]) => auffrischen(e, absender, stumm, kennt) } : undefined;
	const jetzt = [...aktiv, ...verpasst, ...behoben];
	if (jetzt.length === 0) return { stumm: rest, ganz };
	const brief = await verfassen(
		{ ...e, status: aktiv.length ? 'firing' : 'resolved', alerts: jetzt.map(({ a }) => a), commonAnnotations: gemeinsam((aktiv.length ? aktiv : jetzt).map(({ a }) => a.annotations)) },
		absender,
		jetzt,
		{ verpasst: aktiv.length === 0 && verpasst.length > 0, geduld }
	);
	// Auch wenn in einer Gruppe mit mehreren Namen jetzt ein anderer vorn steht: Es ist dieselbe.
	brief.m.marke = marke_von(e, absender);
	if (verpasst.length > 0) {
		const war_kritisch = verpasst.some(({ a }) => normale_schwere(a.labels.severity) === 'critical');
		// Wer nur Kritisches will, soll auch davon noch erfahren. Und das „Behoben“ dazu braucht danach niemand mehr.
		brief.anlass = { kritisch: brief.anlass.kritisch || war_kritisch, entwarnung: false, vorbei: aktiv.length === 0 || !brief.anlass.kritisch };
		brief.sagt.push(...aussagen(verpasst.map(({ a, z }) => ({ a: { ...a, status: 'firing' }, z }))));
	}
	// Feuert davon nichts mehr, kommt gleich dahinter „Behoben“ und räumt den Alarm wieder weg. Das darf dann niemand für gesagt halten.
	if (aktiv.length > 0 && aktiv.every(({ z }) => z?.zustand === 'behoben')) brief.sagt = brief.sagt.filter((x) => x.feuert);
	return { brief, stumm: rest, ganz };
}

/**
 * Schickt eine Gruppe an die Geräte, notfalls über den Ersatzweg, und schreibt es auf. `teile`: die Alarme in `e`, in derselben Reihenfolge.
 * Schickt sie ein Absender zum ersten Mal, geht sie hinaus, wie sie kam, auch wenn darin schon etwas vorbei ist. Später, und wenn sie Vink
 * selbst hervorholt (`nachgereicht`), zählt, was dann gilt.
 */
async function zustellen(e: AmEingang, absender: string, teile: Teil[], roh: string, weg: 'laut' | 'still' | 'stumm' = 'laut', nachgereicht = false): Promise<Zustellung> {
	const welche = kennung(teile);
	const davon = aussagen(teile);
	const zeilen = zeilen_von(teile);
	const arten = arten_von(e, absender);
	const stichworte = arten.map(stichwort);
	const schon = weg === 'laut' ? zugestellt_eben(davon) : undefined;
	if (schon) return schon;
	const bisher = fehlschlaege.get(welche);
	// „Behoben“ geht erst hinaus, wenn jemand den Alarm hat.
	const gemeldet = teile.filter(({ a, z }) => a.status !== 'firing' || (z && z.gemeldetAm !== null)).map((t): Teil => ({ ...t, a: { ...t.a, status: 'firing' } }));
	// Die Zweiminutenfrist eines kurzen Alarms läuft auch dann weiter, wenn die Gruppe wechselt.
	let erneut: Set<Teil> | undefined;
	if (weg === 'laut' && !nachgereicht && !bisher) {
		const alte = teile.filter(({ a, z }) => a.status === 'firing' && z?.zustand === 'behoben' && schon_versucht(z));
		if (alte.length) erneut = new Set(alte);
	}
	const jetzt = weg === 'laut' && (nachgereicht || bisher || erneut) ? await auffrischen(e, absender, teile, aussagen(gemeldet), ZUSATZ_MS, erneut) : undefined;
	// Eben ist etwas davon stumm geworden. Der nächste Anlauf lässt es aus.
	if (jetzt && !(jetzt.brief && jetzt.ganz)) return { ...NICHTS, gescheitert: true };
	const { t, ...brief } = jetzt?.brief ?? (await verfassen(e, absender, teile, { laut: weg === 'laut' }));
	const { anlass, sagt } = brief;
	const vorbei = ist_vorbei(brief);
	const weitersagen = (wie: Pick<Text, 'titel' | 'text' | 'entwarnung' | 'feuernd' | 'behoben'>) =>
		melden({
			art: 'mitteilung',
			daten: { art: wie.entwarnung ? 'entwarnung' : 'alarm', name: t.name, titel: wie.titel, text: wie.text, schwere: t.schwere, feuernd: wie.feuernd, behoben: wie.behoben, alarm_ids: zeilen.map((z) => z.id) }
		});
	// Vor dem Verschicken: Ein Licht soll nicht warten, bis der Push-Dienst geantwortet hat. Und nicht bei jedem Versuch wieder blinken, nur noch einmal, wenn es inzwischen vorbei ist.
	if (weg === 'laut' && (!bisher || (vorbei && !bisher.vorbei))) weitersagen(t);

	const ergebnis: Zustellung = { ...NICHTS, still: weg === 'still', stumm: weg === 'stumm' };
	const id = bisher?.id ?? randomUUID();
	const an = weg === 'laut' ? await empfaenger(anlass) : null;
	// Lag dieselbe noch bei einem Gerät und kam dort gerade eben an? Von hier bis zum Anstellen wartet Vink auf nichts mehr.
	const doch = an && zugestellt_eben(davon);
	if (doch) return doch;
	const r =
		an &&
		(await an_alle(an.wollen, brief, {
			id,
			neu: teile.some(({ a, z }) => a.status === 'firing' && z?.gemeldetAm === null),
			auffrischen: (kennt) => auffrischen(e, absender, teile, kennt),
			arten: stichworte,
			draengt: draengt(stichworte),
			// Weiß Vink gerade nicht, was Alertmanager noch kennt, nennt es keine Zahl: Eine 0 nähme die am Symbol weg.
			zahl: async () => ((await zahl_gilt()) ? (await zahl_aktiv()).laut : undefined)
		}));
	/** Hat sie noch kein Gerät: Versuchen sie es weiter? Geht hier etwas schief, fängt der Takt von vorn an. */
	let behalten = false;
	try {
		if (an && r) {
			danach(r.am_ende);
			ergebnis.zugestellt = r.zugestellt;
			if (r.schlafen) {
				// Bis zum Morgen steht es noch aus, auch über einen Neustart hinweg.
				ergebnis.gescheitert = true;
			} else if (r.zugestellt === 0 && (an.wollen.length > 0 || an.angemeldet === 0)) {
				if (an.wollen.length > 0) console.warn(`[eingang] Kein Gerät erreicht, nehme den Ersatzweg (${ersatz_name()}).`);
				const ueber_ersatz = await ersatz(e, roh, eilig(anlass), stichworte);
				ergebnis.ersatz = ueber_ersatz === true;
				// Ist weder ein Gerät noch ein Ersatzweg eingerichtet, gibt es niemanden, den Vink noch erreichen könnte.
				ergebnis.gescheitert = ueber_ersatz === false || (ueber_ersatz === null && an.wollen.length > 0);
			}
			if (!ergebnis.gescheitert) {
				for (const [k, d] of draussen) if (Date.now() - d.um > DRAUSSEN_MS) draussen.delete(k);
				// Der Ersatzweg liest den Alarm, wie er war. „Vorbei: …“ kennt er nicht, also fehlt ihm noch das Ende.
				draussen.set(welche, { um: Date.now(), sagt: ergebnis.ersatz ? davon : sagt, ergebnis });
				// Beim nächsten Versuch zählte es sonst noch einmal.
				await ruhe_merken(an.in_ruhe, id);
			}
		}

		const zeile = {
			status: e.status,
			gruppe: e.groupKey.slice(0, 500),
			name: t.name,
			schwere: t.entwarnung ? 'behoben' : t.schwere,
			titel: t.titel,
			text: t.text,
			anzahl: e.alerts.length,
			zugestellt: ergebnis.zugestellt,
			ersatz: ergebnis.ersatz,
			still: ergebnis.still,
			stumm: ergebnis.stumm
		};
		if (bisher) await db.update(meldung).set({ ...zeile, empfangenAm: new Date() }).where(eq(meldung.id, bisher.meldung));
		const nr = bisher?.meldung ?? (await db.insert(meldung).values(zeile).returning({ id: meldung.id }))[0].id;
		fehlschlaege.delete(welche);
		if (ergebnis.gescheitert) {
			const versuche = (bisher?.versuche ?? 0) + 1;
			const jetzt = Date.now();
			for (const [k, f] of fehlschlaege) if (jetzt - f.wieder_ab > 12 * 60 * MINUTE) fehlschlaege.delete(k);
			const male = new Set(teile.flatMap(({ a, z }) => a.status === 'firing' && z ? [welches_mal(z)] : []));
			fehlschlaege.set(welche, { versuche, wieder_ab: jetzt + pause(versuche), meldung: nr, id, vorbei, male });
		}
		let unbekannt = ergebnis.gescheitert;
		r?.spaeter((zugestellt, dort) => {
			const gelesen = dort.sagt;
			const erst_jetzt = unbekannt;
			unbekannt = false;
			if (erst_jetzt) {
				// Jetzt weiß es doch jemand. Nannte sie dort schon ein neueres Mal, gilt trotzdem nur ihr eigenes als gesagt: Von dem anderen wissen die übrigen Geräte noch nichts.
				draussen.set(welche, { um: Date.now(), sagt: davon.flatMap((x) => [x, { ...x, feuert: !x.feuert }]).filter(steht_in(gelesen)), ergebnis: { ...ergebnis, gescheitert: false, zugestellt } });
				fehlschlaege.delete(welche);
				if (ist_vorbei(dort) && !vorbei && !anlass.entwarnung) weitersagen({ titel: dort.m.titel, text: dort.m.text ?? '', entwarnung: true, feuernd: 0, behoben: gelesen.filter((x) => !x.feuert).length });
			}
			danach(
				(async () => {
					await db.update(meldung).set({ zugestellt: sql`greatest(${meldung.zugestellt}, ${zugestellt})` }).where(eq(meldung.id, nr));
					melden();
					if (!erst_jetzt) return;
					await ruhe_merken(an!.in_ruhe, id);
					await hinaus.dran(stichworte, () => nachtragen(welche, absender, zeilen, gelesen, anlass.entwarnung));
					await arten_melden(arten);
				})()
			);
		});
		behalten = !ergebnis.ersatz;
	} finally {
		if (r?.zugestellt === 0) r.behalten(behalten);
	}
	console.log(
		`[eingang] ${e.status} ${t.name}: ${t.feuernd} feuernd, ${t.behoben} behoben → ` +
			(weg === 'still' ? 'still übernommen' : weg === 'stumm' ? 'stummgeschaltet' : ergebnis.ersatz ? ersatz_name() : ergebnis.gescheitert ? 'niemand erreicht, später noch einmal' : `${ergebnis.zugestellt} Gerät(e)`)
	);
	return ergebnis;
}

/**
 * Eine Mitteilung, die erst niemanden erreichte, ist doch noch angekommen. Einen
 * verbundenen Alertmanager hat Vink abgewiesen: Er schickt seinen Alarm noch einmal, findet
 * ihn erledigt (`draussen`), und erst dann ist er vermerkt, sonst sagte niemand sein Ende.
 * Nur ein früheres Mal schickt er nicht mehr. Und „Behoben“ gilt gleich: Beginnt derselbe in
 * dem Moment von vorn, steht davon nichts mehr auf dem Gerät. Wer nur erinnert hat, schickt es
 * auch noch einmal.
 *
 * `gelesen`: Was dabei auf dem Gerät stand. War etwas davon gerade stumm, fehlt es darin und steht
 * weiter aus. Hieß es „Vorbei: …“, ist auch das Ende gesagt.
 */
async function nachtragen(welche: string, absender: string, zeilen: Alarm[], gelesen: Aussage[], entwarnung: boolean) {
	const d = draussen.get(welche);
	// Da kam der nächste Versuch dazwischen.
	if (!d) return;
	const steht_da = (z: Alarm, feuert: boolean) => gelesen.some((x) => x.wer === z.fingerabdruck && x.feuert === feuert);
	if (await selbst_zustaendig(absender)) {
		const neu = zeilen.filter((z) => z.gemeldetAm === null && steht_da(z, true));
		// „Behoben“ hakt gleich danach `art_melden` ab.
		if (neu.length === 0) return;
		await als_gemeldet(neu);
		await als_entwarnt(neu.filter((z) => steht_da(z, false)));
		draussen.delete(welche);
	} else if (entwarnung) {
		await als_gemeldet(zeilen);
		d.ergebnis.vermerkt = true;
	} else {
		// Auch in einer gemischten Gruppe räumt „Vorbei“ einen bekannten Alarm weg.
		// Sonst hält steht_noch das nächste Mal für bereits gemeldet.
		await als_gemeldet(zeilen.filter((z) => z.gemeldetAm !== null && steht_da(z, false)));
		await davor_gemeldet(zeilen.filter((z) => steht_da(z, true)));
	}
}

/**
 * Widerruft jemand einen Schlüssel, enden seine Alarme still (api_schluessel.ts).
 * Kam in dem Moment noch etwas damit an, stand es da noch nicht da und feuerte
 * für immer. Der feste Schlüssel aus der Umgebung steht nicht in der Datenbank.
 */
async function schluessel_noch_da(absender: string) {
	const id = absender.replace(/^schluessel:/, '');
	if (ist_uuid(id) && !(await schluessel_da(id))) await verstummen([id]);
}

/* ------------------------------------------------------------------ */
/* Webhook                                                             */
/* ------------------------------------------------------------------ */

/**
 * Übernahme beim Umstieg: Feuert in diesem Eingang nur, was schon vor der
 * Umstellung (`UEBERNAHME_AM`) lief und noch nie über den Webhook kam?
 * Dann ist das die Neuzustellung von Alertmanager nach dem Wechsel des
 * Empfängers, keine Neuigkeit. Die nächste Erinnerung und die Entwarnung
 * kommen wieder normal.
 */
async function nur_uebernahme(e: AmEingang): Promise<boolean> {
	if (!UEBERNAHME_AM || e.status !== 'firing') return false;
	const grenze = new Date(UEBERNAHME_AM).getTime();
	const feuernd = e.alerts.filter((a) => a.status === 'firing');
	if (feuernd.length === 0) return false;
	if (feuernd.some((a) => new Date(a.startsAt).getTime() >= grenze)) return false;
	const bekannt = await db
		.select({ meldungen: alarm.meldungen })
		.from(alarm)
		.where(
			and(
				inArray(
					alarm.fingerabdruck,
					feuernd.map((a) => a.fingerprint)
				),
				eq(alarm.zustand, 'feuert')
			)
		);
	return bekannt.length >= feuernd.length && bekannt.every((b) => b.meldungen === 0);
}

bei_wechsel((d) => {
	if (!d || d === 'alertmanager') void am_schluessel_vergessen().catch((f) => console.error('[eingang] Schlüssel von Alertmanager nicht vergessen:', (f as Error).message));
});

/** So lange wartet ein Webhook auf die Liste. Sie kommt von dem, der ihn eben selbst geschickt hat, oder von nebenan. */
const NACHSEHEN_MS = 2000;

/**
 * Wer schickt ihn? Der Webhook von Alertmanager trägt Fassung 4, Grafana schreibt 1. Ist einer verbunden, kommt trotzdem nicht jeder von ihm:
 * Im Ferienhaus läuft ein zweiter, oder ein Programm gibt sich dafür aus. Der zählt für sich, wie jeder andere Absender. Sonst räumte der
 * Abgleich seine Alarme nach einer Minute still weg, und er beendete, was der verbundene gemeldet hat.
 *
 * Zu erkennen ist er erst, wenn feststeht, mit welchem Schlüssel sich der verbundene meldet, und seine Alarme dort nicht in der Liste stehen.
 * Im Zweifel ist es der verbundene.
 */
async function zuordnen(e: AmEingang, sonst: string): Promise<{ eingang: AmEingang; absender: string }> {
	const vom = (absender: string, alerts = e.alerts) => ({ eingang: alerts.length === e.alerts.length ? e : { ...e, alerts }, absender });
	if (e.version !== '4') return vom(sonst);
	if (e.alerts.length === 0) return vom(ALERTMANAGER);
	const verbunden = await am_verbunden();
	const seine = await am_schluessel();
	if (verbunden && seine.includes(sonst)) return vom(ALERTMANAGER);
	// Schon unter diesem Schlüssel da? Auch, wenn hier inzwischen jemand „Als behoben eintragen“ getippt hat: Sonst wäre seine Entwarnung ein neuer Alarm.
	const bekannt = await db.$count(
		alarm,
		or(
			...e.alerts.map((a) => {
				const ab = new Date(a.startsAt);
				return and(eq(alarm.fingerabdruck, fingerabdruck_von(a, sonst, a.labels)), or(eq(alarm.zustand, 'feuert'), Number.isNaN(ab.getTime()) ? undefined : eq(alarm.beginn, ab)));
			})
		)
	);
	if (!verbunden) return vom(bekannt ? sonst : ALERTMANAGER);

	const liste = (await am_schweigt()) ? null : await aktive_alarme(NACHSEHEN_MS).catch(() => null);
	const dort = new Map(liste?.map((a) => [fingerabdruck_von(a, ALERTMANAGER, texte(a.labels)), a]));
	const bei_ihm = (a: AmAlarm) => dort.get(fingerabdruck_von(a, ALERTMANAGER, a.labels));
	const feuernd = e.alerts.filter((a) => a.status === 'firing');
	// Auch der Beginn muss stimmen: Einen Alarm mit denselben Labels, etwa `Watchdog`, haben oft beide.
	if (liste && feuernd.some((a) => Date.parse(bei_ihm(a)?.startsAt ?? '') === Date.parse(a.startsAt))) {
		await am_schluessel_merken(sonst);
		// Meldete er schon, bevor er hier verbunden war, führt ab jetzt der Abgleich, was davon noch feuert.
		await beenden(and(eq(alarm.absender, sonst), inArray(alarm.fingerabdruck, liste.map((a) => fingerabdruck_von(a, sonst, texte(a.labels))))), { still: true });
		return vom(ALERTMANAGER);
	}
	if (bekannt) return vom(sonst);
	if (!liste || seine.length === 0) return vom(ALERTMANAGER);
	if (feuernd.length) return vom(sonst);
	// Lauter Entwarnungen. Sie gelten, wo der verbundene nichts anderes sagt, etwa gleich nach einem Wechsel des Schlüssels, oder wenn derselbe seitdem wieder feuert.
	return vom(ALERTMANAGER, e.alerts.filter((a) => {
		const da = bei_ihm(a);
		return !da || new Date(da.startsAt) > new Date(a.endsAt);
	}));
}

/**
 * Trägt ein und meldet. Antwortet erst, wenn beides getan ist, denn vom Melden
 * hängt ab, ob es der Absender noch einmal versuchen soll. `signal`: ob er noch
 * zuhört.
 */
export async function webhook_annehmen(roher: AmEingang, roh: string, sonst: string, signal?: AbortSignal) {
	const { ergebnis } = await herein(async () => {
		// Erst hier, in der Reihe: Was zuerst kam, soll auch zuerst dastehen.
		const { eingang, absender } = await zuordnen(roher, sonst);
		const arten = arten_von(eingang, absender);
		const stichworte = arten.map(stichwort);
		const eigen = new Set(stichworte);
		eigene.add(eigen);
		const e = await webhook_eintragen(eingang, eingang === roher ? roh : null, absender).catch((f) => (eigene.delete(eigen), Promise.reject(f)));
		return {
			ergebnis: anstehen(stichworte, e.e.alerts.some((a, i) => a.status === 'firing' && normale_schwere(a.labels.severity) === 'critical' && e.hoerbar?.[i] !== false), async () => {
				const r = await webhook_melden(e, signal).finally(() => eigene.delete(eigen));
				// Was von diesen Arten sonst noch aussteht, hat inzwischen niemand anders gemeldet.
				if (!r.gescheitert) for (const art of arten) await art_melden(art).catch((f) => misslungen(art, f));
				return r;
			})
		};
	});
	return ergebnis;
}

/** Muss Vink bei diesem Absender selbst dranbleiben und selbst sagen, dass etwas vorbei ist? Ein verbundener Alertmanager tut das. */
const selbst_zustaendig = async (absender: string) => absender !== ALERTMANAGER || !(await am_verbunden());
/** Er antwortet nicht: Dann kommt womöglich auch nicht noch einmal, was Vink abweisen musste. */
const am_weg = () => abgleich_stand()?.ok === false;

/** Arten, deren Webhook noch selbst hinausgeht, mit seinem eigenen Text. Kommt vorher jemand anders dran, lässt er sie aus. */
const eigene = new Set<Set<string>>();
const geht_selbst = (art: Art) => [...eigene].some((x) => x.has(stichwort(art)));

type Eingetragen = {
	absender: string;
	e: AmEingang;
	/** Der Körper, wie er kam. `null`: Etwas davon fehlt in `e`. */
	roh: string | null;
	/** Je Alarm in `e`. `null`: Er ließ sich nicht eintragen. */
	ids: (number | null)[];
	/** Woran das lag. */
	fehler?: Error;
	uebernahme: boolean;
	/** Sortiert Vink selbst aus? Dann je Alarm in `e`, ob er laut war. */
	hoerbar: boolean[] | null;
};

async function webhook_eintragen(eingang: AmEingang, roh: string | null, absender: string): Promise<Eingetragen> {
	zaehlen('eingang');
	const alerts = eingang.alerts.filter((a) => !ignoriert(a.labels.alertname));
	const e = { ...eingang, alerts };
	const uebernahme = absender === ALERTMANAGER && (await nur_uebernahme(e));
	/*
	 * Läuft der Alarm nicht über einen verbundenen Alertmanager, kennt der
	 * Absender die Stummschaltungen nicht. Dann sortiert Vink selbst aus, was
	 * stumm ist, auch wenn es endet. Weiß Vink gerade von keiner Schaltung,
	 * meldet es lieber einmal zu viel.
	 */
	const selbst = await selbst_zustaendig(absender);
	// Was hier schon aussteht, war laut, als es endete. Kommt die Entwarnung noch einmal, ändert daran auch nichts, was seitdem jemand stummschaltet.
	const stand_aus = (await db.select({ id: alarm.id }).from(alarm).where(and(eq(alarm.absender, absender), VORBEI_UNGESAGT))).map((z) => z.id);
	const ids: Eingetragen['ids'] = [];
	let fehler: Error | undefined;
	for (const a of alerts) {
		try {
			ids.push(await eintragen(a, absender, { entwarnen: selbst }));
		} catch (f) {
			// Einer, den die Datenbank nicht nimmt, hält die anderen nicht auf. Gemeldet wird auch er.
			console.error(`[eingang] ${a.labels.alertname} lässt sich nicht eintragen:`, (f as Error).message);
			fehler ??= f as Error;
			ids.push(null);
		}
	}
	/** Die Zeilen dazu, oder nur die zu bestimmten Stellen in `alerts`. */
	const da = (welche = (_: number) => true) => inArray(alarm.id, ids.filter((id, i) => id !== null && welche(i)) as number[]);
	let hoerbar: Eingetragen['hoerbar'] = null;
	if (alerts.length > 0) {
		// Alertmanager meldet nur, was nicht stumm ist. Der Abgleich merkt das erst in einer Minute.
		if (!selbst) await db.update(alarm).set({ unterdrueckt: false }).where(and(da(), eq(alarm.unterdrueckt, true)));
		// Noch vor den Stummschaltungen: Antwortet Alertmanager nicht, dauern die.
		melden();
		if (selbst) {
			const laufend = await laufende_oder_gemerkte();
			await stumm_nachziehen(laufend);
			const laut = (hoerbar = alerts.map((a) => !stumm_durch(a.labels, laufend ?? [])));
			await db.update(alarm).set({ entwarnungOffen: false, stillGeendet: true }).where(and(da((i) => !laut[i]), VORBEI_UNGESAGT, notInArray(alarm.id, stand_aus)));
		}
		if (absender !== ALERTMANAGER) await schluessel_noch_da(absender);
	}
	return { absender, e, roh: alerts.length === eingang.alerts.length ? roh : null, ids, fehler, uebernahme, hoerbar };
}

async function webhook_melden({ absender, e, roh, ids, fehler, uebernahme, hoerbar }: Eingetragen, signal?: AbortSignal) {
	const heute = new Map((await db.select().from(alarm).where(inArray(alarm.id, ids.filter((id) => id !== null)))).map((z) => [z.id, z]));
	const wieder_da = new Set(
		(await db.select({ von: alarm.fingerabdruck }).from(alarm).where(and(eq(alarm.zustand, 'feuert'), inArray(alarm.fingerabdruck, [...heute.values()].map((z) => z.fingerabdruck))))).map((z) => z.von)
	);
	const alle: Teil[] = e.alerts.map((a, i) => ({ a, z: heute.get(ids[i] ?? 0), wer: fingerabdruck_von(a, absender, texte(a.labels)) }));
	const laut = hoerbar ? alle.filter(({ z }, i) => hoerbar[i] && !z?.unterdrueckt) : alle;
	const brennt = ({ a, z }: Teil) => a.status === 'firing' && z?.zustand !== 'behoben';
	/** Vorbei, aber noch nie hinausgegangen. */
	const verpasst = ({ z }: Teil) => z?.zustand === 'behoben' && z.gemeldetAm === null && z.entwarnungOffen;
	const alarme = laut.filter((x) => brennt(x) || verpasst(x));
	/** Das hat Vink schon gemeldet, als Alertmanager nicht antwortete. Jetzt übernimmt er es wieder. */
	const bekannt = !hoerbar && alarme.every((x) => brennt(x) && x.z?.entwarnungOffen);
	// Auf dem Handy steht je Art nur das Letzte. „Behoben“ nähme dort weg, was schon wieder feuert. Und wovon niemand weiß, das braucht keine Entwarnung. Ein Ende, das sich nicht eintragen ließ, kommt mit dem nächsten Versuch.
	const behobene = laut.filter(({ a, z }) => a.status === 'resolved' && z && !wieder_da.has(z.fingerabdruck) && (z.entwarnungOffen || (!hoerbar && z.gemeldetAm !== null)));
	/** Vorbei, aber derselbe feuert schon wieder. Alertmanager sagt das Ende nicht noch einmal: Vink holt es nach, sobald auch das neue Mal gemeldet oder vorbei ist. */
	const aufgeschoben = hoerbar ? [] : laut.filter(({ a, z }) => a.status === 'resolved' && z && z.gemeldetAm !== null && wieder_da.has(z.fingerabdruck));
	/** Weiß der Absender danach noch, was Vink weiß, wenn es ihn abweist? */
	const abweisbar = !hoerbar || (behobene.length === 0 && alarme.every(({ z }) => z && z.gemeldetAm !== null));

	const gesagt: string[] = [];
	/** Unverändert weitergeben, solange nichts anders ist. */
	const schicken = (status: AmEingang['status'], teile: Teil[], weg?: 'still' | 'stumm') => {
		const g: AmEingang = { ...e, status, alerts: teile.map(({ a }) => a) };
		gesagt.push(kennung(teile));
		const wie_es_kam = status === e.status && g.alerts.length === e.alerts.length && g.alerts.every((a, i) => a === e.alerts[i]);
		return zustellen(g, absender, teile, wie_es_kam && roh !== null ? roh : JSON.stringify(g), weg);
	};
	/*
	 * Ein verbundener Alertmanager, der aufgelegt hat, weiß nichts davon. Er
	 * versucht es noch einmal, oder, wenn inzwischen alles vorbei ist, der Takt.
	 * Beide finden es erledigt (`draussen`), und erst dann ist es auch vermerkt.
	 */
	const weiss_bescheid = () => hoerbar !== null || !signal?.aborted;

	let r = NICHTS;
	// Ist etwas davon laut, aber überholt oder schon gesagt, ist das keine Mitteilung wert, und stummgeschaltet war es auch nicht.
	if (laut.length === 0 && alle.length > 0) r = await schicken(e.status, alle, 'stumm');
	if (alarme.length > 0 && behobene.length === 0 && bekannt) {
		if (weiss_bescheid()) await als_entwarnt(zeilen_von(alarme));
	} else if (alarme.length > 0) {
		const als_alarm = ({ a, z }: Teil): Teil => ({ a: { ...a, status: 'firing', endsAt: NIE }, z });
		const teile = laut.filter((x) => alarme.includes(x) || behobene.includes(x)).map((x) => (x.a.status !== 'firing' && alarme.includes(x) ? als_alarm(x) : x));
		// Hat es eben niemanden erreicht, ist das der zweite Versuch und keine Übernahme.
		const still = uebernahme && !fehlschlaege.has(kennung(teile));
		r = await schicken('firing', teile, still ? 'still' : undefined);
		if (!r.gescheitert && weiss_bescheid()) {
			await als_gemeldet(zeilen_von(teile));
			// Das Ende meldet Alertmanager selbst.
			if (!hoerbar) await als_entwarnt(zeilen_von(alarme));
		}
	}
	if (behobene.length > 0 && !r.gescheitert) {
		if (!alarme.some(brennt)) {
			const davor = r;
			r = await schicken('resolved', behobene);
			if (!r.gescheitert && !r.vermerkt && weiss_bescheid()) await als_gemeldet(zeilen_von(behobene));
			r = { ...r, zugestellt: Math.max(r.zugestellt, davor.zugestellt), ersatz: r.ersatz || davor.ersatz };
		}
		if (!r.gescheitert && weiss_bescheid()) await als_entwarnt(zeilen_von(behobene));
	}
	if (!r.gescheitert && weiss_bescheid()) await ende_selbst_sagen(zeilen_von(aufgeschoben), 'behoben');
	if (gesagt.length > 0) melden();
	// Der Absender soll es noch einmal versuchen. Was schon hinaus ist, kommt dabei nicht doppelt.
	if (fehler) throw fehler;
	// Hat der Absender aufgelegt, weiß er nichts davon und versucht es gleich wieder.
	if (!signal?.aborted) for (const k of gesagt) draussen.delete(k);
	/*
	 * War niemand zu erreichen, ist es Sache von Alertmanager, es noch einmal zu
	 * versuchen, nicht des Takts: Sonst käme es doppelt. Das geht aber nur, solange
	 * Vink ihn abgleicht. Wer abgewiesen wird, hält an dem fest, was er vorher
	 * wusste: Was noch nie angenommen wurde, meldet er auch nicht als vorbei, und
	 * was endet und wieder beginnt, gar nicht. Allen anderen sagt Vink deshalb
	 * „angenommen“ und versucht es selbst weiter (Takt). Nur bei einer bloßen
	 * Erinnerung ändert sich nichts.
	 */
	return { ...r, selbst: r.gescheitert && !abweisbar, alarme: e.alerts.length };
}

/* ------------------------------------------------------------------ */
/* Voller Stand eines Absenders                                        */
/* ------------------------------------------------------------------ */

export const HOECHSTENS_ALARME = 500;

export type GemeldeterAlarm = {
	labels: Record<string, string>;
	annotations: Record<string, string>;
	startsAt: string | null;
	generatorURL: string | null;
};

const TEXTE = (x: unknown, was: string, i: number): Record<string, string> => {
	if (x === undefined || x === null) return {};
	if (typeof x !== 'object' || Array.isArray(x)) throw new EingabeFehler(`Alarm ${i + 1}: „${was}“ bitte als Objekt.`);
	const aus: Record<string, string> = {};
	for (const [k, v] of Object.entries(x)) {
		if (!['string', 'number', 'boolean'].includes(typeof v)) throw new EingabeFehler(`Alarm ${i + 1}: „${was}.${k}“ bitte als Text.`);
		aus[speicherbar(k)] = speicherbar(String(v).slice(0, 4000));
	}
	return aus;
};

/** Prüft den Körper von `PUT /api/v1/alarme`. Doppelte (gleiche Labels) zählen einmal. */
export function stand_lesen(koerper: unknown): GemeldeterAlarm[] {
	const liste = (koerper as { alarme?: unknown } | null)?.alarme;
	if (!Array.isArray(liste)) throw new EingabeFehler('Bitte ein JSON-Objekt mit „alarme“ (Liste) senden.');
	if (liste.length > HOECHSTENS_ALARME) throw new EingabeFehler(`Höchstens ${HOECHSTENS_ALARME} Alarme auf einmal.`, 413);
	const aus = new Map<string, GemeldeterAlarm>();
	liste.forEach((roh: unknown, i) => {
		if (!roh || typeof roh !== 'object') throw new EingabeFehler(`Alarm ${i + 1} ist kein Objekt.`);
		const a = roh as Record<string, unknown>;
		const labels = TEXTE(a.labels, 'labels', i);
		if (!labels.alertname?.trim()) throw new EingabeFehler(`Alarm ${i + 1}: „labels.alertname“ fehlt.`);
		if (a.startsAt !== undefined && a.startsAt !== null && (typeof a.startsAt !== 'string' || Number.isNaN(Date.parse(a.startsAt)))) {
			throw new EingabeFehler(`Alarm ${i + 1}: „startsAt“ bitte als ISO-Zeitpunkt.`);
		}
		aus.set(fingerabdruck_bilden('', labels), {
			labels,
			annotations: TEXTE(a.annotations, 'annotations', i),
			startsAt: (a.startsAt as string | undefined) ?? null,
			generatorURL: typeof a.generatorURL === 'string' && a.generatorURL ? speicherbar(a.generatorURL) : null
		});
	});
	return [...aus.values()];
}

/** So schreibt Alertmanager „noch nicht“. */
const NIE = '0001-01-01T00:00:00Z';
const zeitpunkt_text = (d: Date | null) => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : NIE);

/** Eine Zeile so, wie Alertmanager sie schickte. Steht darin Unsinn, kommt trotzdem ein Alarm heraus. */
const als_am = (z: Alarm, status: AmAlarm['status']): AmAlarm => ({
	status,
	labels: { alertname: z.name, ...texte(z.labels) },
	annotations: texte(z.annotationen),
	startsAt: zeitpunkt_text(z.beginn),
	endsAt: status === 'resolved' ? zeitpunkt_text(z.ende) : NIE,
	generatorURL: z.quelle ?? undefined,
	fingerprint: z.fingerabdruck
});

/** Eine Gruppe in seinem Format, auch für den Ersatzweg. */
function als_eingang(name: string, zeilen: Alarm[], status: AmEingang['status']): AmEingang {
	const alerts = zeilen.map((z) => als_am(z, status));
	return {
		version: '4',
		groupKey: `{}:{alertname="${name}"}`,
		truncatedAlerts: 0,
		status,
		receiver: 'vink',
		groupLabels: { alertname: name },
		commonLabels: gemeinsam(alerts.map((a) => a.labels)),
		commonAnnotations: gemeinsam(alerts.map((a) => a.annotations)),
		externalURL: '',
		alerts
	};
}

/** Der ganze Stand eines Absenders: Neues eintragen, Fehlendes beenden, beides melden. */
export async function stand_uebernehmen(absender: string, alarme: GemeldeterAlarm[]) {
	const { ergebnis, fehler, gemeldet } = await herein(async () => ({ ...(await stand_eintragen(absender, alarme)), gemeldet: arten_melden(await offene_arten(absender)) }));
	await gemeldet;
	if (fehler) throw fehler;
	return ergebnis;
}

async function stand_eintragen(absender: string, alarme: GemeldeterAlarm[]) {
	zaehlen('eingang');
	const jetzt = new Date();
	const offen = new Map(
		(
			await db
				.select()
				.from(alarm)
				.where(and(eq(alarm.zustand, 'feuert'), eq(alarm.absender, absender)))
		)
			// Was mit demselben Schlüssel über den Webhook kam (Grafana), steht in keinem Stand und endet auch nicht damit.
			.filter((z) => z.fingerabdruck === fingerabdruck_bilden(absender, texte(z.labels)))
			.map((z) => [z.fingerabdruck, z])
	);
	const gesehen = new Set<string>();
	let neu = 0;
	let fehler: Error | undefined;
	for (const a of alarme) {
		if (ignoriert(a.labels.alertname)) continue;
		const fp = fingerabdruck_bilden(absender, a.labels);
		gesehen.add(fp);
		const da = offen.get(fp);
		try {
			// Ein laufender Alarm behält seinen Beginn; in der Zukunft beginnt nichts.
			const gewuenscht = a.startsAt ? new Date(a.startsAt) : jetzt;
			const beginn = da?.beginn ?? (gewuenscht > jetzt ? jetzt : gewuenscht);
			await eintragen(
				{ status: 'firing', labels: a.labels, annotations: a.annotations, startsAt: beginn.toISOString(), endsAt: '', generatorURL: a.generatorURL ?? undefined, fingerprint: '' },
				absender
			);
			if (!da) neu++;
		} catch (f) {
			// Einer, der sich nicht eintragen lässt, hält die anderen nicht auf. Die App erfährt es und schickt ihren Stand wieder.
			console.error(`[eingang] ${a.labels.alertname} lässt sich nicht eintragen:`, (f as Error).message);
			fehler ??= f as Error;
		}
	}

	// Schon jetzt: Antwortet Alertmanager nicht, dauert das Folgende.
	if (neu > 0) melden();
	// Vor dem Beenden: Ist die Stummschaltung eben abgelaufen, war der Alarm zuletzt laut, und sein Ende gehört dazu.
	await stumm_nachziehen();
	const weg = [...offen.values()].filter((z) => !gesehen.has(z.fingerabdruck));
	const vorbei = weg.length
		? await db
				.update(alarm)
				// War er stumm, bleibt auch das Ende still, wie bei Alertmanager.
				.set({ zustand: 'behoben', ende: jetzt, unterdrueckt: false, entwarnungOffen: sql`not ${alarm.unterdrueckt}`, stillGeendet: sql`${alarm.unterdrueckt}` })
				.where(
					and(
						inArray(
							alarm.id,
							weg.map((z) => z.id)
						),
						eq(alarm.zustand, 'feuert')
					)
				)
				.returning({ id: alarm.id })
		: [];

	if (vorbei.length > 0) melden();
	await schluessel_noch_da(absender);
	return { ergebnis: { feuernd: gesehen.size, neu, behoben: vorbei.length }, fehler };
}

/* ------------------------------------------------------------------ */
/* Was Vink selbst melden muss                                         */
/* ------------------------------------------------------------------ */

/** Vorbei, und Vink muss es noch sagen: dass er vorbei ist, und wenn niemand von ihm weiß, davor ihn selbst. */
const VORBEI_UNGESAGT = and(eq(alarm.zustand, 'behoben'), eq(alarm.entwarnungOffen, true));

/** Arten, zu denen noch etwas zu sagen ist, Kritisches zuerst. `kritisch`: Es geht noch als Alarm hinaus. */
const offene_arten = async (absender?: string): Promise<(Art & { kritisch: boolean })[]> =>
	db
		.select({ absender: alarm.absender, name: alarm.name, kritisch: sql<boolean>`bool_or(${alarm.schwere} = 'critical' and ${alarm.gemeldetAm} is null)` })
		.from(alarm)
		.where(and(absender ? eq(alarm.absender, absender) : undefined, or(VORBEI_UNGESAGT, and(eq(alarm.zustand, 'feuert'), eq(alarm.unterdrueckt, false), isNull(alarm.gemeldetAm), am_weg() ? undefined : await selbst_betreut()))))
		.groupBy(alarm.absender, alarm.name)
		.orderBy(desc(sql`bool_or(${alarm.schwere} = 'critical')`), sql`min(${alarm.id})`);

const misslungen = (art: Art, f: Error) => console.error(`[melden] ${art.name} gescheitert:`, f.message);

/** Jede Art für sich: Scheitert eine, gehen die anderen trotzdem hinaus. */
async function arten_melden(arten: (Art & { kritisch?: boolean })[], nachholen = false) {
	const ausgang = await Promise.allSettled(arten.map((art) => anstehen([stichwort(art)], art.kritisch === true, () => art_melden(art, nachholen))));
	ausgang.forEach((a, i) => a.status === 'rejected' && misslungen(arten[i], a.reason));
	if (ausgang.some((a) => a.status === 'fulfilled' && a.value)) melden();
	const erster = ausgang.find((a) => a.status === 'rejected');
	if (erster) throw erster.reason;
}

/**
 * Bringt eine Art auf den Stand. Zuerst geht als Alarm hinaus, was noch nie
 * gemeldet wurde, auch wenn es schon vorbei ist, zusammen mit allem, was davon
 * gerade feuert: Auf dem Handy steht nur diese eine Mitteilung. Danach „Behoben“,
 * wenn davon nichts mehr feuert. Erreicht der Alarm niemanden, wartet „Behoben“ mit.
 *
 * Feuert etwas über einen verbundenen Alertmanager, meldet es der: Abgewiesen
 * versucht er es wieder. Ist es inzwischen vorbei, schickt er es nicht noch einmal,
 * dann ist es Sache von Vink. Und antwortet er gar nicht, wartet Vink auch nicht auf ihn.
 * Gibt zurück, ob etwas hinausging.
 */
async function art_melden(art: Art, nachholen = false): Promise<boolean> {
	if (geht_selbst(art)) return false;
	const selbst = await selbst_zustaendig(art.absender);
	const zeilen = await db
		.select()
		.from(alarm)
		.where(and(eq(alarm.absender, art.absender), eq(alarm.name, art.name), or(VORBEI_UNGESAGT, eq(alarm.zustand, 'feuert'))))
		.orderBy(alarm.beginn, alarm.id);
	const feuert = zeilen.filter((z) => z.zustand === 'feuert');
	const laut = feuert.filter((z) => !z.unterdrueckt && (selbst || (z.gemeldetAm === null ? am_weg() : z.meldungen > 0)));
	const vorbei = zeilen.filter((z) => z.zustand === 'behoben');
	/** Derselbe feuert schon wieder, und gemeldet ist das noch nicht. */
	const wieder = (z: Alarm) => feuert.find((x) => x.fingerabdruck === z.fingerabdruck && !laut.includes(x));
	// Dann wartet sein „Behoben“, bis auch das gemeldet oder vorbei ist. Und solange es niemand belegt, sagt Vink es auch nicht.
	const wirklich_vorbei = vorbei.filter((z) => !wieder(z) && !unbelegt(z));

	/** Vergessen wird es erst am Schluss: Hieß es „Vorbei: …“, findet das „Behoben“ danach hier, dass sein Ende schon gesagt ist. */
	const gesagt: string[] = [];
	/** Sagt es und vermerkt es. `false`: Es erreicht gerade niemanden. */
	async function sagen(status: AmEingang['status'], welche: Alarm[], vermerken: (schon?: boolean) => Promise<unknown>): Promise<boolean> {
		// Von mehreren Malen desselben Alarms das letzte, es spricht für alle.
		const letzte = [...new Map(welche.map((z) => [z.fingerabdruck, z])).values()];
		const e = als_eingang(art.name, letzte, status);
		const teile = letzte.map((z, i) => ({ a: e.alerts[i], z }));
		const k = kennung(teile);
		if (noch_nicht(k, nachholen)) return false;
		const { gescheitert, vermerkt } = await zustellen(e, art.absender, teile, JSON.stringify(e), 'laut', true);
		if (gescheitert) return false;
		await vermerken(vermerkt);
		gesagt.push(k);
		return true;
	}

	// Ist er inzwischen stumm, will davon gerade niemand hören, auch nicht vom vorigen Mal.
	const nie = [...vorbei.filter((z) => !wieder(z)?.unterdrueckt), ...laut].filter((z) => z.gemeldetAm === null);
	// Zuerst, wer sein Ende sagt: Scheitert danach etwas, ist er noch nicht als gemeldet vermerkt, und der Takt holt beides nach.
	if (nie.length > 0 && !(await sagen('firing', zeilen.filter((z) => nie.includes(z) || laut.includes(z)), async () => (selbst || (await ende_selbst_sagen(nie)), await als_gemeldet(nie))))) return false;
	const entwarnen = async (schon?: boolean) => {
		// Alertmanager hält zwei Male kurz hintereinander für eins. Beginnt der nächste gleich, muss Vink wissen, dass vom vorigen nichts mehr dasteht (alarme.ts › `steht_noch`).
		if (!selbst && !schon) await als_gemeldet(wirklich_vorbei);
		await als_entwarnt(wirklich_vorbei);
	};
	if (laut.length > 0) await als_entwarnt(wirklich_vorbei);
	else if (wirklich_vorbei.length > 0) await sagen('resolved', wirklich_vorbei, entwarnen);
	for (const k of gesagt) draussen.delete(k);
	return gesagt.length > 0;
}

/** Was vor dem Melden kommt, darf es nicht verhindern. */
const danach_trotzdem = (was: string, tun: Promise<unknown>) => tun.catch((f) => console.error(`[${was}] gescheitert:`, (f as Error).message));

async function takten(nachholen: boolean) {
	return herein(async () => {
		await danach_trotzdem('stumm', stumm_nachziehen());
		await danach_trotzdem('zurechtruecken', zurechtruecken());
		schlangen_wecken();
		return { gemeldet: arten_melden(await offene_arten(), nachholen) };
	});
}

/** „Stumm“ nachziehen und melden, was danach wieder laut ist. Jede Minute auch, was bisher niemanden erreicht hat (`nachholen`). */
export async function takt({ nachholen = false } = {}) {
	await (await takten(nachholen)).gemeldet;
}

/** Dasselbe nach einer Aktion. Wer etwas getippt hat, wartet nicht darauf, bis der Push-Dienst antwortet. */
export async function takt_anstossen() {
	(await takten(false)).gemeldet.catch(() => undefined);
}
