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
import { aeltere_widerrufen, FESTER, schluessel_anlegen, schluessel_da, schluessel_fuer_loeschen, schluessel_widerrufen, verbund_schluessel_aufraeumen, type Treffer } from './api_schluessel';
import { db } from './db';
import { verbund } from './db/schema';
import { EingabeFehler } from './fehler';
import { instanz_id, VERSION } from './instanz';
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

async function zeile(app: VerbundApp): Promise<Zeile | undefined> {
	return (await db.select().from(verbund).where(eq(verbund.app, app)))[0];
}

async function sichern(app: VerbundApp, werte: Werte) {
	const neu = { ...werte, geaendertAm: new Date() };
	await db.insert(verbund).values({ app, ...neu }).onConflictDoUpdate({ target: verbund.app, set: neu });
	for (const f of beim_wechsel) f();
}

/**
 * Wie `sichern()`, aber nur, wenn noch dieselbe Verbindung dasteht: Während
 * eine Anfrage unterwegs war, kann Pleje sich selbst gemeldet oder jemand
 * getrennt haben.
 */
async function ersetzen(alt: Pick<PlejeZugang, 'url' | 'schluessel'>, werte: Werte): Promise<boolean> {
	const da = await db
		.update(verbund)
		.set({ ...werte, geaendertAm: new Date() })
		.where(and(eq(verbund.app, 'pleje'), eq(verbund.url, alt.url), eq(verbund.schluessel, alt.schluessel)))
		.returning({ app: verbund.app });
	if (da.length) for (const f of beim_wechsel) f();
	return da.length > 0;
}

/** Gibt zurück, was dastand: Vorher zu lesen genügte nicht, dazwischen kann sich die Verbindung ändern. */
async function loeschen(app: VerbundApp): Promise<Zeile | undefined> {
	const [weg] = await db.delete(verbund).where(eq(verbund.app, app)).returning();
	for (const f of beim_wechsel) f();
	return weg;
}

/** Eine andere Instanz als bisher: Der Schlüssel der alten gilt nicht mehr, und was sie gemeldet hat, endet still. */
async function abloesen(alt: Zeile | undefined, neu: { url: string; instanzId: string | null }, ausser?: string) {
	if (!alt?.url) return;
	const dieselbe = alt.instanzId && neu.instanzId ? alt.instanzId === neu.instanzId : alt.url === neu.url;
	if (!dieselbe) await schluessel_fuer_loeschen('pleje', ausser);
}

const als_zugang = (z: Zeile | undefined): PlejeZugang | null => (z?.url && z.schluessel ? { url: z.url, schluessel: z.schluessel, link: z.link } : null);
export const pleje_zugang = async () => als_zugang(await zeile('pleje'));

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

export type Meldung = { gegenseitig: true } | { gegenseitig: false; grund: string };
type Wunsch = {
	/** Unter dieser Adresse erreicht Home Assistant Vink; Pleje vermutlich auch. */
	vorschlag?: string | null;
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

/** Sagt Pleje, dass hier getrennt ist. Dass es nicht antwortet, hält nichts auf. */
const absagen = (z: Pick<PlejeZugang, 'url' | 'schluessel'>) =>
	an_pleje(z, 'DELETE', '/api/v1/verbund/vink', undefined, 5000).catch((f) => console.warn('[verbund] Pleje weiß nichts vom Trennen:', (f as Error).message));

async function anmelden(o: Wunsch): Promise<Meldung> {
	const vorher = await zeile('pleje');
	const z = als_zugang(vorher);
	if (!z) return { gegenseitig: false, grund: 'Pleje ist nicht verbunden.' };
	// Vermittelt hat Home Assistant, mit seinem Schlüssel: gegen einen eigenen tauschen.
	const geliehen = vorher!.geliehen;
	const link = eigener_link(o.link);
	const adressen = eigene_adressen(o.vorschlag, link);
	if (!adressen.length) return { gegenseitig: false, grund: 'Vink kennt seine eigene Adresse nicht (ORIGIN oder EIGENE_ADRESSE).' };

	const { id, klartext } = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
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
				const werte = {
					schluessel: eigener ?? z.schluessel,
					geliehen: geliehen && !eigener,
					link: link_glatt(r.daten?.link) ?? z.link,
					instanzId: wort(r.daten?.instanz_id) ?? vorher!.instanzId,
					gegenseitig: true
				};
				if (!(await ersetzen(z, werte))) {
					const jetzt = await pleje_zugang();
					if (jetzt?.url !== z.url) {
						grund = jetzt ? 'Pleje hat inzwischen eine andere Adresse.' : 'Pleje wurde inzwischen getrennt.';
						// Dort steht Vink jetzt drin, mit einem Schlüssel, der gleich endet.
						await absagen({ url: z.url, schluessel: werte.schluessel });
						break;
					}
					// Pleje hat sich währenddessen selbst gemeldet, sein Schlüssel steht schon da. Meist gilt er; wenn nicht, der getauschte.
					const gilt = !eigener || (await pruefen(jetzt)).stand === 'verbunden';
					await ersetzen(jetzt, gilt ? { gegenseitig: true } : werte);
				}
				await aeltere_widerrufen('pleje', id);
				return { gegenseitig: true };
			}
			// Ein älteres Pleje kennt den Weg nicht oder die App „vink“ nicht.
			if (r.status === 404 || r.status === 405 || r.status === 400) {
				grund = 'Dieses Pleje ist dafür zu alt.';
				break;
			}
			grund = wort(r.daten?.fehler) ?? grund;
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
	await abloesen(zuvor, { url: z.url, instanzId: info.instanz_id });
	const werte = { ...z, link: info.link, instanzId: info.instanz_id, gegenseitig: false, geliehen: !eingabe.schluessel && zuvor!.geliehen, melden: eingabe.melden };
	// Mit dem alten Schlüssel nur, solange er noch der aktuelle ist: Vielleicht hat Pleje inzwischen einen neuen gebracht.
	if (eingabe.schluessel || !alt) await sichern('pleje', werte);
	else await ersetzen(alt, werte);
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
	const alt = await zeile('pleje');
	const dieselbe = info.instanz_id !== null && alt?.instanzId === info.instanz_id;
	if (alt?.url && alt.url !== z.url && !dieselbe && !a.ersetzen) {
		throw new EingabeFehler(`Vink ist schon mit einem anderen Pleje verbunden (${alt.url}).`, 409);
	}
	// Wurde währenddessen getrennt, gilt sein Schlüssel nicht mehr. Dann auch nicht wieder verbinden.
	if (mit && mit !== FESTER && !(await schluessel_da(mit))) throw new EingabeFehler('Die Verbindung wurde inzwischen getrennt.', 409);
	await abloesen(alt, { url: z.url, instanzId: info.instanz_id }, mit);
	await sichern('pleje', { ...z, link: link_glatt(a.link) ?? info.link, instanzId: info.instanz_id, gegenseitig: !a.leihweise, geliehen: a.leihweise, melden: a.melden });

	let gegenseitig = true;
	let eigener: string | null = null;
	if (a.leihweise) {
		gegenseitig = (await bei_pleje_anmelden({ vorschlag: a.deine_url, link: eigene, melden: a.melden })).gegenseitig;
	} else if (a.brauche_schluessel) {
		// Der bisherige gilt weiter, bis Pleje den neuen benutzt: Vielleicht kommt diese Antwort nie an.
		eigener = (await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' })).klartext;
	}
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
	await sichern('home_assistant', { link: a.link && adresse_glatt(a.link), gegenseitig: true, ersatzUrl: a.ersatz_url && ((await zugang('ersatz'))?.url ?? null) });
	console.log(`[verbund] Home Assistant hat sich angemeldet${a.ersatz_url ? ' und ist der Ersatzweg' : ''}.`);
	return { ...(await antwort(eigener_link(eigene))), gegenseitig: true };
}

/**
 * Trennt auf beiden Seiten. `von_dort`: Die andere App hat getrennt und weiß
 * es schon. Erst hier, dann Bescheid sagen: Fragt sie daraufhin zurück, ist
 * hier nichts mehr zu trennen, und es dreht sich nicht im Kreis.
 */
export async function verbund_trennen(app: VerbundApp, { von_dort = false } = {}) {
	if (app === 'home_assistant') {
		const z = await zeile(app);
		if (await ersatz_von_ha(z)) await verbindung_trennen('ersatz');
		if (!(await loeschen(app))) return;
	} else {
		const z = await pleje_vergessen();
		if (!z) return;
		const dort = als_zugang(z);
		if (dort && z.gegenseitig && !von_dort) {
			await absagen(dort);
			// War Pleje gerade dabei, sich neu anzumelden, steht es jetzt wieder hier drin. Drüben ist aber getrennt.
			if ((await pleje_zugang())?.url === dort.url) await pleje_vergessen();
		}
	}
	console.log(`[verbund] ${app} getrennt.`);
}

/**
 * Verbindung und Schlüssel weg, auch einer, der übrig blieb. Was Pleje
 * gemeldet hat, endet damit still: Es käme nie mehr eine Entwarnung.
 */
async function pleje_vergessen() {
	const z = await loeschen('pleje');
	await schluessel_fuer_loeschen('pleje');
	return z;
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
