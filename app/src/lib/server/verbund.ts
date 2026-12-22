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
import { eq } from 'drizzle-orm';
import { EIGENE_ADRESSE } from '$app/env/private';
import { adresse_glatt, pleje_deuten, type PlejeStand } from '#lib/verbund';
import { anfragen } from './abruf';
import { schluessel_anlegen, schluessel_fuer_loeschen, schluessel_widerrufen } from './api_schluessel';
import { db } from './db';
import { verbund } from './db/schema';
import { EingabeFehler } from './fehler';
import { instanz_id, VERSION } from './instanz';
import { trennen as verbindung_trennen, verbinden as verbindung_verbinden, zugang } from './verbindungen';

export type VerbundApp = 'pleje' | 'home_assistant';
export const ist_app = (w: unknown): w is VerbundApp => w === 'pleje' || w === 'home_assistant';

export type PlejeZugang = { url: string; schluessel: string; link: string | null };
type Zeile = typeof verbund.$inferSelect;

const beim_wechsel: (() => void)[] = [];
/** Für Module, die etwas von Pleje zwischenspeichern. */
export function bei_verbund_wechsel(f: () => void) {
	beim_wechsel.push(f);
}

async function zeile(app: VerbundApp): Promise<Zeile | undefined> {
	return (await db.select().from(verbund).where(eq(verbund.app, app)))[0];
}

async function sichern(app: VerbundApp, werte: Partial<Omit<Zeile, 'app' | 'geaendertAm'>>) {
	const neu = { ...werte, geaendertAm: new Date() };
	await db.insert(verbund).values({ app, ...neu }).onConflictDoUpdate({ target: verbund.app, set: neu });
	for (const f of beim_wechsel) f();
}

async function loeschen(app: VerbundApp) {
	await db.delete(verbund).where(eq(verbund.app, app));
	for (const f of beim_wechsel) f();
}

/** Eine andere Instanz als bisher: Der Schlüssel der alten gilt nicht mehr, und was sie gemeldet hat, endet still. */
async function abloesen(alt: Zeile | undefined, neu: { url: string; instanzId: string | null }) {
	if (!alt?.url) return;
	const dieselbe = alt.instanzId && neu.instanzId ? alt.instanzId === neu.instanzId : alt.url === neu.url;
	if (!dieselbe) await schluessel_fuer_loeschen('pleje');
}

export async function pleje_zugang(): Promise<PlejeZugang | null> {
	const z = await zeile('pleje');
	return z?.url && z.schluessel ? { url: z.url, schluessel: z.schluessel, link: z.link } : null;
}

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
	// Ein Kopfzeilenwert: ohne Umbrüche und Sonderzeichen.
	if (!/^[\x21-\x7e]{1,1000}$/.test(roh.schluessel)) throw new EingabeFehler('Im Schlüssel stehen Zeichen, die nicht hineingehören. Bitte noch einmal kopieren.');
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
	brauche_schluessel?: boolean;
	/** Soll Pleje Überfälliges als Alarm hierher melden? Ohne Angabe bleibt es, wie es dort steht. */
	melden?: boolean | null;
};

/**
 * Meldet Vink bei Pleje an und gibt ihm einen eigenen Schlüssel, der nur
 * melden darf. Klappt das nicht, bleibt die Verbindung in der einen
 * Richtung bestehen: Zelltyp und Vorrat stehen auch so am Alarm.
 */
export async function bei_pleje_anmelden(o: Wunsch = {}): Promise<Meldung> {
	const z = await pleje_zugang();
	if (!z) return { gegenseitig: false, grund: 'Pleje ist nicht verbunden.' };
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
					brauche_schluessel: o.brauche_schluessel ?? false,
					...(typeof o.melden === 'boolean' ? { melden: o.melden } : {})
				},
				12_000
			);
			if (r.ok) {
				await sichern('pleje', {
					// Vermittelt von Home Assistant: Ab jetzt der eigene statt des geliehenen.
					schluessel: wort(r.daten?.schluessel) ?? z.schluessel,
					link: wort(r.daten?.link) ?? z.link,
					instanzId: wort(r.daten?.instanz_id),
					gegenseitig: true
				});
				await schluessel_fuer_loeschen('pleje', id);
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
	const alt = await pleje_zugang();
	const url = adresse_glatt(eingabe.url);
	const schluessel = eingabe.schluessel ?? (alt && alt.url === url ? alt.schluessel : null);
	if (!schluessel) throw new EingabeFehler(alt ? 'Für eine neue Adresse bitte auch den Schlüssel eingeben.' : 'Bitte den Schlüssel aus Pleje eingeben.');
	const { info, ...z } = await pruefen_noetig({ url: eingabe.url, schluessel });
	await abloesen(await zeile('pleje'), { url: z.url, instanzId: info.instanz_id });
	await sichern('pleje', { ...z, link: info.link, instanzId: info.instanz_id, gegenseitig: false, melden: eingabe.melden });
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

/** `POST /api/v1/verbund` mit `app: "pleje"`: Pleje meldet sich selbst, oder Home Assistant vermittelt. */
export async function pleje_annehmen(a: Angebot, eigene: string) {
	const { info, ...z } = await pruefen_noetig(a);
	const alt = await zeile('pleje');
	const dieselbe = info.instanz_id !== null && alt?.instanzId === info.instanz_id;
	if (alt?.url && alt.url !== z.url && !dieselbe && !a.ersetzen) {
		throw new EingabeFehler(`Vink ist schon mit einem anderen Pleje verbunden (${alt.url}).`, 409);
	}
	await abloesen(alt, { url: z.url, instanzId: info.instanz_id });
	await sichern('pleje', { ...z, link: a.link ?? info.link, instanzId: info.instanz_id, gegenseitig: !a.leihweise, melden: a.melden });

	let gegenseitig = true;
	let eigener: string | null = null;
	if (a.leihweise) {
		gegenseitig = (await bei_pleje_anmelden({ vorschlag: a.deine_url, link: eigene, brauche_schluessel: true, melden: a.melden })).gegenseitig;
	} else if (a.brauche_schluessel) {
		const neu = await schluessel_anlegen({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
		await schluessel_fuer_loeschen('pleje', neu.id);
		eigener = neu.klartext;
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

/** Trennt auf beiden Seiten. `von_dort`: Die andere App hat getrennt und weiß es schon. */
export async function verbund_trennen(app: VerbundApp, { von_dort = false } = {}) {
	const z = await zeile(app);
	if (!z) return;
	if (app === 'pleje') {
		if (z.url && z.schluessel && z.gegenseitig && !von_dort) {
			await an_pleje({ url: z.url, schluessel: z.schluessel }, 'DELETE', '/api/v1/verbund/vink', undefined, 5000).catch((f) =>
				console.warn('[verbund] Pleje weiß nichts vom Trennen:', (f as Error).message)
			);
		}
		// Was Pleje gemeldet hat, endet damit still: Es käme nie mehr eine Entwarnung.
		await schluessel_fuer_loeschen('pleje');
	} else if (await ersatz_von_ha(z)) await verbindung_trennen('ersatz');
	await loeschen(app);
	console.log(`[verbund] ${app} getrennt.`);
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

/** Nach dem Start und einmal am Tag: Ist Pleje verbunden, kennt Vink aber noch nicht (ältere Fassung, war gerade aus), einmal nachholen. */
export async function verbund_nachholen() {
	const z = await zeile('pleje');
	if (!z?.url || z.gegenseitig) return;
	const r = await bei_pleje_anmelden({ melden: z.melden });
	console.log(r.gegenseitig ? '[verbund] Pleje kennt Vink jetzt auch.' : `[verbund] Pleje kennt Vink noch nicht (${r.grund})`);
}
