/**
 * Die offene Leitung zum Server (`/live`). Sie sagt Bescheid, wenn etwas
 * anders ist, und kommt von selbst wieder:
 *
 * - Antwortet der Server mit einem Fehler, etwa beim Neustart oder vom Proxy
 *   davor, gibt der Browser eine `EventSource` für immer auf. Vink fragt
 *   dann alle paar Sekunden nach und verbindet neu.
 * - Friert iOS die App im Hintergrund ein oder wechselt das Netz, ist die
 *   Leitung tot, ohne dass es jemand sagt. Deshalb schickt der Server alle
 *   25 Sekunden ein Lebenszeichen; bleibt es aus, wird neu verbunden.
 * - Ist das VPN weg, antwortet niemand, auch nicht mit einem Fehler. Was
 *   nach einer Sekunde nicht steht, gilt deshalb als weg: Sonst stünde
 *   „Alles ruhig“ da, ohne dass es jemand weiß.
 *
 * Jede neue Verbindung lädt einmal alles, auch die erste: Was zwischen dem
 * Laden der Seite und dem Verbinden geschah, reicht niemand nach. Neu geladen
 * wird erst, wenn die Leitung steht. Vorher scheiterte es auch, und statt der
 * Seite stünde die Fehlerseite da.
 */

/** Ohne Lebenszeichen so lange, gilt die Leitung als tot. */
const STILLE_MS = 60_000;
const NOCHMAL_MS = 3000;
/** So lange darf das Verbinden dauern, bevor die Leitung als weg gilt. */
const GEDULD_MS = 1000;
/** Und so lange, bevor der Versuch als verloren gilt und ein neuer beginnt. */
const FRIST_MS = 15_000;

/** Aus einem Effekt oder `onMount`. Gibt das Aufräumen zurück. */
export function leitung({ neu, steht }: { neu: () => void; steht: (ja: boolean) => void }): () => void {
	let quelle: EventSource | undefined;
	let zuletzt = Date.now();
	let nochmal: ReturnType<typeof setTimeout> | undefined;
	let geduld: ReturnType<typeof setTimeout> | undefined;
	let frage: AbortController | undefined;
	/** War sie weg oder noch nie da, kann etwas verpasst sein. */
	let war_weg = true;

	function oeffnen() {
		clearTimeout(nochmal);
		clearTimeout(geduld);
		frage?.abort();
		frage = undefined;
		quelle?.close();
		const q = (quelle = new EventSource('/live'));
		zuletzt = Date.now();
		geduld = setTimeout(() => {
			steht(false);
			geduld = setTimeout(oeffnen, FRIST_MS - GEDULD_MS);
		}, GEDULD_MS);
		const lebt = () => {
			if (q !== quelle) return;
			clearTimeout(geduld);
			zuletzt = Date.now();
			steht(true);
			if (!war_weg) return;
			war_weg = false;
			neu();
		};
		q.onopen = lebt;
		q.addEventListener('puls', lebt);
		q.addEventListener('aenderung', () => {
			war_weg = true;
			lebt();
		});
		q.onerror = () => {
			if (q !== quelle) return;
			clearTimeout(geduld);
			war_weg = true;
			steht(false);
			if (q.readyState === EventSource.CLOSED) spaeter();
		};
	}

	function spaeter() {
		clearTimeout(nochmal);
		nochmal = setTimeout(() => void nachfragen(), NOCHMAL_MS);
	}

	/** Ist der Server wieder da? Eine `EventSource` verrät nicht, warum sie zu ist. 401 heißt: Die Sitzung ist vorbei, neu laden führt zur Anmeldung. */
	async function nachfragen() {
		const halt = (frage = new AbortController());
		const frist = setTimeout(() => halt.abort(), FRIST_MS);
		const status = await fetch('/live', { signal: halt.signal, cache: 'no-store' }).then((r) => r.status, () => 0);
		clearTimeout(frist);
		// Inzwischen neu verbunden oder die Seite verlassen: Diese Antwort zählt nicht mehr.
		if (frage !== halt) return;
		frage = undefined;
		halt.abort();
		if (status === 200) oeffnen();
		else if (status === 401) neu();
		else spaeter();
	}

	oeffnen();
	const takt = setInterval(() => {
		if (document.visibilityState === 'visible' && Date.now() - zuletzt > STILLE_MS) {
			war_weg = true;
			oeffnen();
		}
	}, 10_000);
	let versteckt = 0;
	const sicht = () => {
		if (document.visibilityState === 'hidden') return void (versteckt = Date.now());
		if (Date.now() - versteckt < 5000) return;
		war_weg = true;
		// Die Wartezeit fürs Band fängt neu an.
		steht(true);
		oeffnen();
	};
	const netz = () => {
		war_weg = true;
		oeffnen();
	};
	document.addEventListener('visibilitychange', sicht);
	window.addEventListener('online', netz);
	return () => {
		clearInterval(takt);
		clearTimeout(nochmal);
		clearTimeout(geduld);
		frage?.abort();
		frage = undefined;
		document.removeEventListener('visibilitychange', sicht);
		window.removeEventListener('online', netz);
		quelle?.close();
		quelle = undefined;
	};
}

/** Länger wartet ein Nachladen nicht auf das vorige; vielleicht hängt es. */
const HOECHSTENS_MS = 10_000;

/**
 * Lädt nach, eins nach dem anderen. SvelteKit verwirft ein laufendes
 * Nachladen, sobald das nächste beginnt: Meldet sich in einem Sturm alle paar
 * Millisekunden etwas, käme sonst nie eines an, und „Alles ruhig“ bliebe
 * stehen, bis der Sturm vorbei ist.
 */
export function nachlader(laden: () => Promise<unknown>, pause = 150): () => void {
	let laeuft = false;
	let noch_eins = false;
	const warten = (ms: number) => new Promise((weiter) => setTimeout(weiter, ms));
	const lauf = async () => {
		laeuft = true;
		while (noch_eins) {
			await warten(pause);
			noch_eins = false;
			await Promise.race([laden().catch(() => undefined), warten(HOECHSTENS_MS)]);
		}
		laeuft = false;
	};
	return () => {
		noch_eins = true;
		if (!laeuft) void lauf();
	};
}
