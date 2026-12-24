/**
 * Stummschalten. Ist Alertmanager verbunden, liegen die Schaltungen dort
 * und gelten auch für seine anderen Empfänger. Sonst führt Vink sie
 * selbst (Tabelle `stummschaltung`), mit derselben Bedeutung.
 */
import { eq, gt } from 'drizzle-orm';
import { normale_schwere } from '#lib/schwere';
import { passt, type Abgleicher } from '#lib/wartung';
import { ist_uuid } from '#lib/uuid';
import { am_ablage, am_verbunden, type Stummschaltung } from './alertmanager';
import { db } from './db';
import { stummschaltung } from './db/schema';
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
	liste: async () =>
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
	if (!ist_uuid(id)) throw new Error('Ungültige Kennung.');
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

const ausser_schwere = (m: Abgleicher) => m.name === 'severity' && m.isEqual === false;

/**
 * Trifft eine laufende Schaltung diese Labels? „Außer Kritischem“ nennt nur die
 * Schreibweisen, die es beim Anlegen gab. Kommt währenddessen eine neue dazu
 * („CRITICAL“), bleibt der Alarm trotzdem laut.
 */
export const stumm_durch = (labels: Record<string, string>, laufend: Stummschaltung[]) =>
	laufend.some((s) => passt(s.matchers, labels) && passt(s.matchers.filter(ausser_schwere), { severity: normale_schwere(labels.severity) }));

const abgleicher_text = (m: Abgleicher[]) => JSON.stringify(m.map((a) => [a.name, a.value, a.isRegex, a.isEqual ?? true].join('\n')).sort());
const fast_gleich = (x: string, y: string) => Math.abs(Date.parse(x) - Date.parse(y)) < 10_000;

/**
 * Legt eine Schaltung an und gibt ihre Kennung zurück. Gibt es seit eben genau
 * diese schon, etwa weil zwei zugleich getippt haben, genügt die: Von zweien
 * höbe „Rückgängig“ nur eine auf, und es bliebe still.
 */
export function stummschalten(s: {
	abgleicher: Abgleicher[];
	/** Beginn, Vorgabe jetzt. In der Zukunft: geplante Wartung (Zustand `pending`). */
	ab?: Date;
	bis: Date;
	von: string;
	kommentar: string;
}): Promise<string> {
	return der_reihe_nach(async () => {
		const neu = {
			matchers: s.abgleicher.map((a) => ({ ...a, isEqual: a.isEqual ?? true })),
			startsAt: (s.ab ?? new Date()).toISOString(),
			endsAt: s.bis.toISOString(),
			createdBy: s.von,
			comment: s.kommentar
		};
		const da = (await stummschaltungen()).find(
			(x) => x.status.state !== 'expired' && x.comment === neu.comment && fast_gleich(x.startsAt, neu.startsAt) && fast_gleich(x.endsAt, neu.endsAt) && abgleicher_text(x.matchers) === abgleicher_text(neu.matchers)
		);
		return da?.id ?? (await ablage()).sichern(neu);
	});
}

let zuletzt: Promise<unknown> = Promise.resolve();
/**
 * Verlängern heißt lesen und zurückschreiben. Eins nach dem anderen: Sonst
 * zählt von zwei schnellen Tipps auf „+1 Std.“ nur einer, oder was jemand
 * dazwischen aufhebt, ist wieder da.
 */
function der_reihe_nach<T>(f: () => Promise<T>): Promise<T> {
	const dran = zuletzt.then(f);
	zuletzt = dran.catch(() => undefined);
	return dran;
}

/** Beim Verlängern vergibt Alertmanager eine neue Kennung. Wer noch die alte in der Hand hat, meint dieselbe Schaltung. */
const nachfolger = new Map<string, string>();
const heutige = (id: string): string => (nachfolger.has(id) ? heutige(nachfolger.get(id)!) : id);

export function aufheben(id: string): Promise<void> {
	return der_reihe_nach(async () => {
		const jetzige = heutige(pruefen(id));
		await (await ablage()).aufheben(jetzige);
		if (gemerkt) gemerkt.liste = gemerkt.liste.filter((s) => s.id !== jetzige);
	});
}

/**
 * Verlängert um `ms`, gerechnet vom bisherigen Ende (oder von jetzt, wenn
 * das schon vorbei ist). Alertmanager ersetzt eine laufende Schaltung
 * dabei womöglich durch eine neue mit neuer Kennung; die gibt es zurück.
 */
export function verlaengern(id: string, ms: number): Promise<{ id: string; bis: Date }> {
	return der_reihe_nach(async () => {
		const a = await ablage();
		const s = await a.eine(heutige(pruefen(id)));
		const bis = new Date(Math.max(new Date(s.endsAt).getTime(), Date.now()) + ms);
		const neu = await a.sichern({ id: s.id, matchers: s.matchers, startsAt: s.startsAt, endsAt: bis.toISOString(), createdBy: s.createdBy, comment: s.comment });
		if (neu !== s.id) nachfolger.set(s.id, neu);
		return { id: neu, bis };
	});
}

/**
 * Rückgängig nach dem Aufheben: dieselben Abgleicher als neue Schaltung
 * ab jetzt bis `bis`. Aufheben setzt das Ende auf den Zeitpunkt des
 * Aufhebens, das alte Ende bringt deshalb der Aufrufer mit (die Seite
 * kannte es). Die Abgleicher kommen aus der aufgehobenen Schaltung, die
 * noch eine Weile stehen bleibt.
 */
export async function wiederherstellen(id: string, bis: Date, ab?: Date): Promise<string> {
	const jetzt = Date.now();
	if (!(bis.getTime() > jetzt + 60_000) || bis.getTime() > jetzt + 40 * 86400_000) {
		throw new Error('Ende liegt nicht in einem sinnvollen Bereich.');
	}
	const s = await (await ablage()).eine(pruefen(id));
	// Eine geplante Wartung, die noch nicht begonnen hat, beginnt wieder zur alten Zeit.
	const beginn = ab && ab.getTime() > jetzt ? ab : undefined;
	return stummschalten({ abgleicher: s.matchers, ab: beginn, bis, von: s.createdBy, kommentar: s.comment });
}

/** Einen Alarm stummschalten, nur diesen oder alle seiner Art. */
export function alarm_stummschalten(
	a: { name: string; labels: Record<string, string> },
	umfang: 'dieser' | 'alle',
	bis: Date,
	von: string
): Promise<string> {
	const abgleicher: Abgleicher[] =
		umfang === 'alle'
			? [{ name: 'alertname', value: a.name, isRegex: false }]
			: Object.entries(a.labels).map(([name, value]) => ({ name, value, isRegex: false }));
	return stummschalten({ abgleicher, bis, von, kommentar: umfang === 'alle' ? `Vink: alle ${a.name}` : `Vink: ${a.name}` });
}
