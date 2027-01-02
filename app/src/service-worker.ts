/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/**
 * Service Worker von Vink: nur Mitteilungen, kein Zwischenspeicher.
 * Eine Alarm-App, die ohne Netz einen alten Stand als „Alles ruhig“
 * zeigt, wäre schlimmer als eine, die sagt, dass sie nichts weiß.
 *
 * Genau das sagt sie auch: Scheitert das Öffnen einer
 * Seite am Netz, kommt statt Safaris Fehlerseite eine eigene, im Stil
 * der App, ohne alten Stand. Sie versucht es von selbst wieder, sobald
 * das Netz zurück ist, in den ersten Sekunden öfter: Nach einem Tipp auf
 * eine Mitteilung wacht es oft erst nach der App auf. Dasselbe, wenn der Proxy davor mit 502 bis 504
 * antwortet, weil Vink gerade neu startet: Die App vom Home-Bildschirm hat
 * keinen Neu-laden-Knopf, seine leere Seite bliebe für immer stehen.
 *
 * SvelteKit meldet ihn selbst an; der Weg `/service-worker.js` ist in
 * hooks.server.ts offen.
 */
import { aelter, danach_gilt, PUSH_FRIST_MS, schon_ueberholt, ueberholt, type Gezaehlt } from '#lib/marke';

const sw = self as unknown as ServiceWorkerGlobalScope;

type Nutzlast = {
	titel: string;
	text?: string;
	pfad?: string;
	/** Daran erkennt die Seite sie in der Mitteilungszentrale wieder (lib/angetippt.ts). */
	nr?: string;
	/** Auch unter jeder dieser Nummern ging schon alles hinaus, wofür es klingeln soll. */
	auch?: string[];
	marke?: string;
	/** Von derselben Alarmart feuert noch etwas, das hier nicht vorkommt (lib/marke.ts). */
	daneben?: boolean;
	aktiv?: number;
	schwere?: string;
	/** Die wievielte Mitteilung das ist (lib/marke.ts). Fehlt bei einer älteren Fassung des Servers, dann gilt jede als neu. */
	folge?: number;
	/** Bei welcher Nummer Vink stand, für offene Seiten (lib/frische.ts). */
	stand?: string;
};

sw.addEventListener('install', () => {
	void sw.skipWaiting();
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(sw.clients.claim());
});

const OHNE_NETZ = `<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f2f2f7">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000000">
<title>Keine Verbindung – Vink</title>
<style>
:root{color-scheme:light dark;--grund:#f2f2f7;--text:#000;--zweit:#6c6c70;--akzent-voll:#3a3a3c;--text-auf-voll:#fff}
@media (prefers-color-scheme:dark){:root{--grund:#000;--text:#fff;--zweit:#98989f;--akzent-voll:#636366}}
@media (prefers-contrast:more){:root{--akzent-voll:#1c1c1e}}
@media (prefers-contrast:more) and (prefers-color-scheme:dark){:root{--akzent-voll:#f2f2f7;--text-auf-voll:#1c1c1e}}
html,body{margin:0;height:100%;background:var(--grund);color:var(--text);font:-apple-system-body;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif}
main{min-height:100%;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:12px;padding:max(24px,env(safe-area-inset-top)) 32px max(24px,env(safe-area-inset-bottom))}
svg{width:56px;height:56px;color:var(--zweit)}
h1{font-size:1.4em;margin:8px 0 0}
p{margin:0;color:var(--zweit);max-width:22rem;line-height:1.4}
button{margin-top:12px;min-height:44px;padding:0 24px;border:0;border-radius:999px;background:var(--akzent-voll);color:var(--text-auf-voll);font:inherit;font-weight:600}
button:active{opacity:.6}
</style></head>
<body><main>
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1" fill="currentColor"/><path d="M3 3l18 18"/></svg>
<h1>Keine Verbindung</h1>
<p>Vink erreicht den Server gerade nicht, deshalb steht hier kein alter Stand. Mitteilungen kommen davon unabhängig weiter an.</p>
<button onclick="location.reload()">Erneut versuchen</button>
</main>
<script>navigator.serviceWorker.addEventListener('message',e=>{if(e.data&&e.data.art==='oeffnen')location.href=e.data.pfad});addEventListener('online',()=>location.reload());const nachsehen=()=>navigator.onLine&&fetch('/gesundheit',{cache:'no-store'}).then(a=>a.ok&&location.reload()).catch(()=>{});for(const s of [1,3,6])setTimeout(nachsehen,s*1000);setInterval(nachsehen,15000)</script>
</body></html>`;

const ohne_netz = () => new Response(OHNE_NETZ, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
/** Vink kennzeichnet seine eigenen Seiten, auch seine Fehlerseiten mit 503. Ohne das Zeichen antwortet der Proxy davor. */
const vom_proxy = (a: Response) => [502, 503, 504].includes(a.status) && !a.headers.has('x-sveltekit-page');

sw.addEventListener('fetch', (event) => {
	const anfrage = event.request;
	if (anfrage.mode !== 'navigate' || anfrage.method !== 'GET') return;
	if (new URL(anfrage.url).origin !== sw.location.origin) return;
	event.respondWith(fetch(anfrage).then((a) => (vom_proxy(a) ? ohne_netz() : a), ohne_netz));
});

/** Nie länger als eine halbe Sekunde: Der Alarm geht vor. */
const bald = <T>(tun: () => Promise<T>): Promise<T | undefined> => Promise.race([tun().catch(() => undefined), new Promise<undefined>((um) => setTimeout(um, 500))]);

/**
 * Was je Marke gilt, und welche Folge die höchste war, für die Zahl am Symbol. Im Speicher
 * allein genügt es nicht: Zwischen zwei Mitteilungen beendet iOS den Service
 * Worker. Lässt es sich nicht lesen, gilt eine Mitteilung als neu.
 */
const im_speicher = new Map<string, unknown>();
const ablage = () => caches.open('vink-mitteilungen');
const stelle = (was: string) => `/mitteilungen/${encodeURIComponent(was)}`;
async function gemerkt<T>(was: string): Promise<T | undefined> {
	if (!im_speicher.has(was)) im_speicher.set(was, await bald(async () => (await (await ablage()).match(stelle(was)))?.json()));
	return im_speicher.get(was) as T | undefined;
}
async function merken(was: string, wert: unknown) {
	im_speicher.set(was, wert);
	await bald(async () => (await ablage()).put(stelle(was), new Response(JSON.stringify(wert))));
}

/**
 * Nimmt weg, was die neue überholt. iOS tut das nicht von selbst, auch
 * nicht bei gleicher Marke. Vor dem Zeigen: Danach träfe es in anderen
 * Browsern die neue.
 */
const aufraeumen = (neu: { marke: string; pfad: string; daneben?: boolean; folge?: number }) =>
	bald(async () => {
		for (const n of await sw.registration.getNotifications({ tag: neu.marke })) {
			const da = n.data as { pfad?: string; folge?: number } | null;
			if (ueberholt({ marke: n.tag, pfad: da?.pfad ?? '' }, neu) && !aelter(neu.folge ?? Infinity, da?.folge ?? 0)) n.close();
		}
	});

type Fertig = Nutzlast & { marke: string; pfad: string };

/** `still`: Sie steht schon da und soll nur noch einmal gezeigt werden. */
async function hinstellen(d: Fertig, still = false) {
	await aufraeumen(d);
	// `renotify` und `navigate` kennen die Typen nicht überall.
	const angaben = {
		body: d.text,
		icon: '/symbol-192.png',
		badge: '/symbol-192.png',
		data: { pfad: d.pfad, nr: d.nr, folge: d.folge },
		tag: d.marke,
		...(still ? { silent: true } : { renotify: true })
	} as NotificationOptions;
	// Mit `navigate` öffnet iOS die Seite selbst. Ohne fragt es den Service
	// Worker, und läuft Vink schon, geht der Tipp dabei verloren (WebKit 268797).
	const mit_ziel = { ...angaben, navigate: new URL(d.pfad, sw.location.origin).href } as NotificationOptions;
	try {
		await sw.registration.showNotification(d.titel, mit_ziel);
	} catch {
		// Lieber eine Mitteilung ohne Ziel als gar keine.
		await sw.registration.showNotification(d.titel, angaben);
	}
}

const nav = sw.navigator as WorkerNavigator & {
	setAppBadge?: (n: number) => Promise<void>;
	clearAppBadge?: () => Promise<void>;
};
/** Es gilt die jüngste Mitteilung, nicht die, die zuletzt ankam. Nennt sie keine Zahl, bleibt die am Symbol stehen: Eine ältere weiß es erst recht nicht besser. */
async function zahl_setzen({ aktiv, folge }: Nutzlast) {
	if (folge !== undefined) {
		if (aelter(folge, (await gemerkt<number>('zahl')) ?? 0)) return;
		await merken('zahl', folge);
	}
	if (typeof aktiv !== 'number') return;
	await (aktiv > 0 ? nav.setAppBadge?.(aktiv) : nav.clearAppBadge?.())?.catch(() => undefined);
}

// Ältere Service Worker speicherten nur die Nummer.
type Klang = string | { nr: string; um: number };

/**
 * Jede Mitteilung muss zu sehen sein, sonst nimmt iOS die Erlaubnis zurück.
 * Kommt eine zu spät, steht deshalb noch einmal da, was inzwischen gilt, still.
 */
async function zeigen(d: Fertig) {
	const { folge } = d;
	if (folge === undefined) return hinstellen(d);
	const m = { ...d, folge };
	const [da = [], klangen = []] = await Promise.all([gemerkt<(Fertig & Gezaehlt)[]>(`marke ${d.marke}`), gemerkt<Klang[]>('klangen')]);
	const gilt = schon_ueberholt(m, da);
	if (gilt) return hinstellen(gilt, true);
	// Bekam Vink vom Push-Dienst keine Antwort, schickt es dieselbe noch einmal. Klang sie hier schon, bleibt sie still, auch wenn inzwischen eine andere dasteht.
	const nummern = new Set([m.nr, ...(m.auch ?? [])]);
	const klang = klangen.some((k) => nummern.has(typeof k === 'string' ? k : k.nr));
	// Erst zeigen: Beendet iOS den Service Worker mittendrin, soll sie nicht als gezeigt gelten.
	await hinstellen(m, klang);
	await merken(`marke ${d.marke}`, danach_gilt(m, da).slice(0, 20));
	if (m.nr && !klang) {
		// In der Zustellfrist können beliebig viele andere klingeln. Die letzten fünfzig bleiben auch danach.
		const um = Date.now();
		const behalten = klangen.filter((k, i) => i < 49 || (typeof k !== 'string' && um - k.um <= PUSH_FRIST_MS));
		await merken('klangen', [{ nr: m.nr, um }, ...behalten]);
	}
}

/** Offene Seiten erfahren es auch von hier: Ist ihre Leitung weg, wüssten sie sonst nichts davon. */
const seiten_sagen = (stand?: string) =>
	bald(async () => {
		for (const f of await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })) f.postMessage({ art: 'gemeldet', stand });
	});

/** Eine nach der anderen, sonst sähen zwei denselben Stand. Hängt eine, warten die übrigen nicht auf sie. */
let reihe: Promise<unknown> = Promise.resolve();

sw.addEventListener('push', (event) => {
	// Ohne lesbare Nutzlast lieber eine schlichte Meldung als gar keine:
	// `userVisibleOnly` ist Pflicht, ein stiller Push kostet die Erlaubnis.
	let daten: Nutzlast = { titel: 'Vink' };
	try {
		if (event.data) daten = { ...daten, ...(event.data.json() as Nutzlast) };
	} catch {
		daten = { titel: 'Vink', text: event.data?.text() };
	}
	const d = { ...daten, pfad: daten.pfad ?? '/aktiv', marke: daten.marke ?? 'vink' };
	const fertig = reihe.then(() => Promise.all([zeigen(d), zahl_setzen(d), seiten_sagen(d.stand)]));
	reihe = Promise.race([fertig.catch(() => undefined), new Promise((um) => setTimeout(um, 3000))]);
	event.waitUntil(fertig);
});

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const pfad = (event.notification.data?.pfad as string | undefined) ?? '/aktiv';

	event.waitUntil(
		(async () => {
			const fenster = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			// Läuft Vink schon, wird dieses Fenster nach vorn geholt und
			// wechselt selbst zum Alarm (routes/+layout.svelte): ohne neues
			// Laden der ganzen Seite, mit dem Einschieben wie beim Tippen.
			for (const f of fenster) {
				if (new URL(f.url).origin === sw.location.origin) {
					// Lässt es sich nicht nach vorn holen, soll es trotzdem dort stehen, wenn man es öffnet.
					await f.focus().catch(() => undefined);
					f.postMessage({ art: 'oeffnen', pfad });
					return;
				}
			}
			await sw.clients.openWindow(pfad);
		})()
	);
});
