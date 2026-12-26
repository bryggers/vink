/**
 * Der Würfeltest: Vink in einer erfundenen Welt, in der alles durcheinandergeht.
 * Alarme kommen und gehen, eine App, Grafana und Alertmanager melden sie auf ihre
 * Art, Push-Dienst und Ersatzweg sind langsam, hängen, lehnen ab oder nehmen an, ohne
 * es zu sagen, Vink und Alertmanager stürzen ab, jemand schaltet stumm und wieder laut.
 * Am Ende muss jeder laute Alarm hinausgegangen sein, jedes Gerät haben, was es wissen
 * will, das Letzte zu jeder Art stimmen und die Zahl am Symbol auch. Und klingeln muss es
 * für jedes Mal genau einmal, nur nicht für etwas, das da niemand mehr hören wollte.
 *
 * Die Zeit ist nachgebaut und steht still, solange die Datenbank arbeitet. Der
 * Startwert ist fest: Scheitert ein Lauf, scheitert er wieder.
 *
 *     WUERFEL=3000 SAAT=7 npx vitest run tests/wuerfel.test.ts   # länger, ab diesem Startwert
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';

/** Was sich die nachgebauten Teile und der Test teilen. */
const h = await vi.hoisted(async () => {
	const { AsyncLocalStorage } = await import('node:async_hooks');
	/** Ein Prozess. Ist er tot, geschieht darin nichts mehr. */
	type Lauf = { tot: boolean; stirbt: Promise<never>; sterben: () => void };
	return { lauf: new AsyncLocalStorage<Lauf>(), abfragen: 0, stolpern: (() => false) as () => boolean, verschicken: (async () => {}) as (g: { endpoint: string }, inhalt: string, o: { timeout: number; urgency: string }) => Promise<unknown> };
});
const nie = () => new Promise<never>(() => {});

vi.mock('../src/lib/server/db/index.ts', async () => {
	const halter = globalThis as { __wuerfel_db?: Promise<object> };
	return (halter.__wuerfel_db ??= (async () => {
		const { PGlite } = await import('@electric-sql/pglite');
		const { drizzle } = await import('drizzle-orm/pglite');
		const { migrate } = await import('drizzle-orm/pglite/migrator');
		const schema = await import('../src/lib/server/db/schema');
		const pg = new PGlite();
		const db = drizzle(pg, { schema });
		await migrate(db, { migrationsFolder: './drizzle' });
		const echt = pg.query.bind(pg);
		pg.query = ((...a: Parameters<typeof echt>) => {
			if (h.lauf.getStore()?.tot) return nie();
			if (h.lauf.getStore() && h.stolpern()) return Promise.reject(new Error('Connection terminated'));
			h.abfragen++;
			return echt(...a).finally(() => h.abfragen--);
		}) as typeof pg.query;
		return { db, schema, db_schliessen: async () => {} };
	})());
});
const VAPID = vi.hoisted(() => ({
	VAPID_PUBLIC_KEY: 'BDfakEIBTMAg_XImBcW_fZBNhs9WdhYla216RWuoh2hJHjq5Rg5IqPIqWFtEhlHAzhEBfFWGaT3xUiZmBXhkQAA',
	VAPID_PRIVATE_KEY: '2HjFjrX_g6XtR1KbNYUwhc_WFgvmKzrG3Zcst6UnOz4',
	VAPID_SUBJECT: 'mailto:anna@example.org'
}));
vi.mock('web-push', async (echt) => ({ ...(await echt<object>()), sendNotification: (...a: Parameters<typeof h.verschicken>) => h.verschicken(...a) }));
vi.mock('$app/env/private', async (echt) => ({ ...(await echt<object>()), ...VAPID, UEBERNAHME_AM: undefined }));
vi.mock('$app/env/public', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
const { WebPushError } = (await import('web-push')) as unknown as { WebPushError: new (m: string, status: number) => Error };
const { db } = await import('#lib/server/db');
const { in_ruhe } = await import('#lib/zeit');
const abfragen = async <T>(s: ReturnType<typeof sql>) => (await (db.execute(s) as unknown as Promise<{ rows: T[] }>)).rows;

const SEKUNDE = 1000;
const MINUTE = 60_000;

/** Immer dieselbe Folge zum selben Startwert (mulberry32). */
function wuerfel(saat: number) {
	const zahl = () => {
		saat = (saat + 0x6d2b79f5) | 0;
		let t = Math.imul(saat ^ (saat >>> 15), 1 | saat);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return { bis: (n: number) => zahl() * n, aus: <T>(l: T[]): T => l[Math.floor(zahl() * l.length)], mal: (p: number) => zahl() < p };
}

/* ------------------------------------------------------------------ */
/* Die Zeit                                                            */
/* ------------------------------------------------------------------ */

let jetzt = 0;
let wecker: { um: number; nr: number; f: () => void }[] = [];
let wecker_nr = 0;
function stellen(f: () => void, ms = 0) {
	const l = h.lauf.getStore();
	const w = { um: jetzt + ms, nr: ++wecker_nr, f: () => (l?.tot ? undefined : l ? h.lauf.run(l, f) : f()) };
	wecker.push(w);
	return Object.assign(w, { unref: () => w });
}
const abstellen = (w: unknown) => void (wecker = wecker.filter((x) => x !== w));
const warten = (ms: number) => new Promise<void>((f) => stellen(f, ms));

/** Die Uhr läuft erst weiter, wenn gerade nichts mehr geschieht. */
async function vergehen(ms: number) {
	const bis = jetzt + ms;
	for (;;) {
		for (let still = 0; still < 3; still = h.abfragen === 0 ? still + 1 : 0) await new Promise((f) => setImmediate(f));
		const naechster = wecker.reduce<(typeof wecker)[number] | null>((a, b) => (!a || b.um < a.um || (b.um === a.um && b.nr < a.nr) ? b : a), null);
		if (!naechster || naechster.um > bis) break;
		abstellen(naechster);
		vi.setSystemTime((jetzt = Math.max(jetzt, naechster.um)));
		naechster.f();
	}
	vi.setSystemTime((jetzt = bis));
}

/* ------------------------------------------------------------------ */
/* Die Welt                                                            */
/* ------------------------------------------------------------------ */

type Quelle = 'app' | 'grafana' | 'am';
type Alarm = { quelle: Quelle; name: string; host: string; schwere: string; beginn: number; ende: number | null };
/** Steht im Text jeder Mitteilung: welcher Alarm, und welches Mal. */
const zeile = (a: Alarm) => `${a.quelle}/${a.name}/${a.host} seit ${a.beginn}`;
const labels = (a: Alarm) => ({ alertname: a.name, host: a.host, severity: a.schwere, quelle: a.quelle });
const als_json = (a: Alarm) => ({
	status: a.ende === null ? 'firing' : 'resolved',
	labels: labels(a),
	annotations: { summary: a.name, description: zeile(a) },
	startsAt: new Date(a.beginn).toISOString(),
	endsAt: a.ende === null ? '0001-01-01T00:00:00Z' : new Date(a.ende).toISOString(),
	generatorURL: '',
	fingerprint: `${a.quelle}-${a.name}-${a.host}`
});

type Inhalt = { titel: string; text: string; nr?: string; folge?: number; daneben?: boolean };
/** Was Vink jemandem schickte. `wie`: wie es dem Push-Dienst oder dem Ersatzweg dabei ging. `vorbei`: der Alarm und sein Ende in einem. `davon`: So viele nennt sie nur als „davon behoben“. */
type Versuch = { an: string; um: number; wie: Zustand; behoben: boolean; vorbei: boolean; eilt: boolean; davon: number; zeilen: { was: string; seit: number }[]; inhalt: Inhalt | null };
/** Und was davon ankam, um `da`, in dieser Reihenfolge. `unbemerkt`: Vink weiß es nicht. Es hatte da schon aufgegeben, war abgestürzt, oder die Antwort ging verloren. */
type Angekommen = Versuch & { da: number; unbemerkt: boolean };
const zeilen_lesen = (text: string) => [...text.matchAll(/^(\S+) seit (\d+)/gm)].map(([, was, seit]) => ({ was, seit: Number(seit) }));

/** `kein netz`: Es kommt nicht einmal eine Verbindung zustande. `haengt`: Es kommt nichts, und `web-push` gibt selbst auf. `reisst ab`: Mitten in der Antwort ist Schluss, dann meldet es sich nie wieder. `schweigt` und `reisst danach`: Es kommt an, nur die Antwort nicht. */
type Zustand = 'gut' | 'langsam' | 'kein netz' | 'haengt' | 'reisst ab' | 'lehnt ab' | 'gestoert' | 'drosselt' | 'reisst' | 'schweigt' | 'reisst danach';
/** `gelesen`: Seit wann Vink weiß, dass jemand sie aufgehoben hat. Erreicht es Alertmanager nicht, gilt so lange der Stand von vorhin. */
type Schaltung = { id: string; name: string; host: string | null; ab: number; bis: number; gelesen?: number };

/** Was ein Gerät wissen will. Ohne Angabe alles, zu jeder Stunde. */
type Geraet = { umfang?: 'kritisch'; entwarnungen?: false; ruhe?: [von: number, bis: number] };
type Aufbau = {
	geraete: Geraet[];
	ersatz: boolean;
	alertmanager: boolean;
	/** Vink fragt auch vmalert. Schweigt der, schickt er Alertmanager nichts mehr, und der lässt ablaufen, was noch brennt. */
	vmalert?: true;
	/** `geraete`: nur die, alles andere geht. */
	stoerungen: boolean | 'geraete';
	abstuerze?: false;
	/** Jede wievielte Abfrage scheitert. */
	stolpert?: number;
	/** So viele Minuten nach elf beginnt es. */
	vorlauf?: number;
};

async function welt(saat: number, schritte: number, { geraete, ersatz, alertmanager, vmalert, stoerungen, abstuerze, stolpert, vorlauf = 0 }: Aufbau) {
	const w = wuerfel(saat);
	const w_db = wuerfel(saat + 1000);
	const tagebuch: string[] = [];
	const notiz = (s: string) => {
		tagebuch.push(`${((jetzt - ANFANG) / SEKUNDE).toFixed(1)} s: ${s}`);
		if (process.env.LAUT) process.stderr.write(`${tagebuch.at(-1)}\n`);
	};
	const post: Angekommen[] = [];
	const versucht: Versuch[] = [];
	const starts: number[] = [];
	const zustand: Record<string, Zustand> = { ersatz: 'gut', am: 'gut', vmalert: 'gut' };
	/** Von wann bis wann vmalert nichts sagte, weder Vink noch Alertmanager. */
	const geschwiegen: { von: number; bis: number }[] = [];
	const vmalert_da = () => zustand.vmalert === 'gut';
	const empfaenger = geraete.map((g, i) => ({ name: `geraet${i + 1}`, ...g }));
	for (const g of empfaenger) zustand[g.name] = 'gut';

	/* Push-Dienst, Ersatzweg und Alertmanager antworten, wie es ihnen geht. */
	h.verschicken = async (g, inhalt, { timeout: geduld, urgency }) => {
		const l = h.lauf.getStore()!;
		if (l.tot) return nie();
		const an = g.endpoint.split('/').at(-1)!;
		const wie = zustand[an];
		const m = JSON.parse(inhalt) as Inhalt;
		const v: Versuch = { an, um: jetzt, wie, behoben: m.titel.startsWith('Behoben: '), vorbei: m.titel.startsWith('Vorbei: '), eilt: urgency === 'high', davon: Number(/^(\d+) davon behoben$/m.exec(m.text)?.[1] ?? 0), zeilen: zeilen_lesen(m.text), inhalt: m };
		versucht.push(v);
		const kurz = `„${m.titel}“ ${v.zeilen.map((x) => `${x.was} seit ${(x.seit - ANFANG) / SEKUNDE}`)} (${m.nr?.slice(0, 4)})`;
		const verloren = wie === 'schweigt' || wie === 'reisst danach';
		if (!verloren && !['gut', 'langsam'].includes(wie)) notiz(`${an} (${wie}) bekommt nicht ${kurz}`);
		if (wie === 'reisst ab') return nie();
		if (wie === 'haengt') return warten(geduld).then(() => Promise.reject(new Error('Socket timeout')));
		const dauer = wie === 'langsam' ? 3 * SEKUNDE : 50;
		await warten(dauer);
		if (wie === 'kein netz') throw Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' });
		if (wie === 'reisst') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
		if (wie === 'lehnt ab') throw new WebPushError('abgelehnt', 403);
		if (wie === 'drosselt') throw new WebPushError('zu viele', 429);
		if (wie === 'gestoert') throw new WebPushError('gestört', 503);
		post.push({ ...v, da: jetzt, unbemerkt: l.tot || verloren || dauer > geduld });
		notiz(`${an} bekommt ${kurz}${verloren ? `, und Vink erfährt es nicht (${wie})` : ''}`);
		// Angekommen ist es, aber wer tot ist, erfährt es nicht mehr.
		if (l.tot) return nie();
		if (wie === 'schweigt') return warten(geduld).then(() => Promise.reject(new Error('Socket timeout')));
		if (wie === 'reisst danach') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
		return {};
	};
	const antworten = async (wer: string, antwort: () => object | undefined, signal?: AbortSignal | null) => {
		const l = h.lauf.getStore()!;
		if (l.tot) return nie();
		const abbruch = new Promise<never>((_, nein) => signal?.addEventListener('abort', () => nein(signal.reason)));
		abbruch.catch(() => undefined);
		const z = zustand[wer];
		if (z === 'schweigt' || z === 'reisst danach') antwort();
		if (z === 'haengt' || z === 'reisst ab' || z === 'schweigt') return abbruch;
		if (z === 'kein netz' || z === 'lehnt ab' || z === 'reisst' || z === 'reisst danach') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
		const kaputt = z === 'gestoert' || z === 'drosselt';
		const inhalt = kaputt ? undefined : antwort();
		await Promise.race([abbruch, warten(z === 'langsam' ? 3 * SEKUNDE : 20)]);
		if (l.tot) return nie();
		return kaputt ? new Response('', { status: 502 }) : Response.json(inhalt ?? {});
	};

	/* Stummschaltungen: in Alertmanager, wenn einer verbunden ist, sonst in Vink. */
	const schaltungen: Schaltung[] = [];
	const trifft = (s: Schaltung, a: Pick<Alarm, 'name' | 'host'>) => s.name === a.name && (s.host === null || s.host === a.host);
	const stumm = (a: Alarm) => schaltungen.some((s) => trifft(s, a) && s.ab <= jetzt && s.bis > jetzt);
	const abgleicher = (s: Schaltung) => [{ name: 'alertname', value: s.name, isRegex: false, isEqual: true }, ...(s.host ? [{ name: 'host', value: s.host, isRegex: false, isEqual: true }] : [])];

	const alle: Alarm[] = [];
	const laufend = (q: Quelle) => alle.filter((a) => a.quelle === q && a.ende === null);

	/**
	 * Verteilt Alarme wie Alertmanager, und Grafana macht es genauso: je Name eine
	 * Gruppe, eine Meldung erst nach einer Wartezeit, dann höchstens alle paar
	 * Minuten. Eine Entwarnung schickt er nur, wenn er die Gruppe vorher loswurde.
	 */
	/** Wann einer etwas zu sagen hatte und wozu. Versucht er dasselbe noch einmal, ist das kein neuer Anlass. */
	const anlaesse: { um: number; zeilen: Set<string>; versuche: number }[] = [];
	function verteiler(quelle: Quelle, schicken: ReturnType<typeof webhook>, version: string) {
		const offen = new Map<string, { inhalt: string; anlass: (typeof anlaesse)[number] }>();
		const kennt = new Map<string, Alarm>();
		const gesehen = new Map<string, number>();
		const protokoll = new Map<string, { feuernd: Set<string>; behoben: Set<string>; um: number }>();
		const laeuft = new Set<string>();
		/** Neu gestartet, gilt nicht mehr, was vorher lief. */
		let runde = 0;
		async function spuelen(name: string, meine: number) {
			if (meine !== runde) return;
			const gruppe = [...kennt.values()].filter((a) => a.name === name);
			if (gruppe.length === 0) return void laeuft.delete(name);
			const laut = gruppe.filter((a) => quelle !== 'am' || !stumm(a)).map((a) => ({ ...a }));
			const feuernd = new Set(laut.filter((a) => a.ende === null).map(zeile));
			const behoben = new Set(laut.filter((a) => a.ende !== null).map(zeile));
			const zuletzt = protokoll.get(name);
			const noetig = !zuletzt
				? feuernd.size > 0
				: [...feuernd].some((z) => !zuletzt.feuernd.has(z)) || (feuernd.size === 0 ? zuletzt.feuernd.size > 0 : [...behoben].some((z) => !zuletzt.behoben.has(z)) || jetzt - zuletzt.um > 60 * MINUTE);
			let gut = true;
			if (noetig && laut.length > 0) {
				const alerts = laut.map(als_json);
				const inhalt = [...feuernd, '', ...behoben].join();
				if (offen.get(name)?.inhalt !== inhalt) {
					const anlass = { um: jetzt, zeilen: new Set([...feuernd, ...behoben]), versuche: 0 };
					anlaesse.push(anlass);
					offen.set(name, { inhalt, anlass });
				}
				const { anlass } = offen.get(name)!;
				gut = false;
				for (let versuch = 0; versuch < 6 && !gut && meine === runde; versuch++) {
					if (versuch > 0) await warten(2 ** versuch * SEKUNDE);
					if (meine === runde) gut = (anlass.versuche++, await schicken({ version, groupKey: `${quelle}:${name}`, status: feuernd.size ? 'firing' : 'resolved', groupLabels: { alertname: name }, commonLabels: {}, commonAnnotations: { summary: name }, alerts }));
				}
				if (gut) protokoll.set(name, { feuernd, behoben, um: jetzt }), offen.delete(name);
			}
			if (meine !== runde) return;
			if (gut) for (const a of gruppe) if (a.ende !== null && kennt.get(a.host + name)?.beginn === a.beginn) kennt.delete(a.host + name);
			stellen(() => void spuelen(name, meine), 90 * SEKUNDE);
		}
		return {
			kennt,
			aufnehmen(a: Alarm) {
				const da = kennt.get(a.host + a.name);
				if (!da && a.ende !== null) return;
				kennt.set(a.host + a.name, { ...a });
				gesehen.set(a.host + a.name, jetzt);
				if (laeuft.has(a.name)) return;
				laeuft.add(a.name);
				const meine = runde;
				stellen(() => void spuelen(a.name, meine), 10 * SEKUNDE);
			},
			/** Wovon er eine Weile nichts mehr hört, das hält er für vorbei. */
			ablaufen() {
				for (const [k, a] of kennt) if (a.ende === null && jetzt - gesehen.get(k)! > 3 * MINUTE) kennt.set(k, { ...a, ende: Math.floor(jetzt) }), notiz(`läuft ab: ${zeile(a)}`);
			},
			neu_starten() {
				runde++;
				kennt.clear();
				laeuft.clear();
			}
		};
	}

	/* Vink selbst */
	type Vink = Pick<typeof import('#lib/server/eingang'), 'stand_lesen' | 'stand_uebernehmen' | 'takt' | 'webhook_annehmen'> & Pick<typeof import('#lib/server/alarme'), 'abgleichen'> & Pick<typeof import('#lib/server/push'), 'nachtruhe_pruefen'> & Pick<typeof import('#lib/server/regeln'), 'regeln_pruefen'> & { eingang_lesen: typeof import('#lib/server/text').eingang_lesen };
	let vink: { v: Vink; l: ReturnType<typeof prozess> } | null = null;
	const prozess = () => {
		let sterben = () => {};
		const stirbt = new Promise<never>((_, nein) => (sterben = () => nein(new Error('ECONNRESET'))));
		stirbt.catch(() => undefined);
		const l = { tot: false, stirbt, sterben: () => ((l.tot = true), sterben()) };
		return l;
	};
	async function vink_starten() {
		vi.resetModules();
		const l = prozess();
		const v = await h.lauf.run(l, async () => ({ ...(await import('#lib/server/eingang')), abgleichen: (await import('#lib/server/alarme')).abgleichen, nachtruhe_pruefen: (await import('#lib/server/push')).nachtruhe_pruefen, regeln_pruefen: (await import('#lib/server/regeln')).regeln_pruefen, eingang_lesen: (await import('#lib/server/text')).eingang_lesen }));
		vink = { v, l };
		starts.push(jetzt);
		notiz('Vink startet');
		const jede_minute = (tun: () => Promise<unknown>, erster: number) => {
			let dran = false;
			const lauf = () => {
				if (!dran) {
					dran = true;
					void tun().catch((f) => notiz(`Takt: ${(f as Error).message}`)).finally(() => (dran = false));
				}
				stellen(lauf, MINUTE);
			};
			stellen(lauf, erster);
		};
		h.lauf.run(l, () => {
			jede_minute(() => v.abgleichen(), 100);
			if (vmalert) jede_minute(() => v.regeln_pruefen(), 100);
			jede_minute(() => v.takt({ nachholen: true }), 4 * SEKUNDE);
			jede_minute(() => v.nachtruhe_pruefen(), MINUTE);
		});
	}
	/** Ruft Vink. Stürzt es dabei ab oder ist es nicht da, scheitert der Aufruf. */
	async function rufen<T>(f: (v: Vink) => Promise<T>): Promise<T> {
		if (!vink) throw new Error('ECONNREFUSED');
		const { v, l } = vink;
		return Promise.race([h.lauf.run(l, () => f(v)), l.stirbt]);
	}
	/** Wann Vink zum ersten Mal hörte, dass einer vorbei ist, und sei es daran, dass er schon wieder beginnt. Bis dahin hält es ihn für aktiv, und so sieht ihn auch, wer ihn stummschaltet. */
	const ende_erfahren = new Map<string, number>();
	/** Wann ihn zuletzt ein Webhook nannte. Alertmanager schickt nur, was er für laut hält, und versucht es eine Weile mit dem Stand von vorhin. */
	const genannt = new Map<string, number>();
	const vorbei = (trifft_zu: (a: Alarm) => boolean) => {
		for (const a of alle) if (trifft_zu(a) && !ende_erfahren.has(zeile(a))) ende_erfahren.set(zeile(a), jetzt);
	};
	/** Schickt einen Webhook wie über die Leitung und sagt, ob Vink ihn annahm (routes/eingang). */
	const webhook = (absender: string) => async (koerper: { alerts: ReturnType<typeof als_json>[] } & Record<string, unknown>) => {
		for (const { labels: l, startsAt } of vink ? koerper.alerts : []) genannt.set(`${l.quelle}/${l.alertname}/${l.host} seit ${Date.parse(startsAt)}`, jetzt);
		for (const { labels: l, startsAt, status } of vink ? koerper.alerts : [])
			vorbei((a) => a.quelle === l.quelle && a.name === l.alertname && a.host === l.host && (a.beginn < Date.parse(startsAt) || (status === 'resolved' && a.beginn === Date.parse(startsAt))));
		const auflegen = new AbortController();
		if (stoerungen && w.mal(0.05)) stellen(() => auflegen.abort(), w.bis(15) * SEKUNDE);
		const aufgelegt = new Promise<never>((_, nein) => auflegen.signal.addEventListener('abort', () => nein(new Error('aufgelegt'))));
		const text = JSON.stringify(koerper);
		try {
			const r = await Promise.race([rufen((v) => v.webhook_annehmen(v.eingang_lesen(JSON.parse(text))!, text, absender, auflegen.signal)), aufgelegt]);
			return !r.gescheitert || r.selbst;
		} catch (f) {
			notiz(`Webhook ${absender}: ${(f as Error).message}`);
			return false;
		}
	};
	const grafana = verteiler('grafana', webhook('schluessel:grafana'), '1');
	const am = verteiler('am', webhook('schluessel:am'), '4');
	let am_seit = jetzt - 86400_000;
	vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
		const { pathname } = new URL(url);
		if (pathname === '/hook') {
			const e = JSON.parse(String(init.body)) as { status: string; alerts: { status: string; annotations: { description: string } }[] };
			const zeilen = e.alerts.filter((a) => a.status === e.status).flatMap((a) => zeilen_lesen(a.annotations.description));
			const p: Angekommen = { an: 'ersatz', um: jetzt, wie: zustand.ersatz, da: jetzt, unbemerkt: true, behoben: e.status === 'resolved', vorbei: false, eilt: false, davon: e.alerts.length - zeilen.length, zeilen, inhalt: null };
			const r = await antworten('ersatz', () => {
				post.push(Object.assign(p, { da: jetzt }));
				notiz(`Ersatzweg bekommt ${e.status} ${zeilen.map((x) => `${x.was} seit ${(x.seit - ANFANG) / SEKUNDE}`)}`);
				return {};
			}, init.signal);
			p.unbemerkt = false;
			return r;
		}
		if (pathname === '/api/v2/alerts') {
			const liste = [...am.kennt.values()].filter((a) => a.ende === null);
			const r = await antworten('am', () => liste.map((a) => ({ ...als_json(a), status: { state: stumm(a) ? 'suppressed' : 'active', silencedBy: [], inhibitedBy: [] } })), init.signal);
			if (r.ok) vorbei((a) => a.quelle === 'am' && !liste.some((x) => zeile(x) === zeile(a)));
			return r;
		}
		if (pathname === '/api/v1/rules') return antworten('vmalert', () => ({ status: 'success', data: { groups: [] } }), init.signal);
		if (pathname === '/api/v2/status') return antworten('am', () => ({ uptime: new Date(am_seit).toISOString() }), init.signal);
		const aufgehoben = schaltungen.filter((s) => s.bis <= jetzt && !s.gelesen);
		const r = await antworten('am', () => schaltungen.map((s) => ({ id: s.id, matchers: abgleicher(s), startsAt: new Date(s.ab).toISOString(), endsAt: new Date(s.bis).toISOString(), updatedAt: new Date(s.ab).toISOString(), createdBy: 'anna', comment: 'Test', status: { state: s.bis > jetzt ? 'active' : 'expired' } })), init.signal);
		if (r.ok) for (const s of aufgehoben) s.gelesen ??= jetzt;
		return r;
	});

	/* Einrichten */
	await db.execute(sql`truncate table benutzer, push_anmeldung, alarm, meldung, stummschaltung, verbindung restart identity cascade`);
	const [{ id: person }] = await abfragen<{ id: string }>(sql`insert into benutzer (benutzername, anzeigename) values ('anna', 'Anna') returning id`);
	for (const g of empfaenger) await db.execute(sql`insert into push_anmeldung (benutzer_id, endpunkt, p256dh, auth, geraetename, umfang, entwarnungen, ruhe_von, ruhe_bis) values (${person}, ${`https://push.example.org/${g.name}`}, 'p', 'a', ${g.name}, ${g.umfang ?? 'alle'}, ${g.entwarnungen ?? true}, ${g.ruhe?.[0] ?? null}, ${g.ruhe?.[1] ?? null})`);
	if (ersatz) await db.execute(sql`insert into verbindung (dienst, url) values ('ersatz', 'http://ersatz.example.org/hook')`);
	if (alertmanager) await db.execute(sql`insert into verbindung (dienst, url) values ('alertmanager', 'http://am.example.org')`);
	if (vmalert) await db.execute(sql`insert into verbindung (dienst, url) values ('regeln', 'http://vmalert.example.org')`);
	await vergehen(vorlauf * MINUTE);
	await vink_starten();
	/** Wann bei welchem Gerät die Nachtruhe begann. */
	const abends = new Map<string, number>();
	let schluss = false;
	for (const g of empfaenger) {
		if (!g.ruhe) continue;
		const abend = () => {
			// Davor geht es noch einmal, und dann zwei Minuten nicht: So liegt dort etwas, wenn die Nacht beginnt, und nur das.
			const nacht_in = (minuten: number) => in_ruhe(...g.ruhe!, new Date(jetzt + minuten * MINUTE));
			if (!abends.has(g.name) && !schluss && nacht_in(5)) zustand[g.name] = nacht_in(2) ? 'gestoert' : 'gut';
			if (!abends.has(g.name) && nacht_in(0)) abends.set(g.name, jetzt);
			stellen(abend, SEKUNDE);
		};
		abend();
	}

	/* Was geschehen kann */
	const quellen: Quelle[] = ['app', 'grafana', 'am'];
	const beginnen = (welcher?: Alarm) => {
		const q = welcher?.quelle ?? w.aus(quellen);
		const a: Alarm = { quelle: q, name: welcher?.name ?? w.aus([`${q}Rauch`, `${q}Platte`, `${q}Tor`]), host: welcher?.host ?? w.aus(['a', 'b', 'c']), schwere: 'warning', beginn: Math.floor(jetzt), ende: null };
		if (a.name.endsWith('Rauch')) a.schwere = 'critical';
		// In derselben Millisekunde beginnt keiner zweimal: Das wäre für Vink dieselbe Zeile, und im Text sähe man es nicht.
		if (alle.some((x) => x.quelle === q && x.name === a.name && x.host === a.host && (x.ende === null || x.beginn === a.beginn))) return;
		alle.push(a);
		notiz(`beginnt: ${a.quelle}/${a.name}/${a.host}`);
		weitersagen(a);
	};
	const enden = (a: Alarm | undefined) => {
		if (!a) return;
		a.ende = Math.max(Math.floor(jetzt), a.beginn + 1);
		notiz(`endet: ${a.quelle}/${a.name}/${a.host}`);
		weitersagen(a);
		// Oft kommt derselbe bald wieder, auch wenn noch niemand weiß, ob das vorige Mal ankam.
		if (w.mal(0.3)) stellen(() => schluss || beginnen(a), w.bis(4) * MINUTE);
	};
	const weitersagen = (a: Alarm) => {
		if (a.quelle === 'app') w.mal(0.8) && void stand_schicken();
		else if (a.quelle !== 'am') grafana.aufnehmen(a);
		else if (vmalert_da()) am.aufnehmen(a);
	};
	/** Welche Male einer App Vink für eines hält: Fehlte er dazwischen in keinem Stand, weiß es nichts von seinem Ende. Je Text der Beginn des ersten. */
	const dasselbe = new Map<string, number>();
	let im_stand = new Map<string, number>();
	const stand_schicken = () => {
		const jetzige = new Map(laufend('app').map((a) => [`${a.name}/${a.host}`, im_stand.get(`${a.name}/${a.host}`) ?? a.beginn]));
		if (vink) for (const a of laufend('app')) dasselbe.set(zeile(a), jetzige.get(`${a.name}/${a.host}`)!);
		if (vink) im_stand = jetzige;
		return rufen((v) => v.stand_uebernehmen('schluessel:app', v.stand_lesen({ alarme: laufend('app').map((a) => ({ labels: labels(a), annotations: { summary: a.name, description: zeile(a) }, startsAt: new Date(a.beginn).toISOString() })) }))).catch((f) => notiz(`Stand: ${(f as Error).message}`));
	};
	const schalten = async () => {
		const a = w.aus(alle.filter((x) => x.ende === null));
		if (!a) return;
		const s: Schaltung = { id: `00000000-0000-4000-8000-${String(schaltungen.length + 1).padStart(12, '0')}`, name: a.name, host: w.mal(0.5) ? a.host : null, ab: Math.floor(jetzt), bis: Math.floor(jetzt + w.bis(40) * MINUTE) + 1 };
		schaltungen.push(s);
		notiz(`stumm: ${s.name}/${s.host ?? 'alle'}`);
		if (!alertmanager) await db.execute(sql`insert into stummschaltung (id, abgleicher, beginn, ende, von, kommentar) values (${s.id}, ${JSON.stringify(abgleicher(s))}::jsonb, ${new Date(s.ab).toISOString()}::timestamptz, ${new Date(s.bis).toISOString()}::timestamptz, 'anna', 'Test')`);
		void rufen(async (v) => (await v.abgleichen(), await v.takt())).catch(() => undefined);
	};
	const aufheben = async () => {
		const s = w.aus(schaltungen.filter((x) => x.bis > jetzt));
		if (!s) return;
		s.bis = Math.floor(jetzt);
		if (!alertmanager) s.gelesen = s.bis;
		notiz(`wieder laut: ${s.name}/${s.host ?? 'alle'}`);
		if (!alertmanager) await db.execute(sql`update stummschaltung set ende = ${new Date(s.bis).toISOString()}::timestamptz where id = ${s.id}`);
		void rufen(async (v) => (await v.abgleichen(), await v.takt())).catch(() => undefined);
	};
	const abstuerzen = async () => {
		if (!vink) return;
		vink.l.sterben();
		vink = null;
		notiz('Vink stürzt ab');
		await vergehen(w.bis(20) * SEKUNDE);
		await vink_starten();
	};
	let am_neustarts = 0;
	const am_neustart = () => {
		am_neustarts++;
		am.neu_starten();
		am_seit = Math.floor(jetzt);
		notiz('Alertmanager startet neu');
	};
	const schweigen = () => {
		// War er nur Sekunden wieder da, hat Vink davon womöglich nichts gemerkt.
		const zuletzt = geschwiegen.at(-1);
		const s = zuletzt && jetzt - zuletzt.bis < MINUTE + ZUGABE ? zuletzt : { von: jetzt, bis: Infinity };
		if (s === zuletzt) s.bis = Infinity;
		else geschwiegen.push(s);
		zustand.vmalert = 'gestoert';
		notiz('vmalert schweigt');
		stellen(() => ((zustand.vmalert = 'gut'), (s.bis = Math.min(s.bis, jetzt)), notiz('vmalert ist wieder da')), (4 + w.bis(12)) * MINUTE);
	};
	// Prometheus und Grafana schicken jede Minute, was noch feuert.
	const auffrischen = () => {
		if (vmalert_da()) for (const a of laufend('am')) am.aufnehmen(a);
		am.ablaufen();
		if (w.mal(0.3)) void stand_schicken();
		stellen(auffrischen, MINUTE);
	};
	stellen(auffrischen, MINUTE);

	if (stolpert) h.stolpern = () => w_db.mal(1 / stolpert) && (notiz('Die Datenbank stolpert'), true);
	for (let i = 0; i < schritte; i++) {
		const x = w.bis(100);
		if (x < 30) beginnen();
		else if (x < 58) enden(w.aus(alle.filter((a) => a.ende === null)));
		// Kurz: vorbei, ehe jemand davon weiß.
		else if (x < 68) {
			beginnen();
			await vergehen(w.bis(12) * SEKUNDE);
			enden(alle.filter((a) => a.ende === null).at(-1));
		} else if (x < 72) void stand_schicken();
		else if (x < 75) void rufen((v) => v.abgleichen()).catch(() => undefined);
		else if (x < 78) void rufen((v) => v.takt()).catch(() => undefined);
		else if (x < 82) await schalten();
		else if (x < 85) await aufheben();
		else if (stoerungen && x < 97) {
			const namen = empfaenger.map((g) => g.name);
			const wer = w.aus(stoerungen === 'geraete' ? namen : [...namen, ...namen, 'ersatz', 'am']);
			zustand[wer] = w.aus<Zustand>(['gut', 'gut', 'gut', 'langsam', 'kein netz', 'haengt', 'reisst ab', 'lehnt ab', 'gestoert', 'drosselt', 'reisst', 'schweigt', 'schweigt', 'reisst danach', 'reisst danach']);
			notiz(`${wer}: ${zustand[wer]}`);
		} else if (stoerungen && x < 98.5) {
			if (vmalert && vmalert_da()) schweigen();
			else if (abstuerze ?? true) await abstuerzen();
		} else if (stoerungen === true) am_neustart();
		else if (vmalert && vmalert_da()) schweigen();
		await vergehen(w.aus([0, 0.05, 1, 5, 20, 60]) * w.bis(1) * SEKUNDE);
	}

	/* Alles antwortet wieder. Stumm bleibt noch einen Moment, was stumm war, und dann heilt die Zeit, was offen ist. */
	notiz('Alles antwortet wieder');
	h.stolpern = () => false;
	schluss = true;
	for (const wer in zustand) zustand[wer] = 'gut';
	for (const s of geschwiegen) s.bis = Math.min(s.bis, jetzt);
	await vergehen(5 * MINUTE);
	notiz('Alles ist wieder laut');
	for (const s of schaltungen) s.bis = Math.min(s.bis, Math.floor(jetzt));
	if (!alertmanager) await db.execute(sql`update stummschaltung set ende = least(ende, ${new Date(jetzt).toISOString()}::timestamptz)`);
	void stand_schicken();
	await vergehen(45 * MINUTE);
	// Auch jede Nacht geht vorbei. Am Morgen kommt manchmal alles an, und nur die Antworten gehen eine halbe Stunde lang verloren.
	const schlaeft = (g: (typeof empfaenger)[number], in_ms = 0) => g.ruhe !== undefined && in_ruhe(...g.ruhe, new Date(jetzt + in_ms));
	const verschluckt = empfaenger.filter((g) => schlaeft(g) && w.mal(0.5));
	while (empfaenger.some((g) => schlaeft(g))) {
		for (const g of verschluckt) if (!schlaeft(g, MINUTE)) zustand[g.name] = 'schweigt';
		await vergehen(MINUTE);
	}
	await vergehen((verschluckt.length ? 30 : 3) * MINUTE);
	for (const g of verschluckt) zustand[g.name] = 'gut';
	if (verschluckt.length) await vergehen(17 * MINUTE);
	// Die Zahl am Symbol kommt mit der nächsten Mitteilung.
	alle.push({ quelle: 'app', name: 'Schluss', host: 'z', schwere: 'critical', beginn: Math.floor(jetzt), ende: null });
	void stand_schicken();
	await vergehen(20 * SEKUNDE);

	const zeilen = await abfragen<Zeile>(sql`select * from alarm order by id`);
	const meldungen = await abfragen<{ empfangen_am: string; zugestellt: number }>(sql`select empfangen_am, zugestellt from meldung where not stumm and not still`);
	vink!.l.sterben();
	wecker = [];
	return { post, versucht, starts, zeilen, alle, dasselbe, geschwiegen, schaltungen, trifft, ende_erfahren, genannt, anlaesse, tagebuch, empfaenger, am_neustarts, abends, meldungen, w };
}
type Zeile = { id: number; mal: number; name: string; schwere: string; zustand: string; unterdrueckt: boolean; beginn: string; ende: string | null; labels: { host: string; quelle: Quelle }; annotationen: { description: string }; absender: string; meldungen: number; gemeldet_am: string | null; entwarnung_offen?: boolean; still_geendet: boolean };

/** Was am Ende auf einem Gerät steht: der echte Service Worker, davor eine Mitteilungszentrale wie die von iOS. */
async function handy(eingetroffen: Angekommen[]) {
	let zentrale: { titel: string; marke: string; daten: unknown; close: () => void }[] = [];
	let zahl: number | null = null;
	/** Mit welcher Mitteilung es klingelte, und zu jeder, ob sie es tat. */
	const klingelte: (string | undefined)[] = [];
	const laut: boolean[] = [];
	const ablage = new Map<string, string>();
	const hoert: Record<string, (e: object) => void> = {};
	const eigenes = {
		addEventListener: (was: string, tun: (e: object) => void) => (hoert[was] = tun),
		location: { origin: 'https://vink.example.org' },
		clients: { matchAll: async () => [] },
		registration: {
			getNotifications: async ({ tag }: { tag: string }) => zentrale.filter((m) => m.marke === tag).map((m) => ({ tag: m.marke, data: m.daten, close: m.close })),
			showNotification: async (titel: string, o: { tag: string; silent?: boolean; data: { nr?: string } }) => {
				if (!o.silent) klingelte.push(o.data.nr);
				const m = { titel, marke: o.tag, daten: o.data, close: () => void (zentrale = zentrale.filter((x) => x !== m)) };
				zentrale.push(m);
			}
		},
		navigator: { setAppBadge: async (n: number) => void (zahl = n), clearAppBadge: async () => void (zahl = 0) }
	};
	vi.stubGlobal('self', eigenes);
	vi.stubGlobal('caches', { open: async () => ({ match: async (wo: string) => (ablage.has(wo) ? new Response(ablage.get(wo)) : undefined), put: async (wo: string, r: Response) => void ablage.set(wo, await r.text()) }) });
	vi.resetModules();
	await import('../src/service-worker');
	for (const { inhalt } of eingetroffen) {
		let fertig: Promise<unknown> | undefined;
		const bisher = klingelte.length;
		hoert.push({ data: { json: () => inhalt }, waitUntil: (p: Promise<unknown>) => (fertig = p) });
		await fertig;
		laut.push(klingelte.length > bisher);
	}
	return { zentrale, zahl, klingelte, laut };
}

const ANFANG = Date.parse('2026-12-20T10:00:00Z');
beforeEach(() => {
	jetzt = ANFANG;
	wecker = [];
	vi.useFakeTimers({ toFake: ['Date'], now: jetzt });
	vi.stubGlobal('setTimeout', stellen);
	vi.stubGlobal('clearTimeout', abstellen);
	vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
		const c = new AbortController();
		stellen(() => c.abort(new DOMException('zu lange', 'TimeoutError')), ms);
		return c.signal;
	});
	for (const art of ['log', 'warn', 'error'] as const) vi.spyOn(console, art).mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

type Ergebnis = Awaited<ReturnType<typeof welt>>;

/** Was am Ende nicht stimmt, je Fund ein Satz. */
async function pruefen({ post, versucht, starts, zeilen, alle, dasselbe, geschwiegen, schaltungen, trifft, ende_erfahren, genannt, anlaesse, empfaenger, am_neustarts, abends, meldungen, w }: Ergebnis, aufbau: Aufbau): Promise<string[]> {
	const funde: string[] = [];
	const art = (z: Zeile) => `${z.labels.quelle}/${z.name}`;
	const was = (z: Zeile) => `${art(z)}/${z.labels.host}`;
	const art_von = (x: string) => x.slice(0, x.lastIndexOf('/'));
	const seit = (ms: number) => `seit ${(ms - ANFANG) / SEKUNDE} s`;
	const nennt = (m: Versuch, x: string, ab: number) => m.zeilen.some((y) => y.was === x && y.seit >= ab);
	const feuert = (z: Zeile) => z.zustand === 'feuert' && !z.unterdrueckt;
	const hat = (g: string, welche: (m: Angekommen) => boolean) => post.some((m) => m.an === g && welche(m));
	/**
	 * Muss dieses Gerät keine davon haben? Es lehnte sie ab, oder sie gingen über den
	 * Ersatzweg. Oder Vink stürzte danach ab: Was Geräten fehlt, steht nur im Speicher.
	 */
	const entschuldigt = (g: string, welche: (m: Versuch) => boolean, ab = 0, genau = welche) =>
		versucht.some((m) => m.an === g && m.wie === 'lehnt ab' && m.um >= ab && welche(m)) || post.some((m) => m.an === 'ersatz' && m.da >= ab && welche(m)) || !versucht.some((m) => m.um >= starts.at(-1)! && genau(m));
	/** Meldet diese Mitteilung den Alarm? Schickte ein Verteiler danach noch einmal seinen älteren Stand, trägt er dessen Text. */
	const meldet = (z: Zeile) => {
		const beginn = Date.parse(z.beginn);
		return (m: Versuch) => !m.behoben && (nennt(m, was(z), beginn) || (z.labels.quelle !== 'app' && m.an !== 'ersatz' && !m.vorbei && m.um >= beginn && nennt(m, was(z), 0)));
	};
	/** Oder zählt sie ihn nur als „davon behoben“? Das genügt, wenn er länger vorbei ist und daneben noch etwas feuert. */
	const erfaehrt = (z: Zeile) => {
		// Alertmanager zählt so auch, was eben erst endete.
		const ab = !z.ende ? Infinity : z.labels.quelle === 'am' && aufbau.alertmanager ? 0 : Date.parse(z.ende) + FRISCH - ZUGABE;
		return (m: Versuch) => meldet(z)(m) || (!m.behoben && m.davon > 0 && m.um >= ab && m.zeilen.some((x) => x.was.startsWith(`${art(z)}/`)));
	};
	/** Was Vink nur aus der Liste von Alertmanager kennt, hat der noch nicht gemeldet. */
	const nur_gelistet = (z: Zeile) => z.labels.quelle === 'am' && aufbau.alertmanager && z.meldungen === 0 && z.gemeldet_am !== null;
	/** Alertmanager hält zwei Male kurz hintereinander für eins. Dann genügt, dass bis dahin die Mitteilung vom vorigen noch dastand, soweit Vink das wissen kann. */
	const steht_noch = (z: Zeile, an: string): boolean => {
		const beginn = Date.parse(z.beginn);
		const zuerst = versucht.find((m) => m.an === an && nennt(m, was(z), beginn))?.um ?? Infinity;
		const davor = post.findLast((m) => m.an === an && !m.unbemerkt && m.da < zuerst && nennt(m, was(z), 0) && !nennt(m, was(z), beginn));
		// Hing das Gerät, kam die vom vorigen womöglich erst danach.
		const kam_nach = post.some((m) => m.an === an && m.da >= zuerst && !m.behoben && nennt(m, was(z), 0));
		const lehnte_ab = versucht.some((m) => m.an === an && m.wie === 'lehnt ab' && m.um < zuerst && !m.behoben && nennt(m, was(z), 0));
		return z.labels.quelle === 'am' && aufbau.alertmanager && (lehnte_ab || kam_nach || (davor !== undefined && !davor.behoben && (!davor.vorbei || (z.ende !== null && davor.da > Date.parse(z.ende)))));
	};
	/** Haben alle Nachtruhe oder wollen nur Kritisches, geht der Rest nirgends hin. */
	const jemand_will = (z: Zeile) => z.schwere === 'critical' || empfaenger.some((g) => g.umfang !== 'kritisch' && !g.ruhe);
	const war_stumm = (z: Zeile) => {
		const beginn = Date.parse(z.beginn);
		const bis = z.ende ? Math.max(Date.parse(z.ende), ende_erfahren.get(`${was(z)} seit ${beginn}`) ?? 0) : Infinity;
		return schaltungen.some((s) => trifft(s, { name: z.name, host: z.labels.host }) && s.bis > s.ab && s.ab <= bis + ZUGABE && (s.gelesen ?? Infinity) >= beginn);
	};

	/** Wann für Vink begann, was so im Text steht. Die Zeile dazu begann womöglich früher und trägt nur den Text eines späteren Mals. */
	const begann = (x: Versuch['zeilen'][number]) => Math.min(x.seit, dasselbe.get(`${x.was} seit ${x.seit}`) ?? Infinity, ...zeilen.filter((z) => was(z) === x.was && zeilen_lesen(z.annotationen.description)[0].seit === x.seit).map((z) => Date.parse(z.beginn)));

	for (const z of zeilen) {
		const beginn = Date.parse(z.beginn);
		if (!nur_gelistet(z) && !war_stumm(z) && jemand_will(z) && !post.some(erfaehrt(z))) {
			if (![...empfaenger.map((g) => g.name), 'ersatz'].some((an) => steht_noch(z, an))) funde.push(`${was(z)} ${seit(beginn)}: nie gemeldet`);
		}
		if (feuert(z) && !nur_gelistet(z) && jemand_will(z)) {
			const davon = meldet(z);
			const wer = new Set(post.filter(davon).map((m) => m.an));
			if (wer.size === 0) funde.push(`${was(z)} ${seit(beginn)}: feuert noch, und niemand weiß es`);
			// Wer es weiß, hörte davon auch nichts anderes mehr. Ein früheres Mal darf noch nachkommen, wenn das jetzige daneben stehen bleibt.
			for (const an of wer) {
				const letzte = post.findLast((m) => m.an === an && nennt(m, was(z), 0))!;
				if (letzte.vorbei || (!davon(letzte) && (letzte.behoben || !letzte.inhalt?.daneben))) funde.push(`${an}: ${was(z)} ${seit(beginn)} feuert noch, zuletzt hieß es ${letzte.vorbei ? '„Vorbei“' : letzte.behoben ? '„Behoben“' : 'das Mal davor'}`);
			}
		}
		if ((z.zustand === 'behoben' && z.entwarnung_offen) || (feuert(z) && z.gemeldet_am === null && z.absender !== 'alertmanager')) funde.push(`${was(z)} ${seit(beginn)}: steht noch aus`);
	}

	// Antwortet ein Gerät wieder, hat es am Ende jeden Alarm, der noch feuert, auch wenn er zwischendurch stumm war, und jeden kritischen, der laut endete, auch wenn ein anderes ihn längst hatte.
	for (const z of zeilen.filter((z) => feuert(z) || (!z.still_geendet && z.schwere === 'critical'))) {
		const davon = erfaehrt(z);
		if (nur_gelistet(z) || !versucht.some(meldet(z))) continue;
		for (const g of empfaenger.filter((g) => (g.umfang !== 'kritisch' && !g.ruhe) || z.schwere === 'critical'))
			if (!hat(g.name, davon) && !entschuldigt(g.name, erfaehrt(z), 0, (m) => !m.behoben && !m.vorbei && m.zeilen.some((x) => x.was === was(z) && x.seit === Date.parse(z.beginn))) && !steht_noch(z, g.name) && !versucht.some((m) => m.an === g.name && m.wie === 'lehnt ab' && m.um >= Date.parse(z.beginn) && nennt(m, was(z), 0))) funde.push(`${g.name}: ${was(z)} ${seit(Date.parse(z.beginn))} kam dort nie an${feuert(z) ? ' und feuert noch' : ''}`);
	}

	// Über den Ersatzweg keine Entwarnung für etwas, wovon niemand wusste. Für die Geräte steht es unten.
	post.forEach((m, i) => {
		for (const x of m.behoben && m.an === 'ersatz' ? m.zeilen : []) {
			if (!post.slice(0, i).some((v) => !v.behoben && (nennt(v, x.was, 0) || (v.davon > 0 && v.zeilen.some((y) => art_von(y.was) === art_von(x.was)))))) funde.push(`${x.was} ${seit(x.seit)}: „Behoben“ ohne Alarm davor`);
		}
	});

	// Wo nichts mehr feuert, war das Letzte „Behoben“. Wer stumm endet, endet still, und was Alertmanager bei einem Neustart vergaß, meldet er nicht als vorbei.
	const ruhige = [...new Set(zeilen.map(art))].filter((a) => {
		const von = zeilen.filter((z) => art(z) === a);
		return !von.some((z) => z.zustand === 'feuert') && !schaltungen.some((s) => s.name === von[0].name) && !(von[0].labels.quelle === 'am' && am_neustarts > 0);
	});
	const von_art = (a: string) => post.filter((m) => m.zeilen.some((x) => x.was.startsWith(`${a}/`)));
	/** Kommt dieselbe Mitteilung auf dem nächsten Gerät später an, war sie trotzdem schon gesagt. */
	const zuerst_da = (m: Angekommen) => Math.max(...m.zeilen.map((x) => Math.min(...post.filter((v) => !v.behoben && nennt(v, x.was, begann(x))).map((v) => v.da))));
	for (const a of ruhige) {
		// Stolpert die Datenbank jedes Mal, wenn Alertmanager es noch einmal versucht, gibt der auf und sagt auch das Ende nicht.
		if (aufbau.stolpert && a.startsWith('am/')) continue;
		// Wer keine Entwarnungen will, hört auch später nur den Alarm, und nachts zählt „Behoben“ nur für den Morgen.
		const nur_alarm = new Set(empfaenger.filter((g) => g.entwarnungen === false || g.ruhe).map((g) => g.name));
		const alarm = Math.max(0, ...von_art(a).filter((m) => !m.behoben && !m.vorbei && !nur_alarm.has(m.an)).map(zuerst_da));
		if (alarm > 0 && !von_art(a).some((m) => (m.behoben || m.vorbei) && m.da >= alarm)) funde.push(`${a}: alles vorbei, zuletzt hieß es Alarm`);
	}

	const zahl = zeilen.filter(feuert).length;
	for (const { name: g, entwarnungen, ruhe } of empfaenger) {
		const eingetroffen = post.filter((m) => m.an === g);
		// Der Push-Dienst liefert auch einmal in falscher Reihenfolge.
		const vertauscht = eingetroffen.map((m, i) => ({ m, um: i + w.bis(3) })).sort((a, b) => a.um - b.um).map((x) => x.m);
		for (const [wie, folge] of [['', eingetroffen], [', vertauscht', vertauscht]] as const) {
			// Ließ sich gleich nach dem Start nicht zählen, fehlt die Folge, und es gilt, was zuletzt ankommt.
			if (wie && folge.some((m) => m.inhalt?.folge === undefined)) continue;
			const da = await handy(folge);
			if (da.zahl !== zahl) funde.push(`${g}${wie}: am Symbol steht ${da.zahl}, es feuern ${zahl}`);
			// Ohne Folge zeigt es der Service Worker immer laut.
			if (folge.every((m) => m.inhalt?.folge !== undefined) && new Set(da.klingelte).size < da.klingelte.length) funde.push(`${g}${wie}: klingelt zweimal für dieselbe Mitteilung`);
			for (const a of entwarnungen === false || ruhe ? [] : ruhige) {
				const behoben = (m: Versuch) => (m.behoben || m.vorbei) && m.zeilen.some((x) => x.was.startsWith(`${a}/`));
				const alarm = von_art(a).findLast((m) => m.an === g && !m.behoben && !m.vorbei);
				// Wen das „Behoben“ auf einem anderen Weg erreichte oder wer es ablehnte, dem bleibt der Alarm stehen, wenn er ihn da schon hatte.
				if (alarm && !hat(g, (m) => behoben(m) && m.da >= alarm.da) && entschuldigt(g, behoben, alarm.da)) continue;
				// Lehnte es danach dieselbe Art ab, stand dort nie, was „Behoben“ wegnähme.
				if (alarm && versucht.some((m) => m.an === g && m.wie === 'lehnt ab' && m.um >= alarm.da && m.zeilen.some((x) => x.was.startsWith(`${a}/`)))) continue;
				// Stolpert die Datenbank bei der Frage, ob daneben noch etwas feuert, lässt Vink im Zweifel stehen, was dasteht. Und stolpert sie jedes Mal, wenn Alertmanager es noch einmal versucht, gibt der auf und sagt auch das Ende nicht.
				if (aufbau.stolpert && (a.startsWith('am/') || von_art(a).findLast((m) => m.an === g)?.inhalt?.daneben)) continue;
				const steht = da.zentrale.filter((m) => m.marke.endsWith(a.split('/')[1]) && !/^(Behoben|Vorbei): /.test(m.titel));
				if (steht.length) funde.push(`${g}${wie}: „${steht[0].titel}“ steht noch da, obwohl alles vorbei ist`);
			}
		}
	}

	/*
	 * Klingelte es für jedes Mal genau einmal, auch wenn die Antwort verloren ging? Still kommt nur an,
	 * wofür es dort schon klingelte. Und klingelt es, sagt es etwas Neues, oder ein Verteiler meldete sich
	 * eigens noch einmal. Nach einem Absturz weiß Vink oft nicht, was es schon sagte.
	 */
	for (const { name: g } of empfaenger) {
		const bei = post.filter((m) => m.an === g && m.zeilen.length > 0);
		const { laut } = await handy(bei);
		const gesagt = new Set<string>();
		const ohne_neues = new Map<string, number>();
		bei.forEach((m, i) => {
			const wer = `${g} um ${(m.um - ANFANG) / SEKUNDE} s`;
			// Klingelte es, nachdem er begann, ging es um ihn, auch wenn der Text noch vom Mal davor war. Oder er zählte da schon als „davon behoben“.
			const klingelte_fuer = (x: Versuch['zeilen'][number]) => {
				const ab = begann(x);
				return bei.slice(0, i).some((v, j) => laut[j] && !v.behoben && (nennt(v, x.was, v.um >= ab ? 0 : ab) || (v.um >= ab && v.davon > 0 && v.zeilen.some((y) => art_von(y.was) === art_von(x.was)))));
			};
			for (const x of laut[i] || m.behoben ? [] : m.zeilen) if (!klingelte_fuer(x)) funde.push(`${wer}: ${x.was} ${seit(x.seit)} kommt still an, und geklingelt hat es dafür nie`);
			const male = m.zeilen.map((x) => `${x.was} seit ${x.seit}`);
			const sagt = male.flatMap((x) => (m.vorbei ? [true, false] : [m.behoben]).map((b) => `${b} ${x}`));
			// Bei „2 davon behoben“ steht nicht da, wer: Das war vielleicht neu.
			if (laut[i] && !m.davon && sagt.every((x) => gesagt.has(x)) && aufbau.abstuerze === false && !aufbau.stolpert) {
				for (const x of male) ohne_neues.set(x, (ohne_neues.get(x) ?? 0) + 1);
				// Den ersten Anlass gab es, als es neu war. Musste es der Verteiler noch einmal versuchen, kam es womöglich dazwischen schon an.
				const erlaubt = (x: string) => anlaesse.filter((a) => a.um <= m.um && a.zeilen.has(x)).reduce((n, a) => n + Math.min(a.versuche, 2), -1);
				// Ging unter der alten `nr` inzwischen etwas hinaus, worin er fehlte, oder standen sie einzeln unter verschiedenen, lässt sich daran nicht mehr erkennen, was das Gerät schon kennt. Dann klingelt es lieber einmal zu viel. Und geht dieselbe Zeile wieder auf, ist es ein neues Mal.
				// „Vorbei: …“ sagt beides, dass er brannte und dass er vorbei ist.
				const zuletzt = (x: Versuch['zeilen'][number]) => bei.slice(0, i).findLast((v) => (v.behoben === m.behoben || v.vorbei) && nennt(v, x.was, x.seit));
				const verstreut = new Set(m.zeilen.map((x) => zuletzt(x)?.inhalt!.nr)).size > 1;
				const unklar = m.zeilen.some((x) => {
					const davor = zuletzt(x);
					return (
						(davor?.unbemerkt && verstreut) ||
						(davor?.unbemerkt && versucht.some((v) => v.an === g && v.um > davor.um && v.um < m.um && v.inhalt!.nr === davor.inhalt!.nr && !nennt(v, x.was, x.seit))) ||
						zeilen.some((z) => was(z) === x.was && Date.parse(z.beginn) === x.seit && z.mal > 1)
					);
				});
				if (!unklar && male.every((x) => ohne_neues.get(x)! > erlaubt(x))) funde.push(`${wer}: ${m.zeilen[0].was} ${seit(m.zeilen[0].seit)} doppelt ${m.behoben ? 'entwarnt' : 'gemeldet'}`);
			}
			for (const x of sagt) gesagt.add(x);
		});
	}

	/*
	 * Wollte das noch jemand hören? Was gerade stumm ist oder so endete, klingelt nicht, was
	 * länger vorbei ist, nur als „Vorbei“, und nachts weckt nur, was drängt.
	 */
	const weiss_stumm = !aufbau.stolpert && (!aufbau.alertmanager || aufbau.stoerungen !== true);
	const war_stumm_um = (z: Zeile, um: number) =>
		weiss_stumm && schaltungen.some((s) => trifft(s, { name: z.name, host: z.labels.host }) && s.ab + MINUTE + ZUGABE <= um && s.bis - SEKUNDE > um && !(aufbau.alertmanager && z.labels.quelle === 'am' && genannt.get(`${was(z)} seit ${Date.parse(z.beginn)}`)! > s.ab));
	const neustart = (von: number, bis: number) => starts.some((s) => s >= von && s <= bis + ZUGABE);
	/** Lief er nur ab, weil vmalert schwieg? Bis Vink merkt, dass der wieder da ist, dauert es bis zu einer Minute. */
	const abgelaufen = (z: Zeile, um: number) => z.labels.quelle === 'am' && geschwiegen.some((s) => Date.parse(z.ende!) >= s.von && um < s.bis + MINUTE + ZUGABE);
	const erster = new Map<string, Versuch>();
	for (const m of versucht) if (m.inhalt?.nr && !erster.has(m.inhalt.nr)) erster.set(m.inhalt.nr, m);
	for (const m of post.filter((m) => m.inhalt && m.zeilen.length > 0)) {
		const wer = `${m.an} um ${(m.um - ANFANG) / SEKUNDE} s`;
		const g = empfaenger.find((g) => g.name === m.an)!;
		if (m.eilt !== (m.zeilen[0].was.includes('Rauch') && !m.behoben && !m.vorbei) && !m.zeilen[0].was.includes('Schluss')) funde.push(`${wer}: „${m.inhalt!.titel}“ ${m.eilt ? 'drängt' : 'drängt nicht'}`);
		if (g.ruhe && !m.eilt && in_ruhe(...g.ruhe, new Date(m.um)) && in_ruhe(...g.ruhe, new Date(m.um - ZUGABE))) funde.push(`${wer}: „${m.inhalt!.titel}“ weckt in der Nachtruhe`);
		const zuerst = erster.get(m.inhalt!.nr!)!;
		// Schweigt vmalert, belegt nichts, dass er vorbei ist. Nach spätestens einer Minute weiß Vink das. Nur wo der Alarm schon stand, darf auch dabeistehen, was Alertmanager selbst als vorbei nennt.
		for (const x of m.vorbei ? m.zeilen : []) {
			const brennt_noch = alle.some((a) => zeile(a) === `${x.was} seit ${x.seit}` && (a.ende === null || a.ende > m.um));
			if (brennt_noch && x.was.startsWith('am/') && !hat(m.an, (v) => v.da <= m.da && !v.behoben && !v.vorbei && nennt(v, x.was, x.seit)) && geschwiegen.some((s) => s.von + MINUTE + ZUGABE <= m.um && m.um < s.bis)) funde.push(`${wer}: „Vorbei“ zu ${x.was} ${seit(x.seit)}, und er brennt noch`);
		}
		/** Trägt sie den Text eines Mals, von dem es keine Zeile gibt, oder ging die Zeile wieder auf, weiß der Test es nicht. */
		const enden = m.zeilen.flatMap((x) => zeilen.filter((z) => was(z) === x.was && Date.parse(z.beginn) === x.seit && z.mal === 1).map((z) => (z.ende ? Date.parse(z.ende) : Infinity)));
		// Kritisches, das noch keine zwei Minuten vorbei ist, klingt auch dann noch als Alarm, solange es dort liegt. Eine Warnung löst ihr „Behoben“ ab.
		const lag_dort = m.zeilen.some((x) => {
			const als_alarm = (v: Versuch) => !v.behoben && !v.vorbei && v.zeilen.some((y) => y.was === x.was && y.seit === x.seit);
			// War es dazwischen stumm, ging es in einem neueren Mal auf, und dann kommt sein Ende zuerst dran.
			const geschaltet = schaltungen.some((s) => trifft(s, { name: m.inhalt!.titel.replace('Vorbei: ', ''), host: x.was.split('/')[2] }) && s.ab <= m.um && s.bis >= x.seit);
			return x.was.includes('Rauch') && !geschaltet && versucht.some((v) => v.an === m.an && als_alarm(v)) && !hat(m.an, (v) => v.da <= m.da && als_alarm(v)) && !entschuldigt(m.an, (v) => !v.behoben && nennt(v, x.was, 0));
		});
		if (m.vorbei && enden.length > 0 && (enden.some((e) => e > m.um) || (lag_dort && enden.every((e) => m.um - e < FRISCH - ZUGABE)))) funde.push(`${wer}: „${m.inhalt!.titel}“ ${m.zeilen.map((x) => `${x.was} ${seit(x.seit)}`)}, und das ist es noch nicht lange`);
		for (const x of m.behoben ? m.zeilen : []) {
			const alarm = (v: Versuch) => !v.behoben && (nennt(v, x.was, 0) || (v.davon > 0 && v.zeilen.some((y) => art_von(y.was) === art_von(x.was))));
			if (!hat(m.an, (v) => v.da <= m.da && alarm(v)) && !neustart(begann(x), m.um)) funde.push(`${wer}: „Behoben“ zu ${x.was} ${seit(x.seit)}, und von dem Alarm hörte es nie`);
		}
		for (const x of m.behoben ? [] : m.zeilen) {
			// Tragen zwei Zeilen denselben Text, ist womöglich die andere gemeint.
			const [z, noch_eine] = zeilen.filter((z) => was(z) === x.was && (Date.parse(z.beginn) === x.seit || zeilen_lesen(z.annotationen.description)[0].seit === x.seit));
			if (!z || noch_eine || z.mal > 1) continue;
			const erfahren = ende_erfahren.get(`${x.was} seit ${x.seit}`) ?? (z.ende && x.was.startsWith('app/') ? Date.parse(z.ende) : Infinity);
			if (neustart(Math.min(erfahren, m.um - ZUGABE), m.um)) continue;
			if (war_stumm_um(z, Math.min(m.um, erfahren))) funde.push(`${wer}: ${x.was} ${seit(x.seit)} klingelt, obwohl es ${erfahren < m.um ? 'stumm endete' : 'stumm ist'}`);
			if (aufbau.stolpert || (x.was.startsWith('am/') && am_neustarts > 0)) continue;
			const her = z.ende && erfahren + ZUGABE < m.um ? m.um - Date.parse(z.ende) : 0;
			// Schickt ein Verteiler einen kurzen zum ersten Mal, geht er als Alarm hinaus.
			const zum_ersten_mal = !x.was.startsWith('app/') && m.um - zuerst.um < 3 * ZUGABE;
			// Beim ersten Versuch stand sie womöglich noch hinter anderen an, höchstens zweimal acht Sekunden.
			const erster_versuch = versucht.find((v) => v.an === m.an && v.inhalt?.nr === m.inhalt!.nr)!.um === m.um;
			if (!m.vorbei && her > FRISCH + (erster_versuch ? 3 : 1) * ZUGABE && !zum_ersten_mal && !abgelaufen(z, m.um)) funde.push(`${wer}: ${x.was} ${seit(x.seit)} klingelt wie frisch und ist seit ${Math.round(her / SEKUNDE)} s vorbei`);
		}
	}
	for (const { name: g } of empfaenger) {
		const da = post.filter((m) => m.an === g);
		da.forEach((m, i) => {
			// Kam dazwischen ein neuer Alarm, gilt es dem.
			const seitdem = da.slice(0, i).findLastIndex((v) => !v.behoben && !v.vorbei && m.zeilen.some((x) => nennt(v, x.was, 0)));
			const vorher = da.slice(seitdem + 1, i).filter((v) => v.vorbei && !v.unbemerkt && !neustart(v.da, m.um));
			// Bei Alertmanager trägt die Zeile manchmal schon den Text vom nächsten Mal.
			if (m.behoben && !(aufbau.alertmanager && m.zeilen[0].was.startsWith('am/')) && m.zeilen.every((x) => vorher.some((v) => v.zeilen.some((y) => y.was === x.was && y.seit === x.seit)))) funde.push(`${g}: ${m.zeilen[0].was} ${seit(m.zeilen[0].seit)} hieß schon „Vorbei“, und dann noch „Behoben“`);
		});
		// Was in der Nacht liegen blieb, zählt am Morgen einmal.
		const abend = abends.get(g);
		const morgens = post.filter((m) => m.an === g && m.inhalt?.titel === 'Während der Nachtruhe');
		// Wofür es schon klingelte, das kommt höchstens still noch einmal, mit derselben `nr`.
		const gezaehlt = [...new Map(morgens.map((m) => [m.inhalt!.nr, m.inhalt!.text])).values()].reduce((n, text) => n + (text.startsWith('Eine ') ? 1 : parseInt(text)), 0);
		if (abend === undefined) continue;
		const seit_abends = (ab: number) => meldungen.filter((m) => Date.parse(m.empfangen_am) >= ab);
		// Was da noch lag, gab es erst seit zwei Minuten. Und was stumm war und nachts wieder laut wird, kommt für sich und hat im Verlauf keine eigene Zeile.
		const hoechstens = seit_abends(abend - 2 * MINUTE).filter((m) => empfaenger.length > 1 || m.zugestellt === 0).length + zeilen.filter(war_stumm).length;
		if (gezaehlt > hoechstens) funde.push(`${g}: Der Morgen zählt ${gezaehlt} Mitteilungen, es waren höchstens ${hoechstens}`);
	}
	return funde;
}

/** So lange nach seinem Ende gilt ein Alarm als frisch (eingang.ts), und so viel länger dauert es manchmal. */
const FRISCH = 2 * MINUTE;
const ZUGABE = 10 * SEKUNDE;

const LANG = Number(process.env.WUERFEL ?? 0);
const SAAT = Number(process.env.SAAT ?? 1);
const WELTEN: [string, Aufbau][] = [
	['ein Gerät', { geraete: [{}], ersatz: false, alertmanager: false, stoerungen: true }],
	['ein Gerät und der Ersatzweg', { geraete: [{}], ersatz: true, alertmanager: false, stoerungen: true }],
	['zwei Geräte, Ersatzweg und Alertmanager', { geraete: [{}, {}], ersatz: true, alertmanager: true, stoerungen: true }],
	['ein Gerät und Alertmanager', { geraete: [{}], ersatz: false, alertmanager: true, stoerungen: true }],
	['zwei Geräte und Alertmanager, und die Datenbank stolpert', { geraete: [{}, {}], ersatz: false, alertmanager: true, stoerungen: true, stolpert: 100 }],
	['zwei Geräte, und Vink stürzt nicht ab', { geraete: [{}, {}], ersatz: false, alertmanager: false, stoerungen: true, abstuerze: false }],
	['drei Geräte, jedes will etwas anderes', { geraete: [{}, { umfang: 'kritisch' }, { entwarnungen: false }], ersatz: false, alertmanager: true, stoerungen: true, abstuerze: false }],
	['zwei Geräte und Alertmanager, und nur die Geräte sind gestört', { geraete: [{}, { entwarnungen: false }], ersatz: false, alertmanager: true, stoerungen: 'geraete', abstuerze: false }],
	['zwei Geräte und Alertmanager, und vmalert schweigt manchmal', { geraete: [{}, {}], ersatz: false, alertmanager: true, vmalert: true, stoerungen: 'geraete', abstuerze: false }],
	['zwei Geräte, und in einem wird es Nacht', { geraete: [{}, { ruhe: [12, 13] }], ersatz: false, alertmanager: false, stoerungen: 'geraete', abstuerze: false, vorlauf: 50 }],
	['ein Gerät, und es wird Nacht', { geraete: [{ ruhe: [12, 13] }], ersatz: false, alertmanager: false, stoerungen: 'geraete', vorlauf: 53 }],
	['zwei Geräte, und nichts stört', { geraete: [{}, {}], ersatz: true, alertmanager: true, stoerungen: false, abstuerze: false }]
];

describe('In einer Welt, in der alles durcheinandergeht,', () => {
	it.each(WELTEN)('geht jeder laute Alarm hinaus, zu jedem Gerät, und am Ende stimmt, was dasteht: %s', async (_, aufbau) => {
		const e = await welt(SAAT, LANG || 120, aufbau);
		const funde = await pruefen(e, aufbau);
		if (funde.length > 0 && process.env.TAGEBUCH) (await import('node:fs')).writeFileSync(process.env.TAGEBUCH, [...funde, '', ...e.tagebuch, '', ...e.zeilen.map((z) => JSON.stringify(z))].join('\n'));
		expect(funde, `Startwert ${SAAT}: ${funde.length} Funde\n${funde.slice(0, 12).join('\n')}\n`).toEqual([]);
	}, LANG ? 3600_000 : 120_000);
});
