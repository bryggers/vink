/**
 * Anklopfen (docs/api.md, „Anklopfen“): verbinden, ohne einen Schlüssel zu kopieren. Diese App findet die andere nebenan (lib/nachbar.ts)
 * und gibt beim Klopfen einen Schlüssel mit, der nur dazu taugt, sich zu verbinden, und nach fünf Minuten endet. Drüben muss jemand
 * „Erlauben“ antippen, dann tauscht die andere App ihn gegen einen eigenen (verbund.ts › einlassen). Umgekehrt genauso.
 *
 * Klopfen geht ohne Anmeldung, deshalb zählt nur, wer wirklich nebenan wohnt: Jede App rechnet die Adresse der anderen selbst aus und
 * fragt dort nach, ob sie gerade mit diesem Schlüssel klopft. Fremde können so weder klingeln noch die App irgendwohin schicken.
 *
 * Wer auf „Verbinden“ tippt, vertraut der Adresse daneben: Was dort steht, könnte sich auch ohne „Erlauben“ eintragen. Mehr als dieses
 * eine Mal geht es aber nicht, und nur unter dieser Adresse.
 *
 * Wer klopft und bei wem, steht nur im Speicher. Nach einem Neustart klopft man noch einmal.
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe. Was hier anders ist als dort, steht in klopfen_hier.ts.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { Partner } from '#lib/klopfen';
import { KLOPFEN_MS, NAMEN, nachbarn } from '#lib/nachbar';
import { hier } from './klopfen_hier';
import { kurz_lesen, kurzer_satz } from './kurz';

export type Zugang = { url: string; schluessel: string };
/**
 * Wer hereindarf. `eigene`: Unter dieser Adresse kennt er uns, dort hat er geklopft. `davor`: der Schlüssel der Verbindung, die dabei schon
 * dastand. Steht inzwischen eine andere da, gilt die. Steht gar keine mehr da, darf er herein.
 */
export type Einlass = Zugang & { eigene: string; link: string | null; instanzId: string | null; davor: string | null };
/** Welche Verbindung gemeint ist: irgendeine zu dieser Adresse oder genau die mit diesem Schlüssel. */
export type Welche = { url: string; schluessel?: string };
export type Wer = { id: string; benutzername: string };
const ICH = NAMEN[hier.app];
const PARTNER: readonly Partner[] = hier.partner;
export const ist_partner = (w: unknown): w is Partner => PARTNER.includes(w as Partner);
const warnen = (was: string) => (e: unknown) => console.warn(`${ICH}: ${was}:`, (e as Error).message);

/**
 * `hinaus`: So lange klopft diese App. `herein`: So lange steht die Frage hier, etwas kürzer, damit „Erlauben“ auch im letzten Moment gilt.
 * `suchen`, `pruefen`, `fragen`: So lange wartet sie auf einen Nachbarn, beim Klopfen länger, als der seinerseits nachfragt.
 * `nochmal`: So lange nach dem vorigen Versuch sagt sie noch einmal ab, wenn es nicht ankam. Millisekunden, kürzer nur in den Tests.
 */
export const FRIST = { hinaus: KLOPFEN_MS, herein: KLOPFEN_MS - 30_000, suchen: 2500, pruefen: 4000, fragen: 6000, karte: 60_000, nochmal: [2000, 8000, 30_000] };
/** So oft darf eine App klopfen. `zugleich`: So viele Nachfragen beim Nachbarn laufen höchstens nebeneinander, denn anstoßen kann sie jeder im Netz. */
const HOECHSTENS = { mal: 10, in_ms: 600_000, zugleich: 20 };

/* ------------------------------------------------------------------ */
/* Beim Nachbarn                                                       */
/* ------------------------------------------------------------------ */

type Antwort = { status: number; daten: Record<string, unknown> | null };
/** `null`: Es antwortet niemand. Umleitungen folgt sie nicht, der Schlüssel bleibt beim Ziel. */
async function beim_nachbarn(url: string, init: RequestInit, ms: number): Promise<Antwort | null> {
	try {
		const r = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(ms) });
		return { status: r.status, daten: await kurz_lesen(r, 64 * 1024) };
	} catch {
		return null;
	}
}
const an_die_tuer = (url: string, method: 'POST' | 'DELETE', d: Record<string, unknown>, ms: number) =>
	beim_nachbarn(`${url}/api/v1/anklopfen`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: hier.app, ...d }) }, ms);

/**
 * „Daraus wird nichts.“ Derselbe Weg, ob drüben jemand klopft oder wir. `gescheitert`: Es sollte, ging aber nicht. Kommt es nicht an, noch
 * ein paar Mal: Sonst stünde drüben weiter, was hier schon vorbei ist.
 */
async function absagen(z: Zugang, gescheitert = false) {
	for (const nach of [0, ...FRIST.nochmal]) {
		if (nach) await new Promise<void>((weiter) => void setTimeout(weiter, nach).unref());
		const r = await an_die_tuer(z.url, 'DELETE', { schluessel: z.schluessel, gescheitert }, 5000);
		if (r && r.status < 500) return;
	}
}

/** `klopfen`: Sie macht auf, wenn es von hier klopft. Sonst bleibt das Eintragen von Hand, die Adresse steht dann schon da. */
export type Gefunden = { app: Partner; url: string; klopfen: boolean };

/**
 * Antwortet dort die App? Eine ältere Fassung kennt das Klopfen nicht, und eine, für die `eigene` kein Nachbar ist, nähme es nicht an.
 *
 * Eins nach dem anderen: Node schlägt nur zwei Namen zugleich nach. Den einer App, die es hier nicht gibt, sucht mancher Rechner fünf
 * Sekunden lang, und zwei Fragen an sie hielten so lange auch die an alle anderen auf. Dann blieb „Gefunden“ leer.
 */
async function ansehen(app: Partner, { eigene, dort }: { eigene: string; dort: string }): Promise<Gefunden | null> {
	const karte = await beim_nachbarn(`${dort}/api/v1/anklopfen?von=${encodeURIComponent(eigene)}`, {}, FRIST.suchen);
	if (!karte) return null;
	if (karte.status === 200 && karte.daten?.app === app) return { app, url: dort, klopfen: karte.daten.nachbar === true };
	const manifest = await beim_nachbarn(`${dort}/manifest.webmanifest`, {}, FRIST.suchen);
	return manifest?.status === 200 && manifest.daten?.name === NAMEN[app] ? { app, url: dort, klopfen: false } : null;
}

/** Unter welchen Adressen die App antwortet. Wo sie aufmacht, steht zuerst. */
async function suchen(app: Partner): Promise<Gefunden[]> {
	const funde = await Promise.all(nachbarn(hier.adressen(), hier.app, app).map((n) => ansehen(app, n)));
	return funde.filter((f) => f !== null).sort((a, b) => Number(b.klopfen) - Number(a.klopfen));
}

const karte = new Map<Partner, { bis: number; funde: ReturnType<typeof suchen> }>();
/** Für die Einstellungen: wer nebenan antwortet und noch nicht verbunden ist. */
export async function gefunden(): Promise<Gefunden[]> {
	const l = await Promise.all(
		PARTNER.map(async (app) => {
			if (await hier.verbindung(app)) return [];
			let k = karte.get(app);
			if (!k || k.bis <= Date.now()) karte.set(app, (k = { bis: Date.now() + FRIST.karte, funde: suchen(app) }));
			const funde = await k.funde;
			// Beim ersten Öffnen startet die andere App vielleicht noch. Nur Treffer behalten.
			if (!funde.length && karte.get(app) === k) karte.delete(app);
			return funde;
		})
	);
	return l.flatMap(([n]) => (n ? [n] : []));
}

/* ------------------------------------------------------------------ */
/* Diese App klopft an                                                 */
/* ------------------------------------------------------------------ */

type Hinaus = Zugang & {
	id: string;
	zahl: string;
	bis: number;
	uhr: ReturnType<typeof setTimeout>;
	/** Es klopft nicht mehr, und warum. */
	ausgang?: 'abgelehnt' | 'gescheitert' | 'abgelaufen';
	/** Mit diesem Schlüssel trägt sich die andere App gerade ein oder steht schon da. Das geht je Klopfen nur einmal. */
	kommt?: string;
};
const hinaus = new Map<Partner, Hinaus>();

/** `abgelaufen`: Fünf Minuten lang tat dort niemand etwas. `vorbei`: Es klopft niemand, etwa weil es jemand in einem anderen Fenster abgebrochen hat. */
export type Lage = { stand: 'wartet'; zahl: string; bis: number } | { stand: 'verbunden' | 'abgelehnt' | 'gescheitert' | 'abgelaufen' | 'vorbei' };

export async function lage(app: Partner): Promise<Lage> {
	if (await hier.verbindung(app)) return { stand: 'verbunden' };
	const h = hinaus.get(app);
	return !h ? { stand: 'vorbei' } : h.ausgang ? { stand: h.ausgang } : { stand: 'wartet', zahl: h.zahl, bis: h.bis };
}

/**
 * Es klopft nicht mehr. Steht die andere App schon da oder trägt sie sich gerade ein, geht sie wieder: So hat es jemand gewollt. Hier trifft
 * das auch, was sie seitdem mit einem anderen Schlüssel nachgereicht hat. Von `drueben` kommt es manchmal erst an, wenn es niemanden mehr
 * betrifft. Dann zählt nur genau die Verbindung, um die es ging, eine neue bleibt.
 */
async function beenden(app: Partner, h: Hinaus, ausgang: 'abgelehnt' | 'gescheitert', { drueben = false } = {}) {
	h.ausgang = ausgang;
	clearTimeout(h.uhr);
	await hier.verwerfen(h.id);
	if (h.kommt) await hier.trennen(app, { url: h.url, schluessel: drueben ? h.kommt : undefined });
}

/** Die Zeit ist um. Wer schon dasteht, bleibt. */
async function ablaufen(h: Hinaus) {
	h.ausgang = 'abgelaufen';
	await hier.verwerfen(h.id).catch(warnen('Ein Schlüssel vom Anklopfen blieb liegen'));
}

/** Eins nach dem anderen. */
function schlange() {
	let letzte: Promise<unknown> = Promise.resolve();
	return <T>(f: () => Promise<T>): Promise<T> => {
		const dran = letzte.then(f, f);
		letzte = dran.catch(() => undefined);
		return dran;
	};
}
/**
 * Klopfen und Zurücknehmen: Nach einem Doppeltipp stünde sonst hier eine andere Zahl als drüben, und wer gleich wieder abbricht, nähme
 * etwas zurück, das erst noch hinausgeht.
 */
const der_reihe_nach = schlange();
/** `url`: wie sie unter „Gefunden“ steht. Nur dort klopft es, denn dieser Adresse vertraut, wer darauf tippt. */
export const klopfen = (app: Partner, url: string, b: Wer): Promise<Lage> => der_reihe_nach(() => anklopfen(app, url, b));
/** Doch nicht. Drüben verschwindet die Frage, wenn die Absage dort ankommt. */
export const zuruecknehmen = (app: Partner): Promise<void> => der_reihe_nach(() => weggehen(app));

async function anklopfen(app: Partner, url: string, b: Wer): Promise<Lage> {
	const name = NAMEN[app];
	// Jemand hat sie inzwischen woanders verbunden, und die Seite hier wusste es noch nicht.
	if (await hier.verbindung(app)) return { stand: 'verbunden' };
	await weggehen(app);
	// Zwei eigene Adressen können dasselbe Ziel ergeben. Wie bei der Suche zählt
	// das Paar, dessen Rückadresse der Nachbar tatsächlich erkennt.
	const paare = nachbarn(hier.adressen(), hier.app, app).filter((n) => n.dort === url);
	const antworten = await Promise.all(paare.map((n) => ansehen(app, n)));
	if (!antworten.some(Boolean)) throw new hier.Fehler(`${name} antwortet gerade nicht.`, 422);
	const paar = paare.find((_, i) => antworten[i]?.klopfen);
	if (!paar) throw new hier.Fehler(`Anklopfen geht bei diesem ${name} nicht, nur von Hand.`, 409);
	const { id, klartext: schluessel } = await hier.schluessel(app, b.id);
	const uhr = setTimeout(() => void ablaufen(h), FRIST.hinaus);
	uhr.unref?.();
	// Zuerst eintragen: Die Antwort von drüben kann schon da sein, bevor es hier weitergeht.
	const h: Hinaus = { id, schluessel, url, zahl: String(randomInt(10, 100)), bis: Date.now() + FRIST.hinaus, uhr };
	hinaus.set(app, h);
	const r = await an_die_tuer(url, 'POST', { url: paar.eigene, schluessel, zahl: h.zahl, wer: b.benutzername }, FRIST.fragen);
	if (r?.status === 200 || h.kommt) return lage(app);
	// Vielleicht steht die Frage dort doch, und nur die Antwort kam nicht an.
	if (!r || r.status >= 500) void absagen(h);
	hinaus.delete(app);
	await beenden(app, h, 'gescheitert');
	throw new hier.Fehler(kurzer_satz(r?.daten) ?? `${name} antwortet nicht.`, 422);
}

async function weggehen(app: Partner) {
	const h = hinaus.get(app);
	hinaus.delete(app);
	if (!h || h.ausgang) return;
	// Drüben steht nur die Frage. Kam die andere App schon, erfährt sie es beim Trennen.
	if (!h.kommt) void absagen(h);
	await beenden(app, h, 'abgelehnt');
}

/**
 * Die andere App trägt sich mit dem Schlüssel vom Klopfen ein (routes/api/v1/verbund). Das geht nur, solange es noch klopft, und nur einmal:
 * Sonst holte sie sich damit einen neuen Schlüssel, nachdem jemand ihren widerrufen hat. `ihrer`: der, den sie dabei mitbringt. `url`: Dort
 * hat diese App geklopft, was die andere selbst als ihre Adresse nennt, zählt nicht.
 */
export async function mit_klopfschluessel<T>(app: Partner, schluessel_id: string, ihrer: string, eintragen: (url: string) => Promise<T>): Promise<T> {
	const h = hinaus.get(app);
	if (h?.id !== schluessel_id || h.ausgang || h.kommt) throw new hier.Fehler(`${ICH} klopft nicht mehr.`, 409);
	h.kommt = ihrer;
	try {
		return await eintragen(h.url);
	} catch (e) {
		h.kommt = undefined;
		throw e;
	}
}

/**
 * Bei wem klopft es gerade mit diesem Schlüssel? Das steht in `GET /api/v1/info`, wenn jemand damit nachfragt. `null`: bei niemandem mehr, auch
 * weil die andere App schon hereinkam. Sonst ließe sich mit ihm noch einmal klingeln oder woanders.
 */
export const klopft_bei = (schluessel_id: string): Partner | null => [...hinaus].find(([, h]) => h.id === schluessel_id && !h.ausgang && !h.kommt)?.[0] ?? null;

/** Drüben wurde mitten im „Erlauben“ getrennt, und sie sagt es mit dem Schlüssel vom Klopfen. Es endet nur, was über ihn kam. */
export async function getrennt_mit_klopfschluessel(app: Partner, schluessel_id: string): Promise<void> {
	const h = hinaus.get(app);
	if (h?.id === schluessel_id && !h.ausgang) await beenden(app, h, 'gescheitert', { drueben: true });
}

/* ------------------------------------------------------------------ */
/* Hier klopft es                                                      */
/* ------------------------------------------------------------------ */

type Herein = Zugang & {
	nr: number;
	/** Unter dieser Adresse kennt uns, wer da klopft. */
	eigene: string;
	zahl: string;
	bis: number;
	uhr: ReturnType<typeof setTimeout>;
	/** Der Schlüssel der Verbindung, die es beim Klopfen schon gab. */
	davor: string | null;
};
const herein = new Map<Partner, Herein>();
/** Die letzte Frage, nach der die andere App hereinkam, durch ein „Erlauben“ hier oder von selbst, weil beide zugleich klopften. */
const schon_drin = new Map<Partner, number>();
/** Nicht ab eins: Nach einem Neustart meinte eine alte Nummer sonst eine andere Frage. */
let letzte_nr = Date.now();
let geklopft: { app: Partner; am: number }[] = [];
let nachfragen_offen = 0;

/** Nur für die Tests: als hätte es noch nie geklopft. */
export function klopfen_vergessen() {
	for (const h of [...hinaus.values(), ...herein.values()]) clearTimeout(h.uhr);
	hinaus.clear();
	herein.clear();
	schon_drin.clear();
	geklopft = [];
	karte.clear();
}

function vom_tisch(app: Partner, h: Herein) {
	if (herein.get(app) !== h) return;
	herein.delete(app);
	clearTimeout(h.uhr);
	hier.melden();
}

/** Steht seit dem Klopfen eine neue Verbindung da, ist die Frage erledigt. Ging nur die alte, gilt sie weiter. */
async function wartet(app: Partner): Promise<Herein | null> {
	const h = herein.get(app);
	if (!h) return null;
	const da = await hier.verbindung(app);
	const neu = da !== null && da.schluessel !== h.davor;
	if (h.bis > Date.now() && !neu) return h;
	if (neu && da.url === h.url) schon_drin.set(app, h.nr);
	vom_tisch(app, h);
	return null;
}

/** Was die Oberfläche davon zeigt, nie den Schlüssel. */
export type Gast = { nr: number; app: Partner; ort: string; zahl: string };
export async function gaeste(): Promise<Gast[]> {
	const da = await Promise.all(PARTNER.map(async (app) => ({ app, h: await wartet(app) })));
	return da.flatMap(({ app, h }) => (h ? [{ nr: h.nr, app, ort: new URL(h.url).host, zahl: h.zahl }] : []));
}

/**
 * Könnte es klopfen? Dann hält eine offene Seite eine Leitung (components/Klopft.svelte). Sind alle verbunden oder gibt es keine mögliche
 * Nachbaradresse, nicht. Steht schon eine Frage da, auch dann: Sonst ginge sie nicht von selbst wieder weg.
 */
export const kann_klopfen = async () =>
	herein.size > 0 || (await Promise.all(PARTNER.map(async (app) => nachbarn(hier.adressen(), hier.app, app).length > 0 && !(await hier.verbindung(app))))).includes(true);

/** Machte diese App auf, wenn es von dort klopft? */
export const ist_nachbar = (url: string | null) => PARTNER.some((app) => nachbarn(hier.adressen(), hier.app, app).some((n) => n.dort === url));

const wort = (w: unknown) => (typeof w === 'string' && w ? w : null);
/** Klopft der Nachbar gerade hier, mit genau diesem Schlüssel? Nur dann nennt er ihn so, ein anderer von ihm genügt nicht. `stumm`: Er antwortet nicht. */
async function nachfragen(app: Partner, z: Zugang): Promise<{ link: string | null; instanzId: string | null } | 'nein' | 'stumm'> {
	if (!/^[\x21-\x7e]{1,200}$/.test(z.schluessel)) return 'nein';
	const r = await beim_nachbarn(`${z.url}/api/v1/info`, { headers: { Authorization: `Bearer ${z.schluessel}` } }, FRIST.pruefen);
	if (!r) return 'stumm';
	if (r.status !== 200 || r.daten?.app !== app || r.daten.bereich !== 'klopfen') return 'nein';
	// Eine ältere Fassung sagt nicht, bei wem.
	const { klopft_bei: bei = hier.app } = r.daten;
	return bei === hier.app ? { link: wort(r.daten.link), instanzId: wort(r.daten.instanz_id) } : 'nein';
}

export async function es_klopft(o: Zugang & { app: Partner; zahl: string; wer: string | null }): Promise<{ bis: number }> {
	const name = NAMEN[o.app];
	const paar = nachbarn(hier.adressen(), hier.app, o.app).find((n) => n.dort === o.url);
	if (!paar) throw new hier.Fehler(`Diese Adresse kennt ${ICH} nicht. Anklopfen geht nur von nebenan.`, 403);
	if (nachfragen_offen >= HOECHSTENS.zugleich) throw new hier.Fehler('Es klopfen gerade zu viele. Bitte gleich noch einmal.', 429);
	nachfragen_offen++;
	const r = await nachfragen(o.app, o).finally(() => nachfragen_offen--);
	if (typeof r === 'string') throw new hier.Fehler(r === 'stumm' ? `${ICH} erreicht ${name} unter dieser Adresse nicht.` : `Unter dieser Adresse klopft gerade kein ${name}.`, 422);
	// Erst jetzt zählen, je App: Sonst sperrte jeder im Netz den Nachbarn aus.
	const jetzt = Date.now();
	geklopft = geklopft.filter((k) => jetzt - k.am < HOECHSTENS.in_ms);
	if (geklopft.filter((k) => k.app === o.app).length >= HOECHSTENS.mal) throw new hier.Fehler('Es hat gerade zu oft geklopft. Bitte in ein paar Minuten noch einmal.', 429);
	geklopft.push({ app: o.app, am: jetzt });
	const alt = await hier.verbindung(o.app);
	// Dieselbe unter einer anderen Adresse, etwa von Hand mit der aus dem Heimnetz eingetragen, ist keine andere.
	if (alt && alt.url !== o.url && !(alt.instanzId && alt.instanzId === r.instanzId)) throw new hier.Fehler(`${ICH} ist schon mit einem anderen ${name} verbunden.`, 409);
	const bis = Date.now() + FRIST.herein;
	const uhr = setTimeout(() => vom_tisch(o.app, h), FRIST.herein);
	uhr.unref?.();
	const h: Herein = { nr: ++letzte_nr, url: o.url, eigene: paar.eigene, schluessel: o.schluessel, zahl: o.zahl, bis, uhr, davor: alt?.schluessel ?? null };
	clearTimeout(herein.get(o.app)?.uhr);
	herein.set(o.app, h);
	hier.melden();
	console.log(`${ICH}: ${name} klopft an (${o.url}).`);
	void hier.bescheid(o.app, { titel: `${name} möchte sich verbinden`, text: `Zahl ${o.zahl}. Antippen zum Erlauben.`, marke: `klopfen-${o.app}` }, o.wer).catch(warnen('Dass es klopft, ging nicht hinaus'));
	return { bis };
}

const gleich = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
/** Die andere App sagt ab: Sie klopft nicht mehr, oder bei ihr wurde nichts daraus. Dass sie es ist, zeigt der Schlüssel vom Klopfen. */
export async function abgesagt(app: Partner, schluessel: string, gescheitert: boolean): Promise<boolean> {
	const da = herein.get(app);
	if (da && gleich(da.schluessel, schluessel)) return (vom_tisch(app, da), true);
	const h = hinaus.get(app);
	if (!h || h.ausgang || !gleich(h.schluessel, schluessel)) return false;
	await beenden(app, h, gescheitert ? 'gescheitert' : 'abgelehnt', { drueben: true });
	return true;
}

/** Hat es inzwischen neu geklopft, gilt die Antwort nicht. `null`: Die andere App ist schon drin. */
async function frage(app: Partner, nr: number): Promise<Herein | null> {
	const h = await wartet(app);
	if (h?.nr === nr) return h;
	if (schon_drin.get(app) === nr && (await hier.verbindung(app))) return null;
	throw new hier.Fehler(`${NAMEN[app]} klopft nicht mehr. Bitte dort noch einmal auf „Verbinden“ tippen.`, 404);
}

const tuer = new Map(PARTNER.map((app) => [app, schlange()]));
/** Tippen zwei zugleich, findet der zweite vor, was der erste erreicht hat. */
export const erlauben = (app: Partner, nr: number, b: Pick<Wer, 'id'>): Promise<void> => tuer.get(app)!(() => aufmachen(app, nr, b));

async function aufmachen(app: Partner, nr: number, b: Pick<Wer, 'id'>): Promise<void> {
	const name = NAMEN[app];
	const h = await frage(app, nr);
	if (!h) return;
	const r = await nachfragen(app, h);
	// Bis hierher ist nichts geschehen, also bleibt die Frage stehen.
	if (r === 'stumm') throw new hier.Fehler(`${name} antwortet gerade nicht. Bitte gleich noch einmal versuchen.`, 422);
	if (r === 'nein') {
		// Oder sie kam gerade selbst herein, weil beide zugleich tippten: Dann hat ihr Schlüssel vom Klopfen ausgedient.
		await wartet(app);
		if (schon_drin.get(app) === nr && (await hier.verbindung(app))) return;
		vom_tisch(app, h);
		throw new hier.Fehler(`${name} hat es zurückgenommen.`, 404);
	}
	vom_tisch(app, h);
	const m = await hier.einlassen(app, { url: h.url, schluessel: h.schluessel, eigene: h.eigene, davor: h.davor, ...r }, b.id);
	if (!m.gegenseitig) {
		void absagen(h, true);
		throw new hier.Fehler(m.grund, 422);
	}
	schon_drin.set(app, nr);
	hier.danach(app);
}

export async function ablehnen(app: Partner, nr: number): Promise<void> {
	const h = await frage(app, nr);
	if (!h) throw new hier.Fehler(`${NAMEN[app]} ist schon verbunden.`, 409);
	vom_tisch(app, h);
	void absagen(h);
}
