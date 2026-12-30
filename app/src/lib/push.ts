/**
 * Mitteilungen auf diesem Gerät an- und abmelden.
 *
 * Die Gegenseite steht in lib/server/push.ts. Hier geht es nur um das
 * eine Gerät, vor dem gerade jemand sitzt: Erlaubnis holen, beim
 * Push-Dienst des Browsers anmelden, die Anmeldung an Vink schicken.
 *
 * Auf dem iPhone geht das **nur in der installierten Fassung**. Im
 * Safari-Tab fehlt `PushManager` ganz, deshalb prüfen wir das und
 * sagen es, statt an einer Erlaubnisabfrage zu scheitern, die nie
 * erscheint.
 */

export type Zustand =
	/** Der Browser kann kein Push (iPhone im Tab, alte Fassung). */
	| 'unmoeglich'
	/** Der Server hat keine VAPID-Schlüssel. */
	| 'nicht_eingerichtet'
	/** Möglich, aber dieses Gerät ist nicht angemeldet. */
	| 'aus'
	/** Angemeldet, Mitteilungen kommen an. */
	| 'an'
	/** Der Nutzer hat die Erlaubnis verweigert – nur in den
	 *  Systemeinstellungen zurückzunehmen, nicht von hier. */
	| 'verweigert';

export function push_moeglich(): boolean {
	return (
		typeof window !== 'undefined' &&
		'serviceWorker' in navigator &&
		'PushManager' in window &&
		'Notification' in window
	);
}

/**
 * Ohne https gibt der Browser Mitteilungen nirgends frei, auch nicht vom Home-Bildschirm. Ausgenommen ist nur der
 * Rechner selbst (localhost).
 */
export const ohne_https = (): boolean => typeof window !== 'undefined' && !window.isSecureContext;

/**
 * Läuft Vink vom Home-Bildschirm? Auf dem iPhone ist das die
 * Voraussetzung für Mitteilungen.
 */
export function als_app_installiert(): boolean {
	if (typeof window === 'undefined') return false;
	return (
		window.matchMedia('(display-mode: standalone)').matches ||
		// Safari auf iOS kennt `display-mode` erst spät, aber immer `standalone`.
		(navigator as unknown as { standalone?: boolean }).standalone === true
	);
}

/**
 * Grober Name fürs Wiedererkennen in der Liste.
 *
 * **Das iPad lügt.** Seit iPadOS 13 meldet Safari dort eine
 * Macintosh-Kennung („Desktop-Website“). Unterscheiden lässt es sich am
 * Touch: Ein echter Mac meldet `maxTouchPoints` 0, ein iPad 5.
 */
function geraetename(): string {
	const ua = navigator.userAgent;
	if (/iPhone/.test(ua)) return 'iPhone';
	if (/iPad/.test(ua)) return 'iPad';
	if (/Android/.test(ua)) return 'Android';
	if (/Macintosh/.test(ua)) {
		return navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac';
	}
	if (/Windows/.test(ua)) return 'Windows';
	return 'Gerät';
}

/** Der VAPID-Schlüssel kommt als base64url und muss als Bytes rein. */
function schluessel_lesen(base64url: string): Uint8Array {
	const gefuellt = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4))
		.replace(/-/g, '+')
		.replace(/_/g, '/');
	const roh = atob(gefuellt);
	return Uint8Array.from([...roh].map((z) => z.charCodeAt(0)));
}

async function anmeldung_holen(): Promise<PushSubscription | null> {
	// Ohne erteilte Erlaubnis gibt es keine Anmeldung. Die Frage danach
	// kann in WebKit hängen, deshalb gar nicht erst stellen.
	if (!push_moeglich() || Notification.permission !== 'granted') return null;
	const registrierung = await navigator.serviceWorker.getRegistration();
	return (await registrierung?.pushManager.getSubscription()) ?? null;
}

/** Was ohne Warten feststeht. `null`: Dazu muss der Browser erst nach der Anmeldung sehen. */
function gleich_klar(eingerichtet: boolean): Zustand | null {
	if (!push_moeglich()) return 'unmoeglich';
	if (!eingerichtet) return 'nicht_eingerichtet';
	if (Notification.permission === 'denied') return 'verweigert';
	return Notification.permission === 'granted' ? null : 'aus';
}

const angemeldet = (hier: string | null, bekannt: string[]): Zustand => (hier && bekannt.includes(hier) ? 'an' : 'aus');

/**
 * Was auf diesem Gerät gerade gilt – ohne etwas zu verändern. `bekannt` sind
 * die Endpunkte, an die Vink schickt: Hat der Push-Dienst das Gerät
 * abgemeldet, weiß der Browser davon nichts, und es käme nie etwas an.
 */
export async function zustand_lesen(eingerichtet: boolean, bekannt: string[]): Promise<Zustand> {
	const klar = gleich_klar(eingerichtet);
	if (klar) return klar;
	const hier = await eigener_endpunkt();
	merken(hier);
	return angemeldet(hier, bekannt);
}

const GEMERKT = 'vink_endpunkt';
function merken(endpunkt: string | null) {
	try {
		if (endpunkt) localStorage.setItem(GEMERKT, endpunkt);
		else localStorage.removeItem(GEMERKT);
	} catch {
		// Ohne Speicher rückt die Seite beim Öffnen eben kurz.
	}
}
function gemerkt(): string | null {
	try {
		return localStorage.getItem(GEMERKT);
	} catch {
		return null;
	}
}

/**
 * Was vermutlich gilt, sofort: Der Browser braucht für die Antwort einen
 * Augenblick, und danach rückte in den Einstellungen sonst alles nach unten.
 * Zum Ansehen, bis `zustand_lesen()` da ist. Auf dem Server und beim allerersten
 * Mal: aus.
 */
export function zustand_vermutet(eingerichtet: boolean, bekannt: string[]): { zustand: Zustand; endpunkt: string | null } {
	if (typeof window === 'undefined') return { zustand: 'aus', endpunkt: null };
	const klar = gleich_klar(eingerichtet);
	const endpunkt = klar ? null : gemerkt();
	return { zustand: klar ?? angemeldet(endpunkt, bekannt), endpunkt };
}

const DIENST_MS = 10_000;

/**
 * Der Service Worker, ohne den es keine Mitteilungen gibt. SvelteKit meldet
 * ihn beim Laden der Seite an. Ging das schief, wartete `ready` für immer:
 * deshalb notfalls selbst anmelden, und nicht länger als zehn Sekunden warten.
 * Als Modul, wie SvelteKit es auch tut: Der gebaute beginnt mit einem `import`.
 */
async function dienst(): Promise<ServiceWorkerRegistration> {
	const bereit = (async () => {
		if (!(await navigator.serviceWorker.getRegistration())) await navigator.serviceWorker.register('/service-worker.js', { type: 'module' });
		return navigator.serviceWorker.ready;
	})();
	let frist: ReturnType<typeof setTimeout> | undefined;
	const zu_lang = new Promise<never>((_, nein) => (frist = setTimeout(() => nein(new Error()), DIENST_MS)));
	try {
		return await Promise.race([bereit, zu_lang]);
	} catch {
		throw new Error('Keine Verbindung zu Vink.');
	} finally {
		clearTimeout(frist);
	}
}

/**
 * Erlaubnis holen und anmelden. Muss aus einem Tippen heraus laufen –
 * die Abfrage erscheint sonst nicht (auf iOS ist das zwingend).
 */
export async function anmelden(oeffentlicher_schluessel: string, bekannt: string[]): Promise<Zustand> {
	if (!push_moeglich()) return 'unmoeglich';

	const erlaubnis = await Notification.requestPermission();
	if (erlaubnis !== 'granted') return erlaubnis === 'denied' ? 'verweigert' : 'aus';

	// Warten, bis der Service Worker wirklich steht – `getRegistration()`
	// käme beim ersten Besuch zu früh zurück.
	const registrierung = await dienst();

	let anmeldung = await registrierung.pushManager.getSubscription();
	// Kennt Vink sie nicht mehr, hat der Push-Dienst sie beendet. Noch einmal dieselbe wäre wieder tot.
	if (anmeldung && !bekannt.includes(anmeldung.endpoint)) {
		await anmeldung.unsubscribe().catch(() => false);
		anmeldung = null;
	}
	anmeldung ??= await registrierung.pushManager.subscribe({
		// Ohne das verweigern alle Browser die Anmeldung: Jeder Push
		// muss eine sichtbare Meldung zeigen.
		userVisibleOnly: true,
		applicationServerKey: schluessel_lesen(oeffentlicher_schluessel) as BufferSource
	});

	const antwort = await fetch('/push/anmelden', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ anmeldung: anmeldung.toJSON(), geraetename: geraetename() })
	});
	if (!antwort.ok) throw new Error(`Vink hat die Anmeldung nicht angenommen (${antwort.status}).`);

	return 'an';
}

/** Abmelden: erst bei Vink austragen, dann beim Browser. */
export async function abmelden(): Promise<Zustand> {
	const anmeldung = await anmeldung_holen();
	if (!anmeldung) return 'aus';

	await fetch('/push/abmelden', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ endpunkt: anmeldung.endpoint })
	});
	await anmeldung.unsubscribe();

	return 'aus';
}

/** Hält nie auf: Was der Browser nach zwei Sekunden nicht beantwortet, zählt als `null`. */
const hoechstens = <T>(p: Promise<T>): Promise<T | null> => Promise.race([p.catch(() => null), new Promise<null>((fertig) => setTimeout(() => fertig(null), 2000))]);

/** Wohin Mitteilungen auf dieses Gerät gehen, leer ohne. Ändert jemand das Passwort, bleibt nur dieses dabei. */
export const endpunkt_hier = async (): Promise<string> => (await hoechstens(anmeldung_holen()))?.endpoint ?? '';

/**
 * Abmelden von Vink. Der Server beendet die Sitzung und nimmt dieses Gerät aus
 * den Mitteilungen. Erst wenn das angekommen ist, endet die Anmeldung auch im
 * Browser: Sonst wären die Mitteilungen aus, und angemeldet bliebe man trotzdem.
 *
 * Nicht als Formular: Lädt die Seite gerade etwas nach, bricht Safari das beim
 * Wechsel ab, SvelteKit springt auf die alte zurück, und das Abmelden käme nie
 * an. `false`: Es kam nicht an, alles ist wie vorher.
 */
export async function vom_konto_abmelden(): Promise<boolean> {
	const anmeldung = await hoechstens(anmeldung_holen());
	const koerper = new URLSearchParams({ endpunkt: anmeldung?.endpoint ?? '' });
	const ab = await fetch('/abmelden', { method: 'POST', body: koerper, signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
	if (ab && anmeldung) await hoechstens(anmeldung.unsubscribe());
	if (ab) merken(null);
	return ab;
}

/** Eine Probemitteilung an alle Geräte dieser Person. */
export async function probe_senden(): Promise<number> {
	const antwort = await fetch('/push/probe', { method: 'POST' });
	if (!antwort.ok) throw new Error(`Der Versand hat nicht geklappt (${antwort.status}).`);
	const ergebnis = (await antwort.json()) as { zugestellt: number };
	return ergebnis.zugestellt;
}

/** Der Endpunkt dieses Geräts, falls angemeldet (für die Einstellungen je Gerät). */
export async function eigener_endpunkt(): Promise<string | null> {
	return (await anmeldung_holen())?.endpoint ?? null;
}

/** Was dieses Gerät gemeldet bekommt. */
export async function einstellen(werte: {
	umfang?: 'alle' | 'kritisch';
	entwarnungen?: boolean;
	ruhe?: { von: number; bis: number } | null;
}): Promise<void> {
	const endpunkt = await eigener_endpunkt();
	if (!endpunkt) throw new Error('Dieses Gerät ist nicht angemeldet.');
	const antwort = await fetch('/push/einstellen', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ endpunkt, ...werte })
	});
	if (!antwort.ok) throw new Error('Nicht gesichert.');
}
