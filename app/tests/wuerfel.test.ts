/**
 * Der Würfeltest: Vink in einer erfundenen Welt, in der alles durcheinandergeht.
 * Alarme kommen und gehen, eine App, Grafana und Alertmanager melden sie auf ihre
 * Art, Push-Dienst und Ersatzweg sind langsam, hängen oder lehnen ab, Vink und
 * Alertmanager stürzen ab, jemand schaltet stumm und wieder laut. Am Ende muss
 * jeder laute Alarm hinausgegangen sein, jedes Gerät haben, was es wissen will, das
 * Letzte zu jeder Art stimmen und die Zahl am Symbol auch.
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
	return { lauf: new AsyncLocalStorage<Lauf>(), abfragen: 0, stolpern: (() => false) as () => boolean, verschicken: (async () => {}) as (g: { endpoint: string }, inhalt: string, geduld: number) => Promise<unknown> };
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
vi.mock('web-push', async (echt) => ({ ...(await echt<object>()), sendNotification: (g: { endpoint: string }, inhalt: string, o: { timeout: number }) => h.verschicken(g, inhalt, o.timeout) }));
vi.mock('$app/env/private', async (echt) => ({ ...(await echt<object>()), ...VAPID, UEBERNAHME_AM: undefined }));
vi.mock('$app/env/public', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
const { WebPushError } = (await import('web-push')) as unknown as { WebPushError: new (m: string, status: number) => Error };
const { db } = await import('#lib/server/db');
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
/** Was Vink jemandem schickte. `wie`: wie es dem Push-Dienst oder dem Ersatzweg dabei ging. */
type Versuch = { an: string; um: number; wie: Zustand; behoben: boolean; zeilen: { was: string; seit: number }[]; inhalt: Inhalt | null };
/** Und was davon ankam, um `da`, in dieser Reihenfolge. `unbemerkt`: Vink hatte da schon aufgegeben oder war abgestürzt. */
type Angekommen = Versuch & { da: number; unbemerkt: boolean };
const zeilen_lesen = (text: string) => [...text.matchAll(/^(\S+) seit (\d+)/gm)].map(([, was, seit]) => ({ was, seit: Number(seit) }));

type Zustand = 'gut' | 'langsam' | 'haengt' | 'lehnt ab' | 'gestoert' | 'drosselt' | 'reisst';
/** `gelesen`: Seit wann Vink weiß, dass jemand sie aufgehoben hat. Erreicht es Alertmanager nicht, gilt so lange der Stand von vorhin. */
type Schaltung = { id: string; name: string; host: string | null; ab: number; bis: number; gelesen?: number };

/** Was ein Gerät wissen will. Ohne Angabe alles. */
type Geraet = { umfang?: 'kritisch'; entwarnungen?: false };
type Aufbau = { geraete: Geraet[]; ersatz: boolean; alertmanager: boolean; stoerungen: boolean; abstuerze?: false; /** Jede wievielte Abfrage scheitert. */ stolpert?: number };

async function welt(saat: number, schritte: number, { geraete, ersatz, alertmanager, stoerungen, abstuerze, stolpert }: Aufbau) {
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
	const zustand: Record<string, Zustand> = { ersatz: 'gut', am: 'gut' };
	const empfaenger = geraete.map((g, i) => ({ name: `geraet${i + 1}`, ...g }));
	for (const g of empfaenger) zustand[g.name] = 'gut';

	/* Push-Dienst, Ersatzweg und Alertmanager antworten, wie es ihnen geht. */
	h.verschicken = async (g, inhalt, geduld) => {
		const l = h.lauf.getStore()!;
		if (l.tot) return nie();
		const an = g.endpoint.split('/').at(-1)!;
		const wie = zustand[an];
		const m = JSON.parse(inhalt) as Inhalt;
		const v: Versuch = { an, um: jetzt, wie, behoben: m.titel.startsWith('Behoben: '), zeilen: zeilen_lesen(m.text), inhalt: m };
		versucht.push(v);
		const kurz = `„${m.titel}“ ${v.zeilen.map((x) => `${x.was} seit ${(x.seit - ANFANG) / SEKUNDE}`)} (${m.nr?.slice(0, 4)})`;
		if (!['gut', 'langsam'].includes(wie)) notiz(`${an} (${wie}) bekommt nicht ${kurz}`);
		if (wie === 'haengt') return nie();
		const dauer = wie === 'langsam' ? 3 * SEKUNDE : 50;
		await warten(dauer);
		if (wie === 'reisst') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
		if (wie === 'lehnt ab') throw new WebPushError('abgelehnt', 403);
		if (wie === 'drosselt') throw new WebPushError('zu viele', 429);
		if (wie === 'gestoert') throw new WebPushError('gestört', 503);
		post.push({ ...v, da: jetzt, unbemerkt: l.tot || dauer > geduld });
		notiz(`${an} bekommt ${kurz}`);
		// Angekommen ist es, aber wer tot ist, erfährt es nicht mehr.
		return l.tot ? nie() : {};
	};
	const antworten = async (wer: string, antwort: () => object | undefined, signal?: AbortSignal | null) => {
		const l = h.lauf.getStore()!;
		if (l.tot) return nie();
		const abbruch = new Promise<never>((_, nein) => signal?.addEventListener('abort', () => nein(signal.reason)));
		abbruch.catch(() => undefined);
		const z = zustand[wer];
		if (z === 'haengt') return abbruch;
		if (z === 'lehnt ab' || z === 'reisst') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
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
	function verteiler(quelle: Quelle, schicken: ReturnType<typeof webhook>, version: string) {
		const kennt = new Map<string, Alarm>();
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
				gut = false;
				for (let versuch = 0; versuch < 6 && !gut && meine === runde; versuch++) {
					if (versuch > 0) await warten(2 ** versuch * SEKUNDE);
					if (meine === runde) gut = await schicken({ version, groupKey: `${quelle}:${name}`, status: feuernd.size ? 'firing' : 'resolved', groupLabels: { alertname: name }, commonLabels: {}, commonAnnotations: { summary: name }, alerts });
				}
				if (gut) protokoll.set(name, { feuernd, behoben, um: jetzt });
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
				if (laeuft.has(a.name)) return;
				laeuft.add(a.name);
				const meine = runde;
				stellen(() => void spuelen(a.name, meine), 10 * SEKUNDE);
			},
			neu_starten() {
				runde++;
				kennt.clear();
				laeuft.clear();
			}
		};
	}

	/* Vink selbst */
	type Vink = Pick<typeof import('#lib/server/eingang'), 'stand_lesen' | 'stand_uebernehmen' | 'takt' | 'webhook_annehmen'> & Pick<typeof import('#lib/server/alarme'), 'abgleichen'> & { eingang_lesen: typeof import('#lib/server/text').eingang_lesen };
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
		const v = await h.lauf.run(l, async () => ({ ...(await import('#lib/server/eingang')), abgleichen: (await import('#lib/server/alarme')).abgleichen, eingang_lesen: (await import('#lib/server/text')).eingang_lesen }));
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
			jede_minute(() => v.takt({ nachholen: true }), 4 * SEKUNDE);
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
	const vorbei = (trifft_zu: (a: Alarm) => boolean) => {
		for (const a of alle) if (trifft_zu(a) && !ende_erfahren.has(zeile(a))) ende_erfahren.set(zeile(a), jetzt);
	};
	/** Schickt einen Webhook wie über die Leitung und sagt, ob Vink ihn annahm (routes/eingang). */
	const webhook = (absender: string) => async (koerper: { alerts: ReturnType<typeof als_json>[] } & Record<string, unknown>) => {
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
			const p: Angekommen = { an: 'ersatz', um: jetzt, wie: zustand.ersatz, da: jetzt, unbemerkt: true, behoben: e.status === 'resolved', zeilen, inhalt: null };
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
		if (pathname === '/api/v2/status') return antworten('am', () => ({ uptime: new Date(am_seit).toISOString() }), init.signal);
		const aufgehoben = schaltungen.filter((s) => s.bis <= jetzt && !s.gelesen);
		const r = await antworten('am', () => schaltungen.map((s) => ({ id: s.id, matchers: abgleicher(s), startsAt: new Date(s.ab).toISOString(), endsAt: new Date(s.bis).toISOString(), updatedAt: new Date(s.ab).toISOString(), createdBy: 'anna', comment: 'Test', status: { state: s.bis > jetzt ? 'active' : 'expired' } })), init.signal);
		if (r.ok) for (const s of aufgehoben) s.gelesen ??= jetzt;
		return r;
	});

	/* Einrichten */
	await db.execute(sql`truncate table benutzer, push_anmeldung, alarm, meldung, stummschaltung, verbindung restart identity cascade`);
	const [{ id: person }] = await abfragen<{ id: string }>(sql`insert into benutzer (benutzername, anzeigename) values ('anna', 'Anna') returning id`);
	for (const g of empfaenger) await db.execute(sql`insert into push_anmeldung (benutzer_id, endpunkt, p256dh, auth, geraetename, umfang, entwarnungen) values (${person}, ${`https://push.example.org/${g.name}`}, 'p', 'a', ${g.name}, ${g.umfang ?? 'alle'}, ${g.entwarnungen ?? true})`);
	if (ersatz) await db.execute(sql`insert into verbindung (dienst, url) values ('ersatz', 'http://ersatz.example.org/hook')`);
	if (alertmanager) await db.execute(sql`insert into verbindung (dienst, url) values ('alertmanager', 'http://am.example.org')`);
	await vink_starten();

	/* Was geschehen kann */
	const quellen: Quelle[] = ['app', 'grafana', 'am'];
	const beginnen = (q = w.aus(quellen)) => {
		const a: Alarm = { quelle: q, name: w.aus([`${q}Rauch`, `${q}Platte`, `${q}Tor`]), host: w.aus(['a', 'b', 'c']), schwere: 'warning', beginn: Math.floor(jetzt), ende: null };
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
	};
	const weitersagen = (a: Alarm) => {
		if (a.quelle === 'app') w.mal(0.8) && void stand_schicken();
		else (a.quelle === 'am' ? am : grafana).aufnehmen(a);
	};
	const stand_schicken = () =>
		rufen((v) => v.stand_uebernehmen('schluessel:app', v.stand_lesen({ alarme: laufend('app').map((a) => ({ labels: labels(a), annotations: { summary: a.name, description: zeile(a) }, startsAt: new Date(a.beginn).toISOString() })) }))).catch((f) => notiz(`Stand: ${(f as Error).message}`));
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
	// Prometheus und Grafana schicken jede Minute, was noch feuert.
	const auffrischen = () => {
		for (const a of laufend('am')) am.aufnehmen(a);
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
			const wer = w.aus([...namen, ...namen, 'ersatz', 'am']);
			zustand[wer] = w.aus<Zustand>(['gut', 'gut', 'gut', 'langsam', 'haengt', 'haengt', 'lehnt ab', 'gestoert', 'drosselt', 'reisst']);
			notiz(`${wer}: ${zustand[wer]}`);
		} else if (stoerungen && x < 98.5) {
			if (abstuerze ?? true) await abstuerzen();
		} else if (stoerungen) am_neustart();
		await vergehen(w.aus([0, 0.05, 1, 5, 20, 60]) * w.bis(1) * SEKUNDE);
	}

	/* Alles wird wieder gut, und die Zeit heilt, was offen ist. */
	notiz('Alles ist wieder gut');
	h.stolpern = () => false;
	for (const wer in zustand) zustand[wer] = 'gut';
	for (const s of schaltungen) s.bis = Math.min(s.bis, Math.floor(jetzt));
	if (!alertmanager) await db.execute(sql`update stummschaltung set ende = least(ende, ${new Date(jetzt).toISOString()}::timestamptz)`);
	void stand_schicken();
	await vergehen(45 * MINUTE);
	// Die Zahl am Symbol kommt mit der nächsten Mitteilung.
	alle.push({ quelle: 'app', name: 'Schluss', host: 'z', schwere: 'critical', beginn: Math.floor(jetzt), ende: null });
	void stand_schicken();
	await vergehen(20 * SEKUNDE);

	const zeilen = await abfragen<Zeile>(sql`select * from alarm order by id`);
	vink!.l.sterben();
	wecker = [];
	return { post, versucht, starts, zeilen, schaltungen, trifft, ende_erfahren, tagebuch, empfaenger, am_neustarts, w };
}
type Zeile = { id: number; name: string; schwere: string; zustand: string; unterdrueckt: boolean; beginn: string; ende: string | null; labels: { host: string; quelle: Quelle }; absender: string; meldungen: number; gemeldet_am: string | null; entwarnung_offen?: boolean };

/** Was am Ende auf einem Gerät steht: der echte Service Worker, davor eine Mitteilungszentrale wie die von iOS. */
async function handy(eingetroffen: Angekommen[]) {
	let zentrale: { titel: string; marke: string; daten: unknown; close: () => void }[] = [];
	let zahl: number | null = null;
	/** Mit welcher Mitteilung es klingelte. */
	const klingelte: (string | undefined)[] = [];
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
		hoert.push({ data: { json: () => inhalt }, waitUntil: (p: Promise<unknown>) => (fertig = p) });
		await fertig;
	}
	return { zentrale, zahl, klingelte };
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
async function pruefen({ post, versucht, starts, zeilen, schaltungen, trifft, ende_erfahren, empfaenger, am_neustarts, w }: Ergebnis, aufbau: Aufbau): Promise<string[]> {
	const funde: string[] = [];
	const art = (z: Zeile) => `${z.labels.quelle}/${z.name}`;
	const was = (z: Zeile) => `${art(z)}/${z.labels.host}`;
	const seit = (ms: number) => `seit ${(ms - ANFANG) / SEKUNDE} s`;
	const nennt = (m: Versuch, x: string, ab: number) => m.zeilen.some((y) => y.was === x && y.seit >= ab);
	const feuert = (z: Zeile) => z.zustand === 'feuert' && !z.unterdrueckt;
	const hat = (g: string, welche: (m: Angekommen) => boolean) => post.some((m) => m.an === g && welche(m));
	/**
	 * Muss dieses Gerät keine davon haben? Es lehnte sie ab, oder sie gingen über den
	 * Ersatzweg. Oder Vink stürzte danach ab: Was Geräten fehlt, steht nur im Speicher.
	 */
	const entschuldigt = (g: string, welche: (m: Versuch) => boolean, ab = 0) =>
		versucht.some((m) => m.an === g && m.wie === 'lehnt ab' && m.um >= ab && welche(m)) || post.some((m) => m.an === 'ersatz' && m.da >= ab && welche(m)) || !versucht.some((m) => m.um >= starts.at(-1)! && welche(m));
	const war_stumm = (z: Zeile) => {
		const beginn = Date.parse(z.beginn);
		const bis = z.ende ? Math.max(Date.parse(z.ende), ende_erfahren.get(`${was(z)} seit ${beginn}`) ?? 0) : Infinity;
		return schaltungen.some((s) => trifft(s, { name: z.name, host: z.labels.host }) && s.bis > s.ab && s.ab <= bis && (s.gelesen ?? Infinity) >= beginn);
	};

	for (const z of zeilen) {
		const beginn = Date.parse(z.beginn);
		// Was Vink nur aus der Liste von Alertmanager kennt, hat der noch nicht gemeldet.
		const nur_gelistet = z.labels.quelle === 'am' && aufbau.alertmanager && z.meldungen === 0 && z.gemeldet_am !== null;
		if (!nur_gelistet && !war_stumm(z) && !post.some((m) => !m.behoben && nennt(m, was(z), beginn))) {
			// Alertmanager hält zwei Male kurz hintereinander für eins. Dann genügt, dass bis dahin die Mitteilung vom vorigen noch dastand, soweit Vink das wissen kann.
			const zuerst = versucht.find((m) => nennt(m, was(z), beginn))?.um ?? Infinity;
			const davor = post.findLast((m) => !m.unbemerkt && m.da < zuerst && nennt(m, was(z), 0) && !nennt(m, was(z), beginn));
			if (z.labels.quelle !== 'am' || !aufbau.alertmanager || !davor || davor.behoben) funde.push(`${was(z)} ${seit(beginn)}: nie gemeldet`);
		}
		if (feuert(z) && !nur_gelistet) {
			const davon = (m: Versuch) => !m.behoben && nennt(m, was(z), beginn);
			const wer = new Set(post.filter(davon).map((m) => m.an));
			if (wer.size === 0) funde.push(`${was(z)} ${seit(beginn)}: feuert noch, und niemand weiß es`);
			// Wer es weiß, hörte davon auch nichts anderes mehr. Ein früheres Mal darf noch nachkommen, wenn das jetzige daneben stehen bleibt.
			for (const an of wer) {
				const letzte = post.findLast((m) => m.an === an && nennt(m, was(z), 0))!;
				if (!davon(letzte) && (letzte.behoben || !letzte.inhalt?.daneben)) funde.push(`${an}: ${was(z)} ${seit(beginn)} feuert noch, zuletzt hieß es ${letzte.behoben ? '„Behoben“' : 'das Mal davor'}`);
			}
		}
		if (z.entwarnung_offen || (feuert(z) && z.gemeldet_am === null && z.absender !== 'alertmanager')) funde.push(`${was(z)} ${seit(beginn)}: steht noch aus`);
	}

	// Antwortet ein Gerät wieder, hat es am Ende jeden Alarm, der noch feuert, und jeden kritischen, auch wenn ein anderes ihn längst hatte.
	for (const z of zeilen.filter((z) => !war_stumm(z) && (feuert(z) || z.schwere === 'critical'))) {
		const davon = (m: Versuch) => !m.behoben && nennt(m, was(z), Date.parse(z.beginn));
		if (!versucht.some(davon)) continue;
		for (const g of empfaenger.filter((g) => g.umfang !== 'kritisch' || z.schwere === 'critical'))
			if (!hat(g.name, davon) && !entschuldigt(g.name, davon)) funde.push(`${g.name}: ${was(z)} ${seit(Date.parse(z.beginn))} kam dort nie an${feuert(z) ? ' und feuert noch' : ''}`);
	}

	// Keine Entwarnung für etwas, wovon niemand wusste.
	post.forEach((m, i) => {
		for (const x of m.behoben ? m.zeilen : []) {
			if (!post.slice(0, i).some((v) => !v.behoben && nennt(v, x.was, 0))) funde.push(`${x.was} ${seit(x.seit)}: „Behoben“ ohne Alarm davor`);
		}
	});

	// Wo nichts mehr feuert, war das Letzte „Behoben“. Wer stumm endet, endet still, und was Alertmanager bei einem Neustart vergaß, meldet er nicht als vorbei.
	const ruhige = [...new Set(zeilen.map(art))].filter((a) => {
		const von = zeilen.filter((z) => art(z) === a);
		return !von.some((z) => z.zustand === 'feuert') && !schaltungen.some((s) => s.name === von[0].name) && !(von[0].labels.quelle === 'am' && am_neustarts > 0);
	});
	const von_art = (a: string) => post.filter((m) => m.zeilen.some((x) => x.was.startsWith(`${a}/`)));
	/** Kommt dieselbe Mitteilung auf dem nächsten Gerät später an, war sie trotzdem schon gesagt. */
	const zuerst_da = (m: Angekommen) => Math.min(...post.filter((x) => x === m || (m.inhalt && x.inhalt?.nr === m.inhalt.nr)).map((x) => x.da));
	for (const a of ruhige) {
		const alarm = Math.max(0, ...von_art(a).filter((m) => !m.behoben).map(zuerst_da));
		if (alarm > 0 && !von_art(a).some((m) => m.behoben && m.da >= alarm)) funde.push(`${a}: alles vorbei, zuletzt hieß es Alarm`);
	}

	const zahl = zeilen.filter(feuert).length;
	for (const { name: g, entwarnungen } of empfaenger) {
		const eingetroffen = post.filter((m) => m.an === g);
		// Der Push-Dienst liefert auch einmal in falscher Reihenfolge.
		const vertauscht = eingetroffen.map((m, i) => ({ m, um: i + w.bis(3) })).sort((a, b) => a.um - b.um).map((x) => x.m);
		for (const [wie, folge] of [['', eingetroffen], [', vertauscht', vertauscht]] as const) {
			// Ließ sich gleich nach dem Start nicht zählen, fehlt die Folge, und es gilt, was zuletzt ankommt.
			if (wie && folge.some((m) => m.inhalt?.folge === undefined)) continue;
			const da = await handy(folge);
			if (da.zahl !== zahl) funde.push(`${g}${wie}: am Symbol steht ${da.zahl}, es feuern ${zahl}`);
			if (new Set(da.klingelte).size < da.klingelte.length) funde.push(`${g}${wie}: klingelt zweimal für dieselbe Mitteilung`);
			for (const a of entwarnungen === false ? [] : ruhige) {
				const behoben = (m: Versuch) => m.behoben && m.zeilen.some((x) => x.was.startsWith(`${a}/`));
				const alarm = von_art(a).findLast((m) => m.an === g && !m.behoben);
				// Wen das „Behoben“ auf einem anderen Weg erreichte oder wer es ablehnte, dem bleibt der Alarm stehen, wenn er ihn da schon hatte.
				if (alarm && !hat(g, (m) => behoben(m) && m.da >= alarm.da) && entschuldigt(g, behoben, alarm.da)) continue;
				// Stolpert die Datenbank bei der Frage, ob daneben noch etwas feuert, lässt Vink im Zweifel stehen, was dasteht.
				if (aufbau.stolpert && von_art(a).findLast((m) => m.an === g)?.inhalt?.daneben) continue;
				const steht = da.zentrale.filter((m) => m.marke.endsWith(a.split('/')[1]) && !m.titel.startsWith('Behoben: '));
				if (steht.length) funde.push(`${g}${wie}: „${steht[0].titel}“ steht noch da, obwohl alles vorbei ist`);
			}
		}
	}

	// Jede Mitteilung einer App sagt etwas Neues, außer Vink wusste nicht, dass die vorige ankam. Nach einem Absturz weiß es das oft nicht.
	for (const { name: g } of aufbau.abstuerze === false && !aufbau.stolpert ? empfaenger : []) {
		const gesagt = new Set<string>();
		const verschieden = [...new Map(post.filter((m) => m.an === g && m.zeilen.some((x) => x.was.startsWith('app/'))).map((m) => [m.inhalt!.nr, m])).values()];
		for (const m of verschieden) {
			const neu = m.zeilen.map((x) => `${m.behoben} ${x.was} ${x.seit}`).filter((x) => !gesagt.has(x));
			if (neu.length === 0) funde.push(`${g}: ${m.zeilen[0].was} ${seit(m.zeilen[0].seit)} doppelt ${m.behoben ? 'entwarnt' : 'gemeldet'}`);
			for (const x of m.unbemerkt ? [] : neu) gesagt.add(x);
		}
	}
	return funde;
}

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
