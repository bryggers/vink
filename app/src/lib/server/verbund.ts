/**
 * Der Verbund (docs/api.md, „Verbund“): Vink und Pleje kennen sich, Home
 * Assistant meldet sich an. Eine Eingabe genügt. Trägt hier jemand Pleje
 * ein, stellt Vink gleich einen Schlüssel für Pleje aus und meldet sich
 * dort an. Umgekehrt nimmt `annehmen()` entgegen, was Pleje oder Home
 * Assistant über `POST /api/v1/verbund` schicken. Styr und Pleje sprechen
 * dasselbe Protokoll.
 *
 * Styr braucht keine eigene Verbindung: Vorrat und Einkaufsliste kommen
 * über Pleje an den Alarm (lib/server/pleje.ts).
 */
import { and, eq } from 'drizzle-orm';
import { EIGENE_ADRESSE } from '$app/env/private';
import { adresse_glatt, link_glatt, pleje_deuten, type PlejeStand } from '#lib/verbund';
import { anfragen } from './abruf';
import { aeltere_loeschen, FESTER, schluessel_anlegen, schluessel_da, schluessel_fuer_loeschen, schluessel_widerrufen, verbund_schluessel_aufraeumen, verbund_sperren, verstummen, type Treffer, type Tx } from './api_schluessel';
import { db } from './db';
import { verbund } from './db/schema';
import { EingabeFehler } from './fehler';
import { instanz_id, VERSION } from './instanz';
import type { Einlass, Welche } from './klopfen';
import { kurzer_satz } from './kurz';
import { trennen as verbindung_trennen, verbinden as verbindung_verbinden, zugang } from './verbindungen';

export type VerbundApp = 'pleje' | 'home_assistant';
export const ist_app = (w: unknown): w is VerbundApp => w === 'pleje' || w === 'home_assistant';

export type PlejeZugang = { url: string; schluessel: string; link: string | null };
type Zeile = typeof verbund.$inferSelect;
type Werte = Partial<Omit<Zeile, 'app' | 'geaendertAm'>>;

const beim_wechsel: (() => void)[] = [];
/** Für Module, die etwas von Pleje zwischenspeichern. */
export function bei_verbund_wechsel(f: () => void) {
	beim_wechsel.push(f);
}

/** Ändert Verbindung und Schlüssel dazu: ganz oder gar nicht, und nie zwei zugleich (api_schluessel.ts › verbund_sperren). */
async function in_einem_zug<T>(f: (tx: Tx) => Promise<T>): Promise<T> {
	const r = await db.transaction(async (tx) => {
		await verbund_sperren(tx);
		return f(tx);
	});
	for (const g of beim_wechsel) g();
	return r;
}

async function zeile(app: VerbundApp, tx: Tx = db): Promise<Zeile | undefined> {
	return (await tx.select().from(verbund).where(eq(verbund.app, app)))[0];
}

async function sichern(app: VerbundApp, werte: Werte, tx: Tx) {
	const neu = { ...werte, geaendertAm: new Date() };
	await tx.insert(verbund).values({ app, ...neu }).onConflictDoUpdate({ target: verbund.app, set: neu });
}

/**
 * Wie `sichern()`, aber nur, wenn noch dieselbe Verbindung dasteht: Während
 * eine Anfrage unterwegs war, kann Pleje sich selbst gemeldet oder jemand
 * getrennt haben. Ohne `schluessel` genügt dieselbe Adresse.
 */
async function ersetzen(alt: { url: string; schluessel?: string }, werte: Werte, tx: Tx): Promise<boolean> {
	const da = await tx
		.update(verbund)
		.set({ ...werte, geaendertAm: new Date() })
		.where(and(eq(verbund.app, 'pleje'), eq(verbund.url, alt.url), alt.schluessel === undefined ? undefined : eq(verbund.schluessel, alt.schluessel)))
		.returning({ app: verbund.app });
	return da.length > 0;
}

/** Gibt zurück, was dastand. */
const loeschen = async (app: VerbundApp, tx: Tx): Promise<Zeile | undefined> => (await tx.delete(verbund).where(eq(verbund.app, app)).returning())[0];

/** Eine andere Instanz als bisher: Der Schlüssel der alten gilt nicht mehr, und was sie gemeldet hat, endet still. */
async function abloesen(alt: Zeile | undefined, neu: { url: string; instanzId: string | null }, tx: Tx, ausser?: string): Promise<string[]> {
	if (!alt?.url) return [];
	const dieselbe = alt.instanzId && neu.instanzId ? alt.instanzId === neu.instanzId : alt.url === neu.url;
	return dieselbe ? [] : schluessel_fuer_loeschen('pleje', tx, ausser);
}

const als_zugang = (z: Zeile | undefined): PlejeZugang | null => (z?.url && z.schluessel ? { url: z.url, schluessel: z.schluessel, link: z.link } : null);
export const pleje_zugang = async (tx: Tx = db) => als_zugang(await zeile('pleje', tx));

export const ha_verbunden = async () => (await zeile('home_assistant')) !== undefined;

/** Eine Anfrage an Pleje. Umleitungen folgt sie nicht, der Schlüssel bleibt beim Ziel. */
export function an_pleje(z: Pick<PlejeZugang, 'url' | 'schluessel'>, methode: 'GET' | 'POST' | 'DELETE', pfad: string, koerper?: unknown, ms = 8000) {
	return anfragen({ url: z.url, token: z.schluessel }, pfad, {
		method: methode,
		headers: { 'content-type': 'application/json' },
		body: koerper === undefined ? undefined : JSON.stringify(koerper),
		ms
	});
}

const wort = (w: unknown) => (typeof w === 'string' && w ? w : null);
/** Ein Kopfzeilenwert: ohne Umbrüche und Sonderzeichen. Sonst wirft `fetch`, und in dessen Fehlertext stünde der Schlüssel. */
const als_schluessel = (w: unknown) => (typeof w === 'string' && /^[\x21-\x7e]{1,1000}$/.test(w) ? w : null);

async function pruefen(z: Pick<PlejeZugang, 'url' | 'schluessel'>): Promise<PlejeStand> {
	try {
		const r = await an_pleje(z, 'GET', '/api/v1/info', undefined, 5000);
		return pleje_deuten(r.status, r.daten);
	} catch (f) {
		console.warn('[verbund] Pleje nicht erreichbar:', (f as Error).message);
		return { stand: 'fehler', fehler: 'Unter dieser Adresse antwortet niemand.' };
	}
}

/** Prüft Adresse und Schlüssel; wirft mit dem Grund, wenn sie nicht passen. */
async function pruefen_noetig(roh: { url: string; schluessel: string }) {
	const url = adresse_glatt(roh.url);
	if (!url) throw new EingabeFehler('Bitte die Adresse von Pleje angeben, etwa https://pleje.example.net.');
	if (!als_schluessel(roh.schluessel)) throw new EingabeFehler('Im Schlüssel stehen Zeichen, die nicht hineingehören. Bitte noch einmal kopieren.');
	const info = await pruefen({ url, schluessel: roh.schluessel });
	if (info.stand !== 'verbunden') throw new EingabeFehler(info.stand === 'fehler' ? info.fehler : 'Das ging nicht.', 422);
	return { url, schluessel: roh.schluessel, info };
}

/* ------------------------------------------------------------------ */
/* Vink meldet sich bei Pleje                                          */
/* ------------------------------------------------------------------ */

/** Die Adresse im Browser: aus der Anfrage, sonst aus der Umgebung. */
const eigener_link = (link?: string | null) => adresse_glatt(link ?? process.env.ORIGIN ?? '');

/** Unter welchen Adressen ein anderer Server Vink erreichen könnte, die wahrscheinlichste zuerst. */
function eigene_adressen(vorschlag: string | null | undefined, link: string | null): string[] {
	const alle = [EIGENE_ADRESSE, vorschlag, link].map((a) => (a ? adresse_glatt(a) : null));
	return [...new Set(alle.filter((a): a is string => a !== null))];
}

/** Wie Vink sich selbst kennt, ohne dass gerade jemand davorsitzt. Daraus folgt, wer nebenan wohnt (klopfen.ts). */
export const bekannte_adressen = () => eigene_adressen(null, eigener_link());

export type Meldung = { gegenseitig: true } | { gegenseitig: false; grund: string };
type Wunsch = {
	/** Unter dieser Adresse erreicht Home Assistant Vink; Pleje vermutlich auch. */
	vorschlag?: string | null;
	/** Unter dieser erreicht Pleje Vink sicher: Dort hat es angeklopft. Dann zählt nur sie. */
	eigene?: string;
	link?: string | null;
	/** Soll Pleje Überfälliges als Alarm hierher melden? Ohne Angabe bleibt es, wie es dort steht. */
	melden?: boolean | null;
};

/**
 * Meldet Vink bei Pleje an und gibt ihm einen eigenen Schlüssel, der nur
 * melden darf. Klappt das nicht, bleibt die Verbindung in der einen
 * Richtung bestehen: Zelltyp und Vorrat stehen auch so am Alarm.
 */
export function bei_pleje_anmelden(o: Wunsch = {}): Promise<Meldung> {
	const dran = zuletzt.then(() => anmelden(o));
	zuletzt = dran.catch(() => undefined);
	return dran;
}

/**
 * Immer nur ein Anmelden zur Zeit: Zwei gäben Pleje je einen Schlüssel und
 * widerriefen einander danach den des anderen. `pleje_annehmen()` wartet hier
 * nicht, wenn Pleje sich selbst meldet. Sonst warteten beide aufeinander.
 */
let zuletzt: Promise<unknown> = Promise.resolve();
/** Was gerade trennt. Trennen wartet auf kein Anmelden, aber ein Anmelden auf das Trennen. */
let trennt: Promise<unknown> = Promise.resolve();

/**
 * Hier hat jemand „Erlauben“ getippt (klopfen.ts). Der Schlüssel vom Klopfen taugt nur zum Verbinden, also ist es wie mit einem
 * geliehenen: Vink meldet sich damit an und bekommt dafür einen eigenen. Geht das nicht, steht danach wieder da, was vorher dastand.
 *
 * Kam Pleje inzwischen auf einem anderen Weg herein, geht es mit dem weiter: Beide tippten zugleich, oder Home Assistant hat vermittelt.
 * Fertig ist es damit nicht immer, vielleicht hält es gerade den Schlüssel, der hier eben endete.
 */
export function einlassen({ eigene, davor, ...z }: Einlass): Promise<Meldung> {
	const dran = zuletzt.then(async (): Promise<Meldung> => {
		const { alt, frei } = await in_einem_zug(async (tx) => {
			const alt = await zeile('pleje', tx);
			const da = als_zugang(alt);
			const frei = !da || da.schluessel === davor;
			if (frei) await sichern('pleje', { ...z, link: link_glatt(z.link), gegenseitig: false, geliehen: true, melden: null }, tx);
			return { alt, frei };
		});
		if (!frei && alt?.gegenseitig && alt.url === z.url) return { gegenseitig: true };
		const m: Meldung = frei ? await anmelden({ eigene }) : { gegenseitig: false, grund: 'Pleje wurde inzwischen anders verbunden.' };
		if (m.gegenseitig) return m;
		const noch_da = and(eq(verbund.app, 'pleje'), eq(verbund.url, z.url), eq(verbund.schluessel, z.schluessel));
		if (frei) await in_einem_zug((tx) => (alt ? tx.update(verbund).set(alt).where(noch_da) : tx.delete(verbund).where(noch_da)));
		const da = await pleje_zugang();
		if (da?.url !== z.url || da.schluessel === davor) return m;
		const n = await anmelden({ eigene });
		if (!n.gegenseitig) await verbund_trennen('pleje', null, da);
		return n;
	});
	zuletzt = dran.catch(() => undefined);
	return dran;
}

/** Verbindung und Schlüssel weg, wenn sie das bei gehaltener Sperre noch dürfen. Gibt zurück, was dastand. Was Pleje gemeldet hat, endet damit still. */
async function wegnehmen(darf: (tx: Tx) => Promise<boolean>): Promise<Zeile | undefined> {
	const r = await in_einem_zug(async (tx) => ((await darf(tx)) ? { alt: await loeschen('pleje', tx), schluessel: await schluessel_fuer_loeschen('pleje', tx) } : null));
	await verstummen(r?.schluessel ?? []);
	return r?.alt;
}

/**
 * Sagt Pleje, dass hier getrennt ist. Dass es nicht antwortet, hält nichts
 * auf. Hatte es sich im selben Moment neu angemeldet, nimmt das Trennen dort
 * auch diese Verbindung mit. Dann gilt ihr Schlüssel nicht mehr, und sie endet
 * auch hier.
 */
async function absagen(z: Pick<PlejeZugang, 'url' | 'schluessel'>) {
	await an_pleje(z, 'DELETE', '/api/v1/verbund/vink', undefined, 5000).catch((f) => console.warn('[verbund] Pleje weiß nichts vom Trennen:', (f as Error).message));
	const da = await pleje_zugang();
	if (da?.url !== z.url || (await pruefen(da)).stand === 'verbunden') return;
	await wegnehmen(async (tx) => (await zeile('pleje', tx))?.schluessel === da.schluessel);
}

async function anmelden(o: Wunsch): Promise<Meldung> {
	const link = eigener_link(o.link);
	const adressen = o.eigene ? [o.eigene] : eigene_adressen(o.vorschlag, link);
	const { vorher, mitgabe } = await in_einem_zug(async (tx) => {
		const vorher = await zeile('pleje', tx);
		return { vorher, mitgabe: als_zugang(vorher) && adressen.length ? await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' }, tx) : null };
	});
	const z = als_zugang(vorher);
	if (!z) return { gegenseitig: false, grund: 'Pleje ist nicht verbunden.' };
	if (!mitgabe) return { gegenseitig: false, grund: 'Vink kennt seine eigene Adresse nicht (ORIGIN oder EIGENE_ADRESSE).' };
	const { id, klartext } = mitgabe;
	// Vermittelt hat Home Assistant, mit seinem Schlüssel: gegen einen eigenen tauschen.
	const geliehen = vorher!.geliehen;
	let grund = 'Pleje erreicht Vink nicht.';
	try {
		for (const url of adressen) {
			const r = await an_pleje(
				z,
				'POST',
				'/api/v1/verbund',
				{
					app: 'vink',
					url,
					schluessel: klartext,
					link,
					brauche_schluessel: geliehen,
					...(typeof o.melden === 'boolean' ? { melden: o.melden } : {})
				},
				12_000
			);
			if (r.ok) {
				const eigener = geliehen ? als_schluessel(r.daten?.schluessel) : null;
				// Der vom Klopfen endet gleich. Ohne einen eigenen aus der Antwort ist es nichts geworden.
				if (o.eigene && geliehen && !eigener) {
					grund = 'Pleje antwortet nicht.';
					break;
				}
				const neu = {
					schluessel: eigener ?? z.schluessel,
					geliehen: geliehen && !eigener,
					link: link_glatt(r.daten?.link) ?? z.link,
					instanzId: wort(r.daten?.instanz_id) ?? vorher!.instanzId,
					gegenseitig: true
				};
				const fertig = await abschliessen(id, z, neu);
				// Erst wenn Pleje vom Trennen weiß, steht fest, was davon übrig ist.
				if (!fertig) await trennt;
				const jetzt = await pleje_zugang();
				if (jetzt?.url !== z.url) {
					grund = jetzt ? 'Pleje hat inzwischen eine andere Adresse.' : 'Pleje wurde inzwischen getrennt.';
					// Dort steht Vink jetzt drin, mit einem Schlüssel, der nicht gilt.
					await absagen({ url: z.url, schluessel: neu.schluessel });
					break;
				}
				// Steht ein anderer Schlüssel da, hat Pleje sich währenddessen selbst gemeldet. Meist gilt er; wenn nicht, der, mit dem es eben ging.
				const gilt = jetzt.schluessel === neu.schluessel || (await pruefen(jetzt)).stand === 'verbunden';
				if (!gilt || !fertig) await in_einem_zug((tx) => ersetzen(jetzt, { ...(gilt ? {} : neu), gegenseitig: fertig }, tx));
				if (fertig) return { gegenseitig: true };
				// Getrennt und schon wieder verbunden: Pleje hält einen Schlüssel, den es nicht mehr gibt. Also noch einmal.
				return anmelden(o);
			}
			// Ein älteres Pleje kennt den Weg nicht oder die App „vink“ nicht.
			if (r.status === 404 || r.status === 405 || r.status === 400) {
				grund = 'Dieses Pleje ist dafür zu alt.';
				break;
			}
			grund = kurzer_satz(r.daten) ?? grund;
			// 422: Unter dieser Adresse kommt Pleje nicht heran, die nächste probieren.
			if (r.status !== 422) break;
		}
	} catch (f) {
		grund = 'Pleje antwortet nicht.';
		console.warn('[verbund] Anmelden bei Pleje gescheitert:', (f as Error).message);
	}
	await schluessel_widerrufen(id);
	return { gegenseitig: false, grund };
}

/** Pleje hat zugesagt. Gibt es den mitgegebenen Schlüssel `id` nicht mehr, hat hier inzwischen jemand getrennt. */
async function abschliessen(id: string, z: PlejeZugang, neu: Werte): Promise<boolean> {
	const abgeloest = await in_einem_zug(async (tx) => {
		if (!(await schluessel_da(id, tx))) return null;
		// Hat Pleje sich währenddessen selbst gemeldet, bleibt sein neuer Schlüssel stehen.
		if (!(await ersetzen(z, neu, tx)) && !(await ersetzen({ url: z.url }, { gegenseitig: true }, tx))) return null;
		return aeltere_loeschen('pleje', id, tx);
	});
	await verstummen(abgeloest ?? []);
	return abgeloest !== null;
}

/**
 * Aus den Einstellungen. Ohne neuen Schlüssel gilt der alte weiter, aber
 * nur für dieselbe Adresse: Sonst bekäme ein vertippter oder fremder
 * Server ihn zu sehen.
 */
export async function pleje_verbinden(eingabe: { url: string; schluessel: string | null; melden: boolean | null }, link: string): Promise<Meldung> {
	const zuvor = await zeile('pleje');
	const alt = als_zugang(zuvor);
	const url = adresse_glatt(eingabe.url);
	const schluessel = eingabe.schluessel ?? (alt && alt.url === url ? alt.schluessel : null);
	if (!schluessel) throw new EingabeFehler(alt ? 'Für eine neue Adresse bitte auch den Schlüssel eingeben.' : 'Bitte den Schlüssel aus Pleje eingeben.');
	const { info, ...z } = await pruefen_noetig({ url: eingabe.url, schluessel });
	const werte = { ...z, link: info.link, instanzId: info.instanz_id, gegenseitig: false, geliehen: !eingabe.schluessel && zuvor!.geliehen, melden: eingabe.melden };
	// Mit dem alten Schlüssel nur, solange er noch der aktuelle ist: Vielleicht hat Pleje inzwischen einen neuen gebracht.
	const abgeloest = await in_einem_zug(async (tx) => {
		const ids = await abloesen(await zeile('pleje', tx), { url: z.url, instanzId: info.instanz_id }, tx);
		if (eingabe.schluessel || !alt) await sichern('pleje', werte, tx);
		else await ersetzen(alt, werte, tx);
		return ids;
	});
	await verstummen(abgeloest);
	console.log(`[verbund] Mit Pleje verbunden (${z.url}).`);
	return bei_pleje_anmelden({ link, melden: eingabe.melden });
}

/* ------------------------------------------------------------------ */
/* Andere melden sich bei Vink                                         */
/* ------------------------------------------------------------------ */

export type Angebot = {
	url: string;
	schluessel: string;
	link: string | null;
	deine_url: string | null;
	/** `schluessel` gehört jemand anderem (Home Assistant vermittelt): bei Pleje gegen einen eigenen tauschen. */
	leihweise: boolean;
	/** Pleje hat sich mit einem geliehenen Schlüssel angemeldet und bekommt in der Antwort einen eigenen. */
	brauche_schluessel: boolean;
	ersetzen: boolean;
	melden: boolean | null;
};

const antwort = async (link: string | null) => ({ app: 'vink' as const, instanz_id: await instanz_id(), version: VERSION, link, ha_pfad: null });

/** Ein Schlüssel, der nur melden darf, ändert höchstens die Verbindung der App, für die Vink ihn ausgestellt hat. */
export function nur_fuer_sich(app: VerbundApp, s: Treffer | null | undefined) {
	if (s && s.bereich !== 'haushalt' && s.fuer !== app) throw new EingabeFehler('Dieser Schlüssel darf nur seine eigene Verbindung ändern.', 403);
}

/**
 * `POST /api/v1/verbund` mit `app: "pleje"`: Pleje meldet sich selbst, oder
 * Home Assistant vermittelt. `mit`: die Kennung des Schlüssels, der anklopft.
 */
export async function pleje_annehmen(a: Angebot, eigene: string, mit?: string) {
	const { info, ...z } = await pruefen_noetig(a);
	const { eigener, abgeloest } = await in_einem_zug(async (tx) => {
		const alt = await zeile('pleje', tx);
		const dieselbe = info.instanz_id !== null && alt?.instanzId === info.instanz_id;
		if (alt?.url && alt.url !== z.url && !dieselbe && !a.ersetzen) {
			throw new EingabeFehler(`Vink ist schon mit einem anderen Pleje verbunden (${alt.url}).`, 409);
		}
		// Wurde währenddessen getrennt, gilt sein Schlüssel nicht mehr. Dann auch nicht wieder verbinden.
		if (mit && mit !== FESTER && !(await schluessel_da(mit, tx))) throw new EingabeFehler('Die Verbindung wurde inzwischen getrennt.', 409);
		const abgeloest = await abloesen(alt, { url: z.url, instanzId: info.instanz_id }, tx, mit);
		await sichern('pleje', { ...z, link: link_glatt(a.link) ?? info.link, instanzId: info.instanz_id, gegenseitig: !a.leihweise, geliehen: a.leihweise, melden: a.melden }, tx);
		// Der bisherige gilt weiter, bis Pleje den neuen benutzt: Vielleicht kommt diese Antwort nie an.
		const eigener = a.brauche_schluessel && !a.leihweise ? (await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' }, tx)).klartext : null;
		return { eigener, abgeloest };
	});
	await verstummen(abgeloest);
	const gegenseitig = a.leihweise ? (await bei_pleje_anmelden({ vorschlag: a.deine_url, link: eigene, melden: a.melden })).gegenseitig : true;
	console.log(`[verbund] Mit Pleje verbunden (${z.url})${gegenseitig ? '' : ', nur in einer Richtung'}.`);
	return { ...(await antwort(eigener_link(eigene))), gegenseitig, ...(eigener ? { schluessel: eigener } : {}) };
}

/** Ist der Ersatzweg noch der, den Home Assistant mitgebracht hat? Was jemand danach von Hand eingetragen hat, gehört ihm. */
async function ersatz_von_ha(z: Zeile | undefined) {
	return Boolean(z?.ersatzUrl) && (await zugang('ersatz'))?.url === z!.ersatzUrl;
}

/** `app: "home_assistant"`: Die Integration meldet sich an, auf Wunsch mit einem Webhook als Ersatzweg. */
export async function ha_annehmen(a: { link: string | null; ersatz_url: string | null; ersetzen: boolean }, eigene: string) {
	const von_dort = await ersatz_von_ha(await zeile('home_assistant'));
	if (a.ersatz_url) {
		const jetzt = await zugang('ersatz');
		if (jetzt && jetzt.url !== a.ersatz_url && !von_dort && !a.ersetzen) {
			throw new EingabeFehler('Vink hat schon einen anderen Ersatzweg.', 409);
		}
		// Schickt eine Probe und wirft, wenn Vink Home Assistant so nicht erreicht.
		await verbindung_verbinden('ersatz', { url: a.ersatz_url, token: null, link: null });
	} else if (von_dort) await verbindung_trennen('ersatz');
	const ersatzUrl = a.ersatz_url && ((await zugang('ersatz'))?.url ?? null);
	await in_einem_zug((tx) => sichern('home_assistant', { link: a.link && adresse_glatt(a.link), gegenseitig: true, ersatzUrl }, tx));
	console.log(`[verbund] Home Assistant hat sich angemeldet${a.ersatz_url ? ' und ist der Ersatzweg' : ''}.`);
	return { ...(await antwort(eigener_link(eigene))), gegenseitig: true };
}

/**
 * Trennt auf beiden Seiten. `mit`: der Schlüssel, falls es über die
 * Schnittstelle kam. Hat Vink ihn Pleje ausgestellt, hat Pleje getrennt und
 * weiß es schon. Sonst erfährt es das immer: Ob es Vink kennt, ist mitten in
 * einer Anmeldung nicht sicher. Erst hier, dann Bescheid sagen: Fragt Pleje
 * daraufhin zurück, ist hier nichts mehr zu trennen, und es dreht sich nicht
 * im Kreis. `nur`: Es geht um die Verbindung zu dieser Adresse, mit `schluessel`
 * um genau diese. Steht inzwischen eine andere da, bleibt sie.
 */
export function verbund_trennen(app: VerbundApp, mit?: Treffer | null, nur?: Welche): Promise<void> {
	if (app === 'home_assistant') return ha_trennen();
	const lauf = pleje_trennen(mit, nur);
	// Wer sich danach neu anmeldet, wartet, bis Pleje davon weiß. Sonst träfe es dort die neue Verbindung.
	zuletzt = Promise.allSettled([zuletzt, lauf]);
	trennt = Promise.allSettled([trennt, lauf]);
	return lauf;
}

async function pleje_trennen(mit?: Treffer | null, nur?: Welche) {
	const von_dort = mit?.fuer === 'pleje';
	// Ist der Schlüssel schon abgelöst, galt das Trennen der Verbindung davor.
	const alt = await wegnehmen(async (tx) => {
		if (von_dort && !(await schluessel_da(mit.id, tx))) return false;
		const da = nur && (await zeile('pleje', tx));
		return !nur || (da?.url === nur.url && (!nur.schluessel || da.schluessel === nur.schluessel));
	});
	if (!alt) return;
	console.log('[verbund] Pleje getrennt.');
	const dort = als_zugang(alt);
	if (dort && !von_dort) await absagen(dort);
}

async function ha_trennen() {
	if (await ersatz_von_ha(await zeile('home_assistant'))) await verbindung_trennen('ersatz');
	if (await in_einem_zug((tx) => loeschen('home_assistant', tx))) console.log('[verbund] Home Assistant getrennt.');
}

/* ------------------------------------------------------------------ */
/* Anzeigen                                                            */
/* ------------------------------------------------------------------ */

export type PlejeAnzeige = PlejeStand & { url: string | null; link: string | null; gegenseitig: boolean; melden: boolean | null };

/** Für Einstellungen und Schnittstelle: Adresse und Stand, nie der Schlüssel. */
export async function pleje_stand(): Promise<PlejeAnzeige> {
	const z = await zeile('pleje');
	if (!z?.url || !z.schluessel) return { stand: 'aus', url: null, link: null, gegenseitig: false, melden: null };
	const an = { url: z.url, schluessel: z.schluessel };
	const [info, drueben] = await Promise.all([pruefen(an), z.gegenseitig ? an_pleje(an, 'GET', '/api/v1/verbund', undefined, 5000).catch(() => null) : null]);
	const vink = drueben?.ok ? (drueben.daten?.vink as { melden?: unknown } | undefined) : undefined;
	return { ...info, url: z.url, link: z.link, gegenseitig: z.gegenseitig, melden: typeof vink?.melden === 'boolean' ? vink.melden : z.melden };
}

export async function ha_stand() {
	const z = await zeile('home_assistant');
	const ersatzweg = await ersatz_von_ha(z);
	return { verbunden: z !== undefined, link: z?.link ?? null, ersatzweg, anderer_ersatzweg: !ersatzweg && (await zugang('ersatz')) !== null };
}

/**
 * Nach dem Start und einmal am Tag: Ist Pleje verbunden, kennt Vink aber
 * noch nicht (ältere Fassung, war gerade aus), einmal nachholen. Dazu liegen
 * gebliebene Schlüssel aufräumen.
 */
export async function verbund_nachholen() {
	await verbund_schluessel_aufraeumen();
	const z = await zeile('pleje');
	if (!z?.url || z.gegenseitig) return;
	const r = await bei_pleje_anmelden({ melden: z.melden });
	console.log(r.gegenseitig ? '[verbund] Pleje kennt Vink jetzt auch.' : `[verbund] Pleje kennt Vink noch nicht (${r.grund})`);
}
