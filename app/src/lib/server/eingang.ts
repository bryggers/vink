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
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { UEBERNAHME_AM } from '$app/env/private';
import { abrufen } from './abruf';
import { ALERTMANAGER, als_gemeldet, eintragen, fingerabdruck_bilden, ignoriert, selbst_betreut, stumm_nachziehen, zahl_aktiv } from './alarme';
import { am_verbunden } from './alertmanager';
import { db } from './db';
import { alarm, meldung, type Alarm } from './db/schema';
import { EingabeFehler } from './fehler';
import { melden } from './live';
import { zaehlen } from './metriken';
import { batterie_zusaetze } from './pleje';
import { an_alle, geraete_zahl } from './push';
import { laufende, stumm_durch } from './stummschaltungen';
import { gemeinsam, marke, text_bauen, type AmAlarm, type AmEingang } from './text';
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

async function ersatz(roh: string): Promise<boolean> {
	const z = await zugang('ersatz');
	if (!z) return false;
	try {
		await abrufen(z, '', { method: 'POST', headers: { 'content-type': 'application/json' }, body: roh });
		return true;
	} catch (fehler) {
		console.error(`[ersatz] ${ersatz_name()} nicht erreicht:`, (fehler as Error).message);
		zaehlen('ersatz_fehler');
		return false;
	}
}

/** Lassen sich die Stummschaltungen nicht lesen, meldet Vink lieber einmal zu viel. */
const stumm_nachziehen_wenn_moeglich = () =>
	stumm_nachziehen().catch((f) => console.error('[stumm] nicht lesbar, melde trotzdem:', (f as Error).message));

/** Schickt eine Gruppe an die Geräte, notfalls über den Ersatzweg, und schreibt es auf. */
async function zustellen(e: AmEingang, ids: number[], roh: string, weg: 'laut' | 'still' | 'stumm' = 'laut') {
	// Steht in Pleje, welche Zelle ein Gerät braucht, kommt das gleich mit. Darauf wartet ein Alarm höchstens anderthalb Sekunden.
	const t = text_bauen(e, weg === 'laut' && e.status === 'firing' ? await batterie_zusaetze(e.alerts, 1500) : []);
	const aktiv = await zahl_aktiv();
	const kritisch = t.schwere === 'critical' && !t.entwarnung;
	// Ein einzelner Alarm öffnet direkt seine Seite, mehrere die Übersicht.
	const pfad = ids.length === 1 ? `/alarm/${ids[0]}` : t.entwarnung ? '/verlauf' : '/aktiv';

	// Vor dem Verschicken: Ein Licht soll nicht warten, bis der Push-Dienst geantwortet hat.
	if (weg === 'laut') {
		melden({
			art: 'mitteilung',
			daten: { art: t.entwarnung ? 'entwarnung' : 'alarm', name: t.name, titel: t.titel, text: t.text, schwere: t.schwere, feuernd: t.feuernd, behoben: t.behoben, alarm_ids: ids }
		});
	}

	let zugestellt = 0;
	let ersatz_genommen = false;
	if (weg !== 'laut') {
		// nichts melden, nur aufschreiben
	} else if ((await geraete_zahl()) === 0) {
		ersatz_genommen = await ersatz(roh);
	} else {
		const r = await an_alle(
			{ titel: t.titel, text: t.text, pfad, marke: marke(e), aktiv: aktiv.laut, schwere: t.entwarnung ? 'behoben' : t.schwere },
			{ kritisch, entwarnung: t.entwarnung }
		);
		zugestellt = r.zugestellt;
		if (r.gewollt > 0 && r.zugestellt === 0) {
			console.warn(`[eingang] Kein Gerät erreicht, nehme den Ersatzweg (${ersatz_name()}).`);
			ersatz_genommen = await ersatz(roh);
		}
	}

	await db.insert(meldung).values({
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
	});
	console.log(
		`[eingang] ${e.status} ${t.name}: ${t.feuernd} feuernd, ${t.behoben} behoben → ` +
			(weg === 'still' ? 'still übernommen' : weg === 'stumm' ? 'stummgeschaltet' : ersatz_genommen ? ersatz_name() : `${zugestellt} Gerät(e)`)
	);
	return { zugestellt, ersatz: ersatz_genommen, still: weg === 'still', stumm: weg === 'stumm' };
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

export function webhook_annehmen(eingang: AmEingang, roh: string, sonst: string) {
	return nacheinander(() => webhook(eingang, roh, absender_von(eingang, sonst)));
}

async function webhook(eingang: AmEingang, roh: string, absender: string) {
	zaehlen('eingang');
	const alerts = eingang.alerts.filter((a) => !ignoriert(a.labels.alertname));
	if (alerts.length === 0) return { zugestellt: 0, ersatz: false, still: false, stumm: false, alarme: 0 };
	const e = { ...eingang, alerts };

	const still = absender === ALERTMANAGER && (await nur_uebernahme(e));
	const ids: number[] = [];
	for (const a of alerts) ids.push(await eintragen(a, absender));

	/*
	 * Läuft der Alarm nicht über einen verbundenen Alertmanager, kennt der
	 * Absender die Stummschaltungen nicht. Dann sortiert Vink selbst aus:
	 * was stumm ist, auch wenn es endet, und Entwarnungen zu Alarmen, die
	 * nie gemeldet wurden.
	 */
	let laut = alerts.map((a, i) => ({ a, id: ids[i] }));
	if (absender !== ALERTMANAGER || !(await am_verbunden())) {
		const laufend = await laufende().catch(() => []);
		await stumm_nachziehen_wenn_moeglich();
		const gemeldet = new Map(
			(await db.select({ id: alarm.id, am: alarm.gemeldetAm }).from(alarm).where(inArray(alarm.id, ids))).map((z) => [z.id, z.am])
		);
		laut = laut.filter(({ a, id }) => !stumm_durch(a.labels, laufend) && (a.status === 'firing' || gemeldet.get(id)));
	}

	const weg = still ? 'still' : laut.length === 0 ? 'stumm' : 'laut';
	const gruppe = weg === 'laut' ? { ...e, alerts: laut.map((x) => x.a) } : e;
	// Unverändert weitergeben, solange nichts aussortiert wurde.
	const koerper = gruppe.alerts.length === eingang.alerts.length ? roh : JSON.stringify(gruppe);
	const r = await zustellen(gruppe, weg === 'laut' ? laut.map((x) => x.id) : ids, koerper, weg);
	if (weg !== 'stumm') await als_gemeldet(laut.map((x) => x.id));
	melden();
	return { ...r, alarme: ids.length };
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
		aus[k] = String(v).slice(0, 4000);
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
			generatorURL: typeof a.generatorURL === 'string' && a.generatorURL ? a.generatorURL : null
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
			).map((z) => [z.fingerabdruck, z])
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

		await stumm_nachziehen_wenn_moeglich();
		await offene_melden(absender);
		// War er stumm, bleibt auch das Ende still, wie bei Alertmanager.
		const war_stumm = new Set(weg.filter((z) => z.unterdrueckt).map((z) => z.id));
		await entwarnen(absender, vorbei.filter((z) => !war_stumm.has(z.id)));
		if (neu || vorbei.length) melden();
		return { feuernd: gesehen.size, neu, behoben: vorbei.length };
	});
}

const feuernd_laut = (absender: string, name: string) =>
	db
		.select()
		.from(alarm)
		.where(and(eq(alarm.absender, absender), eq(alarm.name, name), eq(alarm.zustand, 'feuert'), eq(alarm.unterdrueckt, false)));

/**
 * Meldet, was feuert und noch nie gemeldet wurde – Neues, und was bisher
 * stummgeschaltet war und es jetzt nicht mehr ist. Je Absender und Name
 * eine Mitteilung mit allem, was davon gerade feuert.
 */
async function offene_melden(absender?: string) {
	const offen = await db
		.selectDistinct({ absender: alarm.absender, name: alarm.name })
		.from(alarm)
		.where(
			and(
				eq(alarm.zustand, 'feuert'),
				eq(alarm.unterdrueckt, false),
				isNull(alarm.gemeldetAm),
				absender ? eq(alarm.absender, absender) : await selbst_betreut()
			)
		);
	for (const g of offen) {
		const zeilen = await feuernd_laut(g.absender, g.name);
		const e = als_eingang(g.name, zeilen);
		await zustellen(
			e,
			zeilen.map((z) => z.id),
			JSON.stringify(e)
		);
		await als_gemeldet(zeilen.filter((z) => z.gemeldetAm === null).map((z) => z.id));
	}
}

/** Entwarnung, sobald von einer Art nichts mehr feuert – nur für das, was auch gemeldet war. */
async function entwarnen(absender: string, vorbei: Alarm[]) {
	const gruppen = new Map<string, Alarm[]>();
	for (const z of vorbei) if (z.gemeldetAm) gruppen.set(z.name, [...(gruppen.get(z.name) ?? []), z]);
	for (const [name, zeilen] of gruppen) {
		if ((await feuernd_laut(absender, name)).length > 0) continue;
		const e = als_eingang(name, zeilen);
		await zustellen(
			e,
			zeilen.map((z) => z.id),
			JSON.stringify(e)
		);
	}
}

/** Jede Minute: „stumm“ nachziehen und melden, was danach wieder laut ist. */
export function takt() {
	return nacheinander(async () => {
		await stumm_nachziehen_wenn_moeglich();
		await offene_melden();
	});
}
