/**
 * Die offene Leitung zum Server (`/live`). Sie sagt, bei welcher Nummer Vink
 * steht (lib/frische.ts), gleich nach dem Verbinden und bei jeder Änderung, und
 * kommt von selbst wieder:
 *
 * - Reißt sie, versucht sie es neu, erst nach einer Sekunde, dann immer
 *   seltener. Nicht der Browser: Der gibt nach einem Fehler des Servers für
 *   immer auf.
 * - Wechselt das Netz, ist die Leitung tot, ohne dass es jemand sagt. Deshalb
 *   schickt der Server alle 25 Sekunden ein Lebenszeichen; bleibt es aus, wird
 *   neu verbunden.
 * - Ist das VPN weg, antwortet niemand, auch nicht mit einem Fehler. Was
 *   nach einer Sekunde nicht steht, gilt deshalb als weg. Der Versuch läuft
 *   trotzdem weiter: In einem langsamen Netz käme sonst nie einer durch.
 * - Sie steht erst, wenn Vink darüber gesagt hat, wo es steht. Öffnen kann
 *   sie auch ein Proxy davor, der dann alles zurückhält.
 *
 * Im Hintergrund ruht sie: Nach einer Schonzeit ist sie zu, und nichts versucht
 * es weiter. iOS friert die App dort ohnehin bald ein und trennt sie. Beim
 * Aufwachen verbindet sie sich neu. Mitteilungen kommen auf einem anderen Weg
 * (service-worker.ts), sie brauchen das hier nicht.
 *
 * Ob und wann geladen wird, auch solange sie nicht steht, entscheidet
 * lib/nachladen.ts.
 */
import { stand_lesen, type Stand } from './frische';
import { moment, seit } from './vergangen';

/** Ohne Lebenszeichen so lange, gilt die Leitung als tot. */
const STILLE_MS = 60_000;
/** Bis zum nächsten Versuch: 1 s, 2 s, 4 s … */
const pause = (versuche: number) => Math.min(1000 * 2 ** versuche, 30_000);
/** Erst wenn sie so lange stand, geht es wieder von vorn los. Beendet ein Proxy jede gleich wieder, hämmerte es sonst dagegen. */
const STABIL_MS = 5000;
/** So lange darf das Verbinden dauern, bevor die Leitung als weg gilt. */
const GEDULD_MS = 1000;
/** Und so lange, bevor der Versuch als verloren gilt. */
const FRIST_MS = 15_000;
/** So lange im Hintergrund bleibt alles, wie es ist: Wer nur kurz wegsieht, merkt nichts. */
const SCHONZEIT_MS = 5000;

type Zeitgeber = ReturnType<typeof setTimeout>;

export type Leitung = { verbinden: () => void; beenden: () => void };

/** Aus einem Effekt oder `onMount`. */
export function leitung({
	gemeldet,
	steht,
	ruht,
	wacht
}: {
	/** Vink steht bei dieser Nummer. `null`: Ab hier kann etwas geschehen sein, aber niemand sagt, was. `verbunden`: Das ist die erste Meldung einer neuen Leitung. */
	gemeldet: (stand: Stand | null, verbunden: boolean) => void;
	steht: (ja: boolean) => void;
	/** Die App liegt im Hintergrund. */
	ruht: () => void;
	/** Sie ist wieder da. Was sie zeigt, ist womöglich Stunden alt. */
	wacht: () => void;
}): Leitung {
	/** Die Leitung oder der Versuch, sie aufzubauen. Sonst läuft die Pause bis zum nächsten. */
	let quelle: EventSource | undefined;
	let zuletzt = moment();
	let naechster: Zeitgeber | undefined;
	let geduld: Zeitgeber | undefined;
	let stabil: Zeitgeber | undefined;
	let schonzeit: Zeitgeber | undefined;
	let takt: ReturnType<typeof setInterval> | undefined;
	let versuche = 0;
	/** Hörte bis eben jemand zu? Die Seite kam frisch vom Server, das zählt auch. */
	let gehoert = true;
	let schlaeft = false;

	function trennen() {
		for (const t of [naechster, geduld, stabil]) clearTimeout(t);
		quelle?.close();
		quelle = undefined;
	}

	/** Ab jetzt geschieht etwas, und niemand sagt es. */
	function verloren() {
		steht(false);
		if (gehoert) gemeldet(null, false);
		gehoert = false;
	}

	function spaeter() {
		trennen();
		verloren();
		naechster = setTimeout(verbinden, pause(versuche++));
	}

	function verbinden() {
		trennen();
		const q = (quelle = new EventSource('/live'));
		zuletzt = moment();
		geduld = setTimeout(() => {
			verloren();
			geduld = setTimeout(spaeter, FRIST_MS - GEDULD_MS);
		}, GEDULD_MS);
		let steht_sie = false;
		const sagt = (verbunden: boolean) => (e: Event) => {
			const stand = stand_aus((e as MessageEvent<string>).data);
			if (q !== quelle || !(steht_sie || stand)) return;
			zuletzt = moment();
			if (!steht_sie) {
				clearTimeout(geduld);
				stabil = setTimeout(() => (versuche = 0), STABIL_MS);
				steht_sie = gehoert = true;
				steht(true);
			}
			gemeldet(stand, verbunden);
		};
		q.addEventListener('stand', sagt(true));
		q.addEventListener('aenderung', sagt(false));
		q.addEventListener('puls', () => q === quelle && (zuletzt = moment()));
		q.onerror = () => q === quelle && spaeter();
	}

	/** Ein guter Anlass, es sofort zu versuchen. */
	function neu_verbinden() {
		versuche = 0;
		verbinden();
	}

	const still = () => seit(zuletzt) > STILLE_MS;
	const takten = () => {
		clearInterval(takt);
		takt = setInterval(() => still() && verbinden(), 10_000);
	};

	function einschlafen() {
		if (schlaeft) return;
		schlaeft = true;
		clearTimeout(schonzeit);
		clearInterval(takt);
		trennen();
		ruht();
	}

	function aufwachen() {
		einschlafen();
		schlaeft = gehoert = false;
		// Die Wartezeit fürs Band fängt neu an.
		steht(true);
		wacht();
		neu_verbinden();
		takten();
	}

	let versteckt = moment();
	const sicht = () => {
		clearTimeout(schonzeit);
		if (document.visibilityState === 'hidden') {
			versteckt = moment();
			schonzeit = setTimeout(einschlafen, SCHONZEIT_MS);
		}
		// Friert iOS die App vorher ein, steht auch die Schonzeit. Dann sagt es die Uhr.
		else if (schlaeft || seit(versteckt) >= SCHONZEIT_MS) aufwachen();
		else if (!quelle || still()) neu_verbinden();
	};
	const netz = () => schlaeft || neu_verbinden();
	/** Safari holt eine Seite manchmal eingefroren aus dem Verlauf zurück. */
	const geholt = (e: Event) => (e as PageTransitionEvent).persisted && aufwachen();

	verbinden();
	takten();
	if (document.visibilityState === 'hidden') sicht();
	document.addEventListener('visibilitychange', sicht);
	// Andere Browser sagen es, bevor sie einfrieren.
	document.addEventListener('freeze', einschlafen);
	window.addEventListener('online', netz);
	window.addEventListener('pageshow', geholt);
	return {
		verbinden: () => void (schlaeft || neu_verbinden()),
		beenden() {
			schlaeft = true;
			clearTimeout(schonzeit);
			clearInterval(takt);
			trennen();
			document.removeEventListener('visibilitychange', sicht);
			document.removeEventListener('freeze', einschlafen);
			window.removeEventListener('online', netz);
			window.removeEventListener('pageshow', geholt);
		}
	};
}

function stand_aus(zeile: string): Stand | null {
	try {
		return stand_lesen(JSON.parse(zeile));
	} catch {
		return null;
	}
}
