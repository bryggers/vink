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
import { am_ablage, am_schweigt, am_verbunden, type Stummschaltung } from './alertmanager';
import { db } from './db';
import { stummschaltung } from './db/schema';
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
		if (!z) throw new Error('Diese Stummschaltung gibt es nicht mehr.');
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

/** Was Vink zuletzt gelesen hat, mit welchem Abruf, und wann das noch stimmte. */
let gemerkt: { nr: number; am: number; liste: Stummschaltung[] } | null = null;
/** Zählt Abrufe und Änderungen. Wonach jemand vor `gilt` fragte, das ist überholt: Seitdem hat jemand etwas geändert oder später gefragt. */
let begonnen = 0;
let gilt = 0;
const geaendert = () => void (gilt = ++begonnen);
/** Seit wann Vink nichts über die Schaltungen weiß, etwa nach einem Neustart ohne Alertmanager. */
let ratlos_seit: number | null = null;
bei_wechsel(() => {
	gemerkt = ratlos_seit = null;
	offen.clear();
	geaendert();
});
/** Älteres taugt nicht als Ersatz: Seitdem kann jemand etwas aufgehoben haben. */
const FRISCH_MS = 5 * 60_000;

/** Alle, die es gibt. Nie eine Liste von vor der letzten Änderung: Was jemand eben aufhob, wäre darin noch stumm. */
export async function stummschaltungen(): Promise<Stummschaltung[]> {
	for (let versuch = 0; versuch < 5; versuch++) {
		const nr = ++begonnen;
		const liste = await (await ablage()).liste();
		if (nr >= gilt) {
			gilt = nr;
			gemerkt = { nr, am: Date.now(), liste };
			ratlos_seit = null;
			return liste;
		}
		if (gemerkt && gemerkt.nr >= gilt) return gemerkt.liste;
	}
	throw new Error('Die Stummschaltungen ändern sich gerade.');
}

/** Nur die gerade laufenden. */
export async function laufende(): Promise<Stummschaltung[]> {
	return (await stummschaltungen()).filter((s) => s.status.state === 'active');
}

/**
 * Die laufenden, auch wenn Alertmanager gerade nicht antwortet: Dann gilt, was
 * Vink eben noch gelesen hat, jede Schaltung bis zu ihrem Ende. Sonst bliebe
 * stumm, was längst wieder laut sein sollte. Der Takt fragt jede Minute, so
 * trägt das auch durch einen langen Ausfall. Schwieg er eben, fragt Vink ihn hier
 * nicht noch einmal: Darauf warteten auch die Alarme aller anderen Quellen, und dass
 * er wieder da ist, merkt der Abgleich. `null`: Vink weiß es gerade nicht.
 * Weiß es das nach fünf Minuten immer noch nicht, gilt keine mehr: lieber
 * einmal zu viel.
 */
export async function laufende_oder_gemerkte(): Promise<Stummschaltung[] | null> {
	try {
		if (await am_schweigt()) throw new Error('Alertmanager schwieg eben erst');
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

/** Etwas, von dem niemand weiß, ob es geschehen ist. */
type Offen = {
	/** Ist es eine neue Schaltung: woran man sie erkennt, wenn sie doch noch auftaucht. */
	was: string;
	bis: number;
	/** Inzwischen will sie niemand mehr. */
	hinfaellig: boolean;
	/** Wann Vink noch nachsieht. */
	termine: number[];
};
const offen = new Set<Offen>();
/** Gerechnet ab „unklar“. Taucht es noch später auf, zeigt es der Abgleich jede Minute. */
const NACHSEHEN_MS = [1000, 3000, 10_000, 30_000];

/** Ob es geschehen ist, weiß niemand. */
export class Unklar extends EingabeFehler {
	constructor(private readonly offene: Offen) {
		super('Alertmanager antwortet nicht. Ob es geklappt hat, ist unklar.', 503);
	}
	/** Taucht sie noch auf, hebt Vink sie wieder auf. */
	verwerfen() {
		this.offene.hinfaellig = true;
	}
}

/**
 * Ändert etwas in der Ablage. Kommt keine Antwort, sieht es einen Moment später
 * in der Liste nach, denn Alertmanager speichert, bevor er antwortet. Steht es
 * auch dort nicht, beweist das nichts: Vielleicht ist er noch dabei. Dann sagt es
 * „unklar“, und Vink sieht noch ein paar Mal nach (`nachsehen`).
 */
async function sicher_aendern<T>(tun: () => Promise<T>, da: (liste: Stummschaltung[]) => T | undefined, neue?: Pick<Offen, 'was' | 'bis'>): Promise<T> {
	try {
		return await tun();
	} catch (f) {
		// Ein klares Nein ist eins, und wo keiner abnahm, kam auch nichts an. 408 sagt ein Proxy davor, dem es zu lange dauerte.
		if (!(f instanceof AbrufFehler) || f instanceof NichtErreicht || (f.status >= 300 && f.status < 500 && f.status !== 408)) throw f;
		await new Promise((weiter) => setTimeout(weiter, 700));
		const doch = da(await (await ablage()).liste(2000).catch(() => []));
		if (doch !== undefined) return doch;
		const o: Offen = { was: '', bis: 0, ...neue, hinfaellig: false, termine: NACHSEHEN_MS.map((ms) => Date.now() + ms) };
		offen.add(o);
		throw new Unklar(o);
	} finally {
		geaendert();
	}
}

/**
 * Jede Sekunde (takt.ts). `true`: Es blieb etwas unklar, und es ist Zeit, noch
 * einmal abzugleichen.
 */
export async function nachsehen(): Promise<boolean> {
	const faellig = [...offen].filter((o) => o.termine[0] <= Date.now());
	for (const o of faellig) {
		o.termine.shift();
		if (o.termine.length === 0) offen.delete(o);
	}
	const hinfaellig = faellig.filter((o) => o.hinfaellig);
	const da = hinfaellig.length ? await stummschaltungen().catch(() => []) : [];
	for (const s of da.filter((x) => hinfaellig.some((o) => ist_die(o, x)))) await aufheben(s.id).catch(() => undefined);
	return faellig.length > 0;
}

const ausser_schwere = (m: Abgleicher) => m.name === 'severity' && m.isEqual === false;

/**
 * Trifft eine laufende Schaltung diese Labels? Heißt es darin „außer Kritischem“,
 * gilt das für jede Schreibweise, auch wenn jemand sie von Hand in Alertmanager
 * angelegt hat.
 */
export const stumm_durch = (labels: Record<string, string>, laufend: Stummschaltung[]) =>
	laufend.some((s) => passt(s.matchers, labels) && passt(s.matchers.filter(ausser_schwere), { severity: normale_schwere(labels.severity) }));

/**
 * Bleibt davon etwas stumm, auch wenn diese Schaltungen weg sind? Das zeigt sich
 * an dem, was gerade feuert, und an dem, was sie beim Namen nennen.
 */
export function bleibt_stumm(weg: Stummschaltung[], alle: Stummschaltung[], feuernd: { labels: Record<string, string> }[]): boolean {
	const uebrig = alle.filter((s) => s.status.state === 'active' && !weg.some((w) => w.id === s.id));
	const getroffen = feuernd.filter((a) => weg.some((s) => passt(s.matchers, a.labels))).map((a) => a.labels);
	const genannt = weg.map((s) => Object.fromEntries(s.matchers.filter((m) => !m.isRegex && m.isEqual !== false).map((m) => [m.name, m.value])));
	return [...getroffen, ...genannt].some((l) => stumm_durch(l, uebrig));
}

const abgleicher_text = (m: Abgleicher[]) => JSON.stringify(m.map((a) => [a.name, a.value, a.isRegex, a.isEqual ?? true].join('\n')).sort());
/** Uhren und Wege: So genau trifft niemand denselben Moment. */
const ETWA_MS = 10_000;

/** Daran erkennt man dieselbe Schaltung wieder: was sie trifft und wie sie heißt. */
const was_von = (kommentar: string, abgleicher: Abgleicher[]) => `${kommentar}\n${abgleicher_text(abgleicher)}`;
const ist_die = (o: Pick<Offen, 'was' | 'bis'>, x: Stummschaltung) => x.status.state !== 'expired' && was_von(x.comment, x.matchers) === o.was && Date.parse(x.endsAt) === o.bis;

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
 *
 * Blieb der vorige Auftrag für dasselbe unklar, tritt dieser an seine Stelle, auch
 * wenn der andere erst danach auftaucht. Sonst wären es am Ende zwei, und
 * „Rückgängig“ nähme nur einen zurück.
 */
export function stummschalten(s: NeueSchaltung, noch?: () => Promise<void>): Promise<Geschaltet> {
	return der_reihe_nach(async () => {
		const ab = s.ab ?? new Date();
		const neue = { was: was_von(s.kommentar, s.abgleicher), bis: s.bis.getTime() };
		const genuegt = (x: Stummschaltung) => {
			const laenger = Date.parse(x.endsAt) - neue.bis;
			return (
				x.status.state !== 'expired' &&
				was_von(x.comment, x.matchers) === neue.was &&
				Date.parse(x.startsAt) < ab.getTime() + ETWA_MS &&
				laenger > -ETWA_MS &&
				(!s.genau || laenger < ETWA_MS)
			);
		};
		const liste = await stummschaltungen();
		await noch?.();
		const vorige = [...offen].filter((o) => o.was === neue.was && o.bis !== neue.bis);
		for (const o of vorige) o.hinfaellig = true;
		const davor = liste.find((x) => vorige.some((o) => ist_die(o, x)));
		const da = liste.find((x) => x !== davor && genuegt(x));
		if (da) return { id: da.id, bis: new Date(da.endsAt), neu: false };
		const id = await sicher_aendern(
			async () =>
				(await ablage()).sichern({
					id: davor?.id,
					matchers: s.abgleicher.map((a) => ({ ...a, isEqual: a.isEqual ?? true })),
					startsAt: ab.toISOString(),
					endsAt: s.bis.toISOString(),
					createdBy: s.von,
					comment: s.kommentar
				}),
			(l) => l.find((x) => ist_die(neue, x))?.id,
			neue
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
export function aufheben(id: string, bis?: Date, pruefe?: (s: Stummschaltung) => void): Promise<boolean> {
	return der_reihe_nach(async () => {
		const s = await laufende_eine(id);
		if (!s || (bis && !(Math.abs(Date.parse(s.endsAt) - bis.getTime()) <= 1000))) return false;
		pruefe?.(s);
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
export function ende_pruefen(bis: Date, mindestens_ms = 60_000) {
	const ms = bis.getTime() - Date.now();
	if (!(ms > mindestens_ms) || ms > 40 * 86400_000) throw new EingabeFehler('Das Ende liegt nicht in einem sinnvollen Bereich.');
}

/**
 * Rückgängig nach dem Aufheben: dieselben Abgleicher als neue Schaltung
 * ab jetzt bis `bis`. Aufheben setzt das Ende auf den Zeitpunkt des
 * Aufhebens, das alte Ende bringt deshalb der Aufrufer mit (die Seite
 * kannte es). Die Abgleicher kommen aus der aufgehobenen Schaltung, die
 * noch eine Weile stehen bleibt.
 */
export async function wiederherstellen(id: string, bis: Date, ab?: Date): Promise<Geschaltet> {
	// Auch in der letzten Minute darf die Schaltung bis zum bisherigen Ende zurück.
	ende_pruefen(bis, 0);
	const s = await (await ablage()).eine(pruefen(id));
	// Eine geplante Wartung, die noch nicht begonnen hat, beginnt wieder zur alten Zeit.
	const beginn = ab && ab.getTime() > Date.now() ? ab : undefined;
	return stummschalten({ abgleicher: s.matchers, ab: beginn, bis, von: s.createdBy, kommentar: s.comment });
}
