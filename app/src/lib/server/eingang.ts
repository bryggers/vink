/**
 * Alarme annehmen und melden. Es gibt zwei Wege hinein:
 *
 * - **Webhook** (`POST /eingang`), wie Alertmanager und Grafana ihn
 *   schicken. Der Absender bündelt und entscheidet, wann er sich meldet;
 *   jeder Aufruf wird eine Mitteilung.
 * - **Voller Stand** (`PUT /api/v1/alarme`) für Apps und Skripte: Sie
 *   schicken, was gerade gilt, und Vink meldet nur, was neu oder vorbei ist.
 *
 * Der Ersatzweg: Ist kein Gerät für Mitteilungen angemeldet, oder sind
 * alle gescheitert, die den Alarm wollten, geht der Eingang unverändert
 * an einen Webhook (Einstellungen › Quellen › Ersatzweg). So geht vor der
 * ersten Anmeldung kein Alarm verloren, und ein kaputter Push-Weg fällt
 * nicht ins Leere.
 */
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { UEBERNAHME_AM } from '$app/env/private';
import { ist_uuid } from '#lib/uuid';
import { abrufen, mit_geduld } from './abruf';
import { ALERTMANAGER, als_gemeldet, eintragen, fingerabdruck_bilden, ignoriert, selbst_betreut, stumm_nachziehen, zahl_aktiv } from './alarme';
import { am_verbunden } from './alertmanager';
import { schluessel_da, verstummen } from './api_schluessel';
import { db } from './db';
import { alarm, meldung, type Alarm } from './db/schema';
import { EingabeFehler } from './fehler';
import { melden } from './live';
import { zaehlen } from './metriken';
import { batterie_zusaetze } from './pleje';
import { an_alle, geraete_zahl, ruhe_merken } from './push';
import { laufende_oder_gemerkte, stumm_durch } from './stummschaltungen';
import { gemeinsam, marke, speicherbar, text_bauen, type AmAlarm, type AmEingang } from './text';
import { ersatz_name, zugang } from './verbindungen';

/**
 * Eins nach dem anderen: Der Takt und zwei gleichzeitige Meldungen
 * desselben Absenders sähen sonst beide denselben noch nicht gemeldeten
 * Alarm und schickten ihn doppelt.
 */
let kette: Promise<unknown> = Promise.resolve();
function nacheinander<T>(f: () => Promise<T>): Promise<T> {
	const p = kette.then(f, f);
	kette = p.catch(() => undefined);
	return p;
}

/** `null`: Es ist keiner eingerichtet. */
async function ersatz(roh: string): Promise<boolean | null> {
	const z = await zugang('ersatz');
	if (!z) return null;
	try {
		await mit_geduld(z.url, 8000, (ms) => abrufen(z, '', { method: 'POST', headers: { 'content-type': 'application/json' }, body: roh, ms }));
		return true;
	} catch (fehler) {
		console.error(`[ersatz] ${ersatz_name()} nicht erreicht:`, (fehler as Error).message);
		zaehlen('ersatz_fehler');
		return false;
	}
}

/**
 * Was jemand haben wollte und was bei niemandem ankam, weder auf einem Gerät
 * noch über den Ersatzweg. Es kommt wieder dran: Bei einem Webhook versucht es
 * der Absender noch einmal (503), sonst der Takt. Alle Versuche teilen sich
 * eine Zeile im Verlauf. Im Speicher genügt: Nach einem Neustart gibt es
 * höchstens eine Zeile mehr.
 */
const fehlschlaege = new Map<string, { versuche: number; wieder_ab: number; meldung: number }>();
/** Dieselbe Mitteilung ist: dieselben Alarme im selben Zustand. */
const kennung = (status: AmEingang['status'], ids: number[]) => `${status} ${[...ids].sort((a, b) => a - b).join()}`;
const MINUTE = 60_000;
/** Gleich beim nächsten Takt, dann nach einer Minute, drei, sieben, höchstens zehn: Eine Störung soll nicht alles andere aufhalten. */
const pause = (versuche: number) => Math.min(2 ** (versuche - 1) - 1, 10) * MINUTE - 5000;
/** Länger wartet auch der Push-Dienst nicht auf ein Gerät (push.ts). */
const VERJAEHRT_MS = 12 * 60 * MINUTE;
/** Nur der Zeitgeber versucht es noch einmal. Wer gerade etwas stummschaltet oder seinen Stand schickt, wartet nicht darauf. */
function noch_nicht(status: AmEingang['status'], ids: number[], nachholen: boolean) {
	const f = fehlschlaege.get(kennung(status, ids));
	return f !== undefined && (!nachholen || f.wieder_ab > Date.now());
}

/**
 * Schon zugestellt, aber noch nicht überall abgehakt: Der Absender hatte
 * mittendrin aufgelegt, oder die Datenbank ließ sich nicht schreiben. Kommt
 * genau diese Mitteilung in den nächsten Minuten wieder, ist sie erledigt.
 */
const draussen = new Map<string, { um: number; ergebnis: Zustellung }>();
const DRAUSSEN_MS = 10 * MINUTE;
const abhaken = (status: AmEingang['status'], ids: number[]) => void draussen.delete(kennung(status, ids));

/** Für Tests. */
export function fehlschlaege_vergessen() {
	fehlschlaege.clear();
	draussen.clear();
	entwarnungen = [];
}

type Zustellung = {
	zugestellt: number;
	ersatz: boolean;
	still: boolean;
	stumm: boolean;
	/** Niemand war zu erreichen, obwohl es jemand haben wollte. */
	gescheitert: boolean;
};

/** Feuert von dieser Alarmart noch etwas, das in der Mitteilung nicht vorkommt? Dann bleibt dessen Mitteilung liegen, im Zweifel auch. */
async function feuert_daneben(absender: string, name: string, ids: number[]): Promise<true | undefined> {
	const weitere = await db
		.select({ id: alarm.id })
		.from(alarm)
		.where(and(eq(alarm.zustand, 'feuert'), eq(alarm.absender, absender), eq(alarm.name, name), notInArray(alarm.id, ids)))
		.limit(1)
		.catch(() => [null]);
	return weitere.length > 0 || undefined;
}

/** Schickt eine Gruppe an die Geräte, notfalls über den Ersatzweg, und schreibt es auf. */
async function zustellen(e: AmEingang, absender: string, ids: number[], roh: string, weg: 'laut' | 'still' | 'stumm' = 'laut'): Promise<Zustellung> {
	const schon = weg === 'laut' ? draussen.get(kennung(e.status, ids)) : undefined;
	if (schon && Date.now() - schon.um < DRAUSSEN_MS) return schon.ergebnis;
	// Steht in Pleje, welche Zelle ein Gerät braucht, kommt das gleich mit. Darauf wartet ein Alarm höchstens anderthalb Sekunden.
	const t = text_bauen(e, weg === 'laut' && e.status === 'firing' ? await batterie_zusaetze(e.alerts, 1500) : []);
	const aktiv = await zahl_aktiv();
	// Ein einzelner Alarm öffnet direkt seine Seite, mehrere die Übersicht.
	const pfad = ids.length === 1 ? `/alarm/${ids[0]}` : t.entwarnung ? '/verlauf' : '/aktiv';
	const bisher = fehlschlaege.get(kennung(e.status, ids));

	// Vor dem Verschicken: Weder ein Licht noch „Alles ruhig“ auf einer offenen Seite soll warten, bis der Push-Dienst geantwortet hat. Und nicht bei jedem Versuch wieder blinken.
	if (weg === 'laut' && !bisher) {
		melden();
		melden({
			art: 'mitteilung',
			daten: { art: t.entwarnung ? 'entwarnung' : 'alarm', name: t.name, titel: t.titel, text: t.text, schwere: t.schwere, feuernd: t.feuernd, behoben: t.behoben, alarm_ids: ids }
		});
	}

	let zugestellt = 0;
	let ersatz_genommen = false;
	let gescheitert = false;
	let in_ruhe: string[] = [];
	if (weg !== 'laut') {
		// nichts melden, nur aufschreiben
	} else if ((await geraete_zahl()) === 0) {
		const r = await ersatz(roh);
		ersatz_genommen = r === true;
		gescheitert = r === false;
	} else {
		const r = await an_alle(
			{ titel: t.titel, text: t.text, pfad, marke: marke(e, absender === ALERTMANAGER ? '' : absender), aktiv: aktiv.laut, schwere: t.entwarnung ? 'behoben' : t.schwere, daneben: await feuert_daneben(absender, t.name, ids) },
			{ kritisch: t.schwere === 'critical', entwarnung: t.entwarnung }
		);
		zugestellt = r.zugestellt;
		if (r.gewollt > 0 && r.zugestellt === 0) {
			console.warn(`[eingang] Kein Gerät erreicht, nehme den Ersatzweg (${ersatz_name()}).`);
			ersatz_genommen = (await ersatz(roh)) === true;
			gescheitert = !ersatz_genommen;
		}
		in_ruhe = r.in_ruhe;
	}
	const ergebnis = { zugestellt, ersatz: ersatz_genommen, still: weg === 'still', stumm: weg === 'stumm', gescheitert };
	if (weg === 'laut' && !gescheitert) {
		for (const [k, d] of draussen) if (Date.now() - d.um > DRAUSSEN_MS) draussen.delete(k);
		draussen.set(kennung(e.status, ids), { um: Date.now(), ergebnis });
	}
	// Beim nächsten Versuch zählte es sonst noch einmal.
	if (!gescheitert) await ruhe_merken(in_ruhe);

	const zeile = {
		status: e.status,
		gruppe: e.groupKey.slice(0, 500),
		name: t.name,
		schwere: t.entwarnung ? 'behoben' : t.schwere,
		titel: t.titel,
		text: t.text,
		anzahl: e.alerts.length,
		zugestellt,
		ersatz: ersatz_genommen,
		still: weg === 'still',
		stumm: weg === 'stumm'
	};
	if (bisher) await db.update(meldung).set({ ...zeile, empfangenAm: new Date() }).where(eq(meldung.id, bisher.meldung));
	const nr = bisher?.meldung ?? (await db.insert(meldung).values(zeile).returning({ id: meldung.id }))[0].id;
	fehlschlaege.delete(kennung(e.status, ids));
	if (gescheitert) {
		const versuche = (bisher?.versuche ?? 0) + 1;
		const jetzt = Date.now();
		for (const [k, f] of fehlschlaege) if (jetzt - f.wieder_ab > VERJAEHRT_MS) fehlschlaege.delete(k);
		fehlschlaege.set(kennung(e.status, ids), { versuche, wieder_ab: jetzt + pause(versuche), meldung: nr });
	}
	console.log(
		`[eingang] ${e.status} ${t.name}: ${t.feuernd} feuernd, ${t.behoben} behoben → ` +
			(weg === 'still' ? 'still übernommen' : weg === 'stumm' ? 'stummgeschaltet' : ersatz_genommen ? ersatz_name() : gescheitert ? 'niemand erreicht, später noch einmal' : `${zugestellt} Gerät(e)`)
	);
	return ergebnis;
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

/** Schickt ihn Alertmanager selbst? Dessen Webhook trägt Fassung 4, Grafana schreibt 1. */
export const absender_von = (e: AmEingang, sonst: string) => (e.version === '4' ? ALERTMANAGER : sonst);

/** `signal`: ob der Absender noch zuhört. */
export function webhook_annehmen(eingang: AmEingang, roh: string, sonst: string, signal?: AbortSignal) {
	const absender = absender_von(eingang, sonst);
	return nacheinander(async () => {
		// Dauerte es so lange, dass Alertmanager aufgelegt hat, versucht er es von selbst wieder. Beides zu melden, wäre doppelt.
		if (signal?.aborted && absender === ALERTMANAGER) throw new Error('Alertmanager hat inzwischen aufgelegt.');
		return webhook(eingang, roh, absender, signal);
	});
}

async function webhook(eingang: AmEingang, roh: string, absender: string, signal?: AbortSignal) {
	zaehlen('eingang');
	const alerts = eingang.alerts.filter((a) => !ignoriert(a.labels.alertname));
	if (alerts.length === 0) return { zugestellt: 0, ersatz: false, still: false, stumm: false, gescheitert: false, selbst: false, alarme: 0 };
	const e = { ...eingang, alerts };

	const uebernahme = absender === ALERTMANAGER && (await nur_uebernahme(e));
	const ids: number[] = [];
	for (const a of alerts) ids.push(await eintragen(a, absender));

	/*
	 * Läuft der Alarm nicht über einen verbundenen Alertmanager, kennt der
	 * Absender die Stummschaltungen nicht. Dann sortiert Vink selbst aus:
	 * was stumm ist, auch wenn es endet, und Entwarnungen zu Alarmen, die
	 * nie gemeldet wurden. Weiß Vink gerade von keiner Schaltung, meldet es
	 * lieber einmal zu viel.
	 */
	let laut = alerts.map((a, i) => ({ a, id: ids[i] }));
	/** Weiß der Absender danach noch, was Vink weiß, wenn es ihn abweist? */
	let abweisbar = true;
	if (absender !== ALERTMANAGER || !(await am_verbunden())) {
		const laufend = await laufende_oder_gemerkte();
		await stumm_nachziehen(laufend);
		const gemeldet = new Map(
			(await db.select({ id: alarm.id, am: alarm.gemeldetAm }).from(alarm).where(inArray(alarm.id, ids))).map((z) => [z.id, z.am])
		);
		laut = laut.filter(({ a, id }) => !stumm_durch(a.labels, laufend ?? []) && (a.status === 'firing' || gemeldet.get(id)));
		abweisbar = laut.every(({ a, id }) => a.status === 'firing' && gemeldet.get(id));
	}
	// Alertmanager meldet nur, was nicht stumm ist. Der Abgleich merkt das erst in einer Minute.
	else await db.update(alarm).set({ unterdrueckt: false }).where(and(inArray(alarm.id, ids), eq(alarm.unterdrueckt, true)));

	// Hat es eben niemanden erreicht, ist das der zweite Versuch und keine Übernahme.
	const still = uebernahme && !fehlschlaege.has(kennung(e.status, laut.map((x) => x.id)));
	const weg = still ? 'still' : laut.length === 0 ? 'stumm' : 'laut';
	const gruppe = weg === 'laut' ? { ...e, status: laut.some((x) => x.a.status === 'firing') ? ('firing' as const) : ('resolved' as const), alerts: laut.map((x) => x.a) } : e;
	// Unverändert weitergeben, solange nichts aussortiert wurde.
	const koerper = gruppe.alerts.length === eingang.alerts.length ? roh : JSON.stringify(gruppe);
	const r = await zustellen(gruppe, absender, weg === 'laut' ? laut.map((x) => x.id) : ids, koerper, weg);
	/*
	 * War niemand zu erreichen, ist es Sache von Alertmanager, es noch einmal zu
	 * versuchen, nicht des Takts: Sonst käme es doppelt. Das geht aber nur, solange
	 * Vink ihn abgleicht. Wer abgewiesen wird, hält an dem fest, was er vorher
	 * wusste: Was noch nie angenommen wurde, meldet er auch nicht als vorbei, und
	 * was endet und wieder beginnt, gar nicht. Allen anderen sagt Vink deshalb
	 * „angenommen“ und versucht es selbst weiter (Takt). Nur bei einer bloßen
	 * Erinnerung ändert sich nichts.
	 */
	const selbst = r.gescheitert && !abweisbar;
	if (selbst && gruppe.status === 'resolved') entwarnungen.push({ absender, vorbei: await db.select().from(alarm).where(inArray(alarm.id, laut.map((x) => x.id))) });
	else if (weg !== 'stumm' && !selbst) await als_gemeldet(laut.map((x) => x.id), r.gescheitert ? 0 : 1);
	if (absender !== ALERTMANAGER) await schluessel_noch_da(absender);
	// Hat der Absender aufgelegt, weiß er nichts davon und versucht es gleich wieder.
	if (!signal?.aborted) abhaken(gruppe.status, laut.map((x) => x.id));
	melden();
	return { ...r, selbst, alarme: ids.length };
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

const als_am = (z: Alarm): AmAlarm => ({
	status: z.zustand === 'behoben' ? 'resolved' : 'firing',
	labels: z.labels,
	annotations: z.annotationen,
	startsAt: z.beginn.toISOString(),
	endsAt: z.ende?.toISOString() ?? '0001-01-01T00:00:00Z',
	generatorURL: z.quelle ?? undefined,
	fingerprint: z.fingerabdruck
});

/** Eine Gruppe so, wie Alertmanager sie schickte – auch der Ersatzweg bekommt dieses Format. */
function als_eingang(name: string, zeilen: Alarm[]): AmEingang {
	const alerts = zeilen.map(als_am);
	return {
		version: '4',
		groupKey: `{}:{alertname="${name}"}`,
		truncatedAlerts: 0,
		status: alerts.some((a) => a.status === 'firing') ? 'firing' : 'resolved',
		receiver: 'vink',
		groupLabels: { alertname: name },
		commonLabels: gemeinsam(alerts.map((a) => a.labels)),
		commonAnnotations: gemeinsam(alerts.map((a) => a.annotations)),
		externalURL: '',
		alerts
	};
}

/** Der ganze Stand eines Absenders: Neues eintragen, Fehlendes beenden, beides melden. */
export function stand_uebernehmen(absender: string, alarme: GemeldeterAlarm[]) {
	return nacheinander(async () => {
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
				.filter((z) => z.fingerabdruck === fingerabdruck_bilden(absender, z.labels))
				.map((z) => [z.fingerabdruck, z])
		);
		const gesehen = new Set<string>();
		let neu = 0;
		for (const a of alarme) {
			if (ignoriert(a.labels.alertname)) continue;
			const fp = fingerabdruck_bilden(absender, a.labels);
			gesehen.add(fp);
			const da = offen.get(fp);
			// Ein laufender Alarm behält seinen Beginn; in der Zukunft beginnt nichts.
			const gewuenscht = a.startsAt ? new Date(a.startsAt) : jetzt;
			const beginn = da?.beginn ?? (gewuenscht > jetzt ? jetzt : gewuenscht);
			const id = await eintragen(
				{ status: 'firing', labels: a.labels, annotations: a.annotations, startsAt: beginn.toISOString(), endsAt: '', generatorURL: a.generatorURL ?? undefined, fingerprint: '' },
				absender
			);
			if (da) continue;
			neu++;
			// Kommt ein behobener mit demselben Beginn wieder, ist das trotzdem eine Neuigkeit.
			await db.update(alarm).set({ gemeldetAm: null }).where(eq(alarm.id, id));
		}

		const weg = [...offen.values()].filter((z) => !gesehen.has(z.fingerabdruck));
		const vorbei = weg.length
			? await db
					.update(alarm)
					.set({ zustand: 'behoben', ende: jetzt, unterdrueckt: false })
					.where(
						inArray(
							alarm.id,
							weg.map((z) => z.id)
						)
					)
					.returning()
			: [];

		await stumm_nachziehen();
		const erreichbar = await offene_melden(absender);
		// War er stumm, bleibt auch das Ende still, wie bei Alertmanager.
		const war_stumm = new Set(weg.filter((z) => z.unterdrueckt).map((z) => z.id));
		await entwarnen(absender, vorbei.filter((z) => !war_stumm.has(z.id)), erreichbar);
		await schluessel_noch_da(absender);
		if (neu || vorbei.length) melden();
		return { feuernd: gesehen.size, neu, behoben: vorbei.length };
	});
}

const feuernd_laut = (absender: string, name: string) =>
	db
		.select()
		.from(alarm)
		.where(and(eq(alarm.absender, absender), eq(alarm.name, name), eq(alarm.zustand, 'feuert'), eq(alarm.unterdrueckt, false)))
		.orderBy(alarm.id);

/**
 * Meldet, was feuert und noch nie gemeldet wurde – Neues, was bisher
 * stummgeschaltet war und es jetzt nicht mehr ist, und was beim letzten Mal
 * niemanden erreicht hat. Je Absender und Name eine Mitteilung mit allem, was
 * davon gerade feuert.
 *
 * Erreicht eine niemanden, warten die übrigen auf den nächsten Takt: Bei einer
 * Störung kostet jeder Versuch viele Sekunden, und dahinter wartet alles
 * andere. Damit eine einzelne, die nie durchkommt, die anderen nicht jedes Mal
 * aufhält, ist zuerst dran, was noch keinen Versuch hatte, davon das
 * Kritische. Gibt zurück, ob alles seinen Weg fand.
 */
async function offene_melden(absender?: string, nachholen = false): Promise<boolean> {
	const offen = await db
		.select({
			absender: alarm.absender,
			name: alarm.name,
			ids: sql<string>`string_agg(${alarm.id}::text, ',' order by ${alarm.id})`,
			kritisch: sql<boolean>`bool_or(${alarm.schwere} = 'critical')`
		})
		.from(alarm)
		.where(and(eq(alarm.zustand, 'feuert'), eq(alarm.unterdrueckt, false), absender ? eq(alarm.absender, absender) : await selbst_betreut()))
		.groupBy(alarm.absender, alarm.name)
		.having(sql`bool_or(${alarm.gemeldetAm} is null)`);
	const rang = (g: (typeof offen)[number]) => (fehlschlaege.has(`firing ${g.ids}`) ? 2 : 0) + (g.kritisch ? 0 : 1);
	for (const g of offen.sort((x, y) => rang(x) - rang(y))) {
		const zeilen = await feuernd_laut(g.absender, g.name);
		const ids = zeilen.map((z) => z.id);
		// Hat ihn eben jemand von Hand beendet, wäre das hier eine Entwarnung für nichts.
		if (ids.length === 0 || noch_nicht('firing', ids, nachholen)) continue;
		const e = als_eingang(g.name, zeilen);
		if ((await zustellen(e, g.absender, ids, JSON.stringify(e))).gescheitert) return false;
		await als_gemeldet(zeilen.filter((z) => z.gemeldetAm === null).map((z) => z.id));
		abhaken('firing', ids);
		// Auf dem Handy steht je Art nur das Letzte: Eine Entwarnung von vorher käme jetzt zu spät.
		entwarnungen = entwarnungen.map((x) => (x.absender === g.absender ? { ...x, vorbei: x.vorbei.filter((z) => z.name !== g.name) } : x)).filter((x) => x.vorbei.length > 0);
	}
	return true;
}

/** Entwarnungen, die niemanden erreicht haben und um die sich Vink selbst kümmert. Die Alarme sind vorbei, dass es noch jemand wissen will, steht nur hier. */
let entwarnungen: { absender: string; vorbei: Alarm[] }[] = [];

/**
 * Entwarnung, sobald von einer Art nichts mehr feuert – nur für das, was auch
 * gemeldet war. Ist gerade niemand zu erreichen, hebt es sie auf. Gibt zurück,
 * ob jemand zu erreichen war.
 */
async function entwarnen(absender: string, vorbei: Alarm[], erreichbar: boolean): Promise<boolean> {
	const gruppen = new Map<string, Alarm[]>();
	for (const z of vorbei) if (z.gemeldetAm) gruppen.set(z.name, [...(gruppen.get(z.name) ?? []), z]);
	for (const [name, zeilen] of gruppen) {
		const feuert = await feuernd_laut(absender, name);
		// Weiß davon noch niemand, steht auf dem Handy das vorige Mal. Endet auch dieses, bevor es jemand erfährt, ist die Entwarnung noch fällig.
		if (feuert.length > 0 && feuert.every((z) => z.gemeldetAm === null)) entwarnungen.push({ absender, vorbei: zeilen });
		if (feuert.length > 0) continue;
		const ids = zeilen.map((z) => z.id);
		if (erreichbar && !noch_nicht('resolved', ids, true)) {
			const e = als_eingang(name, zeilen);
			erreichbar = !(await zustellen(e, absender, ids, JSON.stringify(e))).gescheitert;
			abhaken('resolved', ids);
			if (erreichbar) continue;
		}
		entwarnungen.push({ absender, vorbei: zeilen });
	}
	return erreichbar;
}

/** „Stumm“ nachziehen und melden, was danach wieder laut ist. Jede Minute auch, was bisher niemanden erreicht hat (`nachholen`). */
export function takt({ nachholen = false } = {}) {
	return nacheinander(async () => {
		await stumm_nachziehen();
		let erreichbar = await offene_melden(undefined, nachholen);
		if (!nachholen) return;
		const offen = entwarnungen.filter((x) => x.vorbei[0].ende!.getTime() > Date.now() - VERJAEHRT_MS);
		entwarnungen = [];
		try {
			for (; offen.length; offen.shift()) erreichbar = await entwarnen(offen[0].absender, offen[0].vorbei, erreichbar);
		} finally {
			// Stolpert dabei die Datenbank, bleiben sie für die nächste Minute.
			entwarnungen.push(...offen);
		}
	});
}
