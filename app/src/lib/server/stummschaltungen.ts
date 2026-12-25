/**
 * Stummschalten. Ist Alertmanager verbunden, liegen die Schaltungen dort
 * und gelten auch für seine anderen Empfänger. Sonst führt Vink sie
 * selbst (Tabelle `stummschaltung`), mit derselben Bedeutung.
 */
import { eq, gt } from 'drizzle-orm';
import { normale_schwere } from '#lib/schwere';
import { passt, type Abgleicher } from '#lib/wartung';
import { ist_uuid } from '#lib/uuid';
import { AbrufFehler, NichtErreicht } from './abruf';
import { am_ablage, am_verbunden, type Stummschaltung } from './alertmanager';
import { db } from './db';
import { alarm, stummschaltung } from './db/schema';
import { EingabeFehler } from './fehler';
import { bei_wechsel } from './verbindungen';

export type { Stummschaltung } from './alertmanager';
export type { Abgleicher } from '#lib/wartung';
export { passt } from '#lib/wartung';

type Ablage = typeof am_ablage;

/** So lange bleiben abgelaufene stehen, damit „Rückgängig“ geht. */
const BEHALTEN_MS = 5 * 86400_000;

function lesen(z: typeof stummschaltung.$inferSelect, jetzt = Date.now()): Stummschaltung {
	return {
		id: z.id,
		matchers: z.abgleicher,
		startsAt: z.beginn.toISOString(),
		endsAt: z.ende.toISOString(),
		updatedAt: z.geaendertAm.toISOString(),
		createdBy: z.von,
		comment: z.kommentar,
		status: { state: z.ende.getTime() <= jetzt ? 'expired' : z.beginn.getTime() > jetzt ? 'pending' : 'active' }
	};
}

const eigene_ablage: Ablage = {
	liste: async (): Promise<Stummschaltung[]> =>
		(
			await db
				.select()
				.from(stummschaltung)
				.where(gt(stummschaltung.ende, new Date(Date.now() - BEHALTEN_MS)))
		).map((z) => lesen(z)),
	eine: async (id) => {
		const [z] = await db.select().from(stummschaltung).where(eq(stummschaltung.id, id));
		if (!z) throw new Error('Diese Stummschaltung gibt es nicht (mehr).');
		return lesen(z);
	},
	sichern: async (s) => {
		const werte = {
			abgleicher: s.matchers,
			beginn: new Date(s.startsAt),
			ende: new Date(s.endsAt),
			von: s.createdBy,
			kommentar: s.comment,
			geaendertAm: new Date()
		};
		if (s.id) {
			const [z] = await db.update(stummschaltung).set(werte).where(eq(stummschaltung.id, s.id)).returning({ id: stummschaltung.id });
			if (z) return z.id;
		}
		const [z] = await db.insert(stummschaltung).values(werte).returning({ id: stummschaltung.id });
		return z.id;
	},
	aufheben: async (id) => {
		const jetzt = new Date();
		const [z] = await db.select().from(stummschaltung).where(eq(stummschaltung.id, id));
		if (!z || z.ende <= jetzt) return;
		await db
			.update(stummschaltung)
			.set({ ende: jetzt, geaendertAm: jetzt, ...(z.beginn > jetzt ? { beginn: jetzt } : {}) })
			.where(eq(stummschaltung.id, id));
	}
};

const ablage = async (): Promise<Ablage> => ((await am_verbunden()) ? am_ablage : eigene_ablage);

const pruefen = (id: string) => {
	if (!ist_uuid(id)) throw new EingabeFehler('Ungültige Kennung.');
	return id;
};

/** Was Vink zuletzt gelesen hat, und wann das noch stimmte. */
let gemerkt: { am: number; liste: Stummschaltung[] } | null = null;
/** Seit wann Vink nichts über die Schaltungen weiß, etwa nach einem Neustart ohne Alertmanager. */
let ratlos_seit: number | null = null;
bei_wechsel(() => (gemerkt = ratlos_seit = null));
/** Älteres taugt nicht als Ersatz: Seitdem kann jemand etwas aufgehoben haben. */
const FRISCH_MS = 5 * 60_000;

export async function stummschaltungen(): Promise<Stummschaltung[]> {
	const liste = await (await ablage()).liste();
	gemerkt = { am: Date.now(), liste };
	ratlos_seit = null;
	return liste;
}

/** Nur die gerade laufenden. */
export async function laufende(): Promise<Stummschaltung[]> {
	return (await stummschaltungen()).filter((s) => s.status.state === 'active');
}

/**
 * Die laufenden, auch wenn Alertmanager gerade nicht antwortet: Dann gilt, was
 * Vink eben noch gelesen hat, jede Schaltung bis zu ihrem Ende. Sonst bliebe
 * stumm, was längst wieder laut sein sollte. Der Takt fragt jede Minute, so
 * trägt das auch durch einen langen Ausfall. `null`: Vink weiß es gerade nicht.
 * Weiß es das nach fünf Minuten immer noch nicht, gilt keine mehr: lieber
 * einmal zu viel.
 */
export async function laufende_oder_gemerkte(): Promise<Stummschaltung[] | null> {
	try {
		return await laufende();
	} catch (f) {
		console.error('[stumm] nicht lesbar, es gilt der Stand von vorhin:', (f as Error).message);
		const jetzt = Date.now();
		if (!gemerkt || jetzt - gemerkt.am > FRISCH_MS) {
			gemerkt = null;
			ratlos_seit ??= jetzt;
			return jetzt - ratlos_seit > FRISCH_MS ? [] : null;
		}
		gemerkt.am = jetzt;
		return gemerkt.liste.filter((s) => Date.parse(s.startsAt) <= jetzt && Date.parse(s.endsAt) > jetzt);
	}
}

/** Ob es geschehen ist, weiß niemand. */
export class Unklar extends EingabeFehler {
	constructor() {
		super('Alertmanager antwortet nicht. Ob es geklappt hat, ist unklar.', 503);
	}
}

/**
 * Ändert etwas in der Ablage. Kommt keine Antwort, sieht es einen Moment später
 * in der Liste nach, denn Alertmanager speichert, bevor er antwortet. Steht es
 * auch dort nicht, beweist das nichts: Vielleicht ist er noch dabei.
 */
async function sicher_aendern<T>(tun: () => Promise<T>, da: (liste: Stummschaltung[]) => T | undefined): Promise<T> {
	try {
		return await tun();
	} catch (f) {
		// Ein klares Nein ist eins, und wo keiner abnahm, kam auch nichts an.
		if (!(f instanceof AbrufFehler) || f instanceof NichtErreicht || (f.status >= 300 && f.status < 500)) throw f;
		await new Promise((weiter) => setTimeout(weiter, 700));
		const doch = da(await (await ablage()).liste(2000).catch(() => []));
		if (doch === undefined) throw new Unklar();
		return doch;
	}
}

const ausser_schwere = (m: Abgleicher) => m.name === 'severity' && m.isEqual === false;

/**
 * Trifft eine laufende Schaltung diese Labels? „Außer Kritischem“ nennt nur die
 * Schreibweisen, die es beim Anlegen gab. Kommt währenddessen eine neue dazu
 * („CRITICAL“), bleibt der Alarm trotzdem laut.
 */
export const stumm_durch = (labels: Record<string, string>, laufend: Stummschaltung[]) =>
	laufend.some((s) => passt(s.matchers, labels) && passt(s.matchers.filter(ausser_schwere), { severity: normale_schwere(labels.severity) }));

const abgleicher_text = (m: Abgleicher[]) => JSON.stringify(m.map((a) => [a.name, a.value, a.isRegex, a.isEqual ?? true].join('\n')).sort());
/** Uhren und Wege: So genau trifft niemand denselben Moment. */
const ETWA_MS = 10_000;

type NeueSchaltung = {
	abgleicher: Abgleicher[];
	/** Beginn, Vorgabe jetzt. In der Zukunft: geplante Wartung (Zustand `pending`). */
	ab?: Date;
	bis: Date;
	von: string;
	kommentar: string;
	/** Endet eine laufende später, soll trotzdem diese hier gelten. */
	genau?: boolean;
};
/** `neu`: Es hat sich etwas geändert. Nur dann gibt es etwas zurückzunehmen. `bis`: So lange gilt sie. */
export type Geschaltet = { id: string; bis: Date; neu: boolean };

/**
 * Schaltet stumm. Läuft genau diese Schaltung schon mindestens so lange, etwa
 * weil zwei zugleich tippen, ändert sich nichts. `noch` prüft unmittelbar davor,
 * ob der Auftrag noch gilt, und wirft sonst.
 */
export function stummschalten(s: NeueSchaltung, noch?: () => Promise<void>): Promise<Geschaltet> {
	return der_reihe_nach(async () => {
		const ab = s.ab ?? new Date();
		const genuegt = (x: Stummschaltung) => {
			const laenger = Date.parse(x.endsAt) - s.bis.getTime();
			return (
				x.status.state !== 'expired' &&
				x.comment === s.kommentar &&
				abgleicher_text(x.matchers) === abgleicher_text(s.abgleicher) &&
				Date.parse(x.startsAt) < ab.getTime() + ETWA_MS &&
				laenger > -ETWA_MS &&
				(!s.genau || laenger < ETWA_MS)
			);
		};
		const liste = await stummschaltungen();
		await noch?.();
		const da = liste.find(genuegt);
		if (da) return { id: da.id, bis: new Date(da.endsAt), neu: false };
		const id = await sicher_aendern(
			async () =>
				(await ablage()).sichern({
					matchers: s.abgleicher.map((a) => ({ ...a, isEqual: a.isEqual ?? true })),
					startsAt: ab.toISOString(),
					endsAt: s.bis.toISOString(),
					createdBy: s.von,
					comment: s.kommentar
				}),
			(l) => l.find(genuegt)?.id
		);
		return { id, bis: s.bis, neu: true };
	});
}

let zuletzt: Promise<unknown> = Promise.resolve();
/**
 * Eins nach dem anderen: Jede Änderung liest erst, was gerade gilt. Täten das
 * zwei zugleich, wäre wieder da, was jemand dazwischen aufhebt.
 */
function der_reihe_nach<T>(f: () => Promise<T>): Promise<T> {
	const dran = zuletzt.then(f);
	zuletzt = dran.catch(() => undefined);
	return dran;
}

/** `undefined`: Es gibt sie nicht mehr. Alertmanager vergibt beim Ändern eine neue Kennung, die alte ist dann vorbei. */
const laufende_eine = async (id: string) => (await stummschaltungen()).find((s) => s.id === pruefen(id) && s.status.state !== 'expired');

/**
 * Hebt auf. `false`: Da lief sie schon nicht mehr. Mit `bis`, für „Rückgängig“,
 * nur, wenn sie noch genau so gilt, wie man sie selbst gesetzt hat: Was jemand
 * inzwischen daran geändert hat, gehört ihm.
 */
export function aufheben(id: string, bis?: Date): Promise<boolean> {
	return der_reihe_nach(async () => {
		const s = await laufende_eine(id);
		if (!s || (bis && !(Math.abs(Date.parse(s.endsAt) - bis.getTime()) <= 1000))) return false;
		await sicher_aendern(
			async () => {
				await (await ablage()).aufheben(id);
				return true;
			},
			(l) => l.some((x) => x.id === id && x.status.state === 'expired') || undefined
		);
		if (gemerkt) gemerkt.liste = gemerkt.liste.filter((x) => x.id !== id);
		return true;
	});
}

/** Verlängert bis `bis` und sagt, bis wann sie danach gilt. Kommt derselbe Auftrag zweimal, ändert der zweite nichts. `null`: Es gibt sie nicht mehr. */
export function verlaengern(id: string, bis: Date): Promise<Date | null> {
	return der_reihe_nach(async () => {
		const s = await laufende_eine(id);
		if (!s) return null;
		const ende = new Date(s.endsAt);
		if (ende >= bis) return ende;
		await sicher_aendern(
			async () => (await ablage()).sichern({ id, matchers: s.matchers, startsAt: s.startsAt, endsAt: bis.toISOString(), createdBy: s.createdBy, comment: s.comment }),
			(l) => l.find((x) => x.comment === s.comment && abgleicher_text(x.matchers) === abgleicher_text(s.matchers) && Date.parse(x.endsAt) === bis.getTime())?.id
		);
		return bis;
	});
}

/** Was von Hand gesetzt wird, endet in absehbarer Zeit. */
export function ende_pruefen(bis: Date) {
	const ms = bis.getTime() - Date.now();
	if (!(ms > 60_000) || ms > 40 * 86400_000) throw new EingabeFehler('Das Ende liegt nicht in einem sinnvollen Bereich.');
}

/**
 * Rückgängig nach dem Aufheben: dieselben Abgleicher als neue Schaltung
 * ab jetzt bis `bis`. Aufheben setzt das Ende auf den Zeitpunkt des
 * Aufhebens, das alte Ende bringt deshalb der Aufrufer mit (die Seite
 * kannte es). Die Abgleicher kommen aus der aufgehobenen Schaltung, die
 * noch eine Weile stehen bleibt.
 */
export async function wiederherstellen(id: string, bis: Date, ab?: Date): Promise<Geschaltet> {
	ende_pruefen(bis);
	const s = await (await ablage()).eine(pruefen(id));
	// Eine geplante Wartung, die noch nicht begonnen hat, beginnt wieder zur alten Zeit.
	const beginn = ab && ab.getTime() > Date.now() ? ab : undefined;
	return stummschalten({ abgleicher: s.matchers, ab: beginn, bis, von: s.createdBy, kommentar: s.comment });
}

/**
 * Für `noch`: Genau dieser Alarm feuert. War der Auftrag lange unterwegs,
 * brennt es vielleicht schon ein neues Mal, und davon weiß der, der getippt
 * hat, noch nichts.
 */
export const feuert_noch = (id: number) => async () => {
	const [heute] = await db.select({ zustand: alarm.zustand }).from(alarm).where(eq(alarm.id, id));
	if (heute?.zustand !== 'feuert') throw new EingabeFehler('Dieser Alarm ist schon behoben.', 409);
};

/** Einen Alarm stummschalten, nur diesen oder alle seiner Art. Mit `id` nur, solange er feuert. */
export function alarm_stummschalten(a: { id?: number; name: string; labels: Record<string, string> }, umfang: 'dieser' | 'alle', bis: Date, von: string): Promise<Geschaltet> {
	const abgleicher: Abgleicher[] =
		umfang === 'alle' ? [{ name: 'alertname', value: a.name, isRegex: false }] : Object.entries(a.labels).map(([name, value]) => ({ name, value, isRegex: false }));
	return stummschalten({ abgleicher, bis, von, kommentar: umfang === 'alle' ? `Vink: alle ${a.name}` : `Vink: ${a.name}` }, a.id === undefined ? undefined : feuert_noch(a.id));
}
