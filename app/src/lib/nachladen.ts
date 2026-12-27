/**
 * Stilles Nachladen. Die Seite soll zeigen, was Vink zuletzt gemeldet hat, und
 * „Alles ruhig“ nur sagen, solange das belegt ist.
 *
 * - **Nur, was fehlt.** Jede Meldung trägt eine Nummer (lib/frische.ts). Zeigt
 *   die Seite sie schon, lädt niemand noch einmal. Kommt danach die Änderung
 *   von jemand anderem, trägt sie eine höhere.
 * - **Eins nach dem anderen.** SvelteKit verwirft ein laufendes Nachladen,
 *   sobald das nächste beginnt. Meldet sich in einem Sturm alle paar
 *   Millisekunden etwas, käme sonst nie eines an.
 * - **Belegt ist nur, was zu sehen ist.** Ein überholtes `invalidate` löst sich
 *   ein, als wäre nichts gewesen. Ob die Antwort ankam, sagt deshalb die Zahl
 *   an den gezeigten Daten, nicht das Versprechen.
 * - **Nie auf Kosten der Seite.** Scheitert ein `invalidate`, ersetzt SvelteKit
 *   die Seite durch die Fehlerseite, samt den Alarmen, die man schon kennt.
 *   Beim stillen Nachladen erfährt es davon nichts.
 */
import { behutsam_holen } from './behutsam';
import { belegt, enthaelt, GEFRAGT_KOPF, gewissheit, mit_zahlen, ZWEIFEL_KOPF, type Frische, type Lage, type Stand } from './frische';
import { adresse, nachgeladen, seite_holen, vergessen } from './seitenwechsel';

/** So lange sammelt es: Ein Ausfall meldet oft ein Dutzend Alarme auf einmal. */
const PAUSE_MS = 150;
/** Bekommt Vink so lange nichts heraus, sagt es das. */
const GEDULD_MS = 5000;
/** Länger wartet ein Nachladen nicht auf seine Antwort, vielleicht hängt es. */
const HOECHSTENS_MS = 10_000;
/** Steht die Leitung nicht, fragt die Seite selbst, so lange nach der letzten Antwort. */
const ERSATZ_MS = 5000;
/** So lange wartet eine eigene Aktion darauf, dass die Seite sie zeigt. Zugestimmt hat der Server da schon. */
const AKTION_MS = 1000;
/** Bis zum nächsten Versuch, erst kurz, dann länger: Nach dem Aufwachen ist das Netz oft einen Moment später da. */
const bis_zum_naechsten = (versuch: number) => Math.min(250 * versuch, 5000);

/** Zählt hoch, sooft das Gezeigte womöglich nicht mehr stimmt. Jeder Abruf nimmt die Zahl mit. */
let nr = 0;
/** Ist die Entwarnung gerade zurückgenommen? Dann soll auch der Server nichts aus seinem Zwischenspeicher nehmen. */
let zweifel = false;

export type Nachlader = ReturnType<typeof nachlader>;

export function nachlader({
	gezeigt,
	laden,
	sagen
}: {
	/** Wie frisch ist, was gerade zu sehen ist? Rahmen und Seite laden getrennt, es zählen beide. */
	gezeigt: () => (Frische | undefined)[];
	/** Fragt den Server und wartet, bis die Seite die Antwort zeigt. `alles`: auch nach dem, was mit Alarmen nichts zu tun hat. `false`: Es kam keine. */
	laden: (signal: AbortSignal, alles: boolean) => Promise<boolean>;
	sagen: (l: Lage) => void;
}) {
	// Was beim Öffnen dasteht, kam eben erst vom Server.
	let lage: Lage = { latte: { ab: Math.min(...gezeigt().map((f) => f?.gefragt ?? 0)), gemeldet: null }, geschont: [], ratlos: false, beantwortet: 0 };
	/** Einfach so gefragt, ohne Anlass: Zweifel an dem, was da ist, macht das keinen. */
	let aufgefrischt_ab = 0;
	/** Ab dieser Zahl muss einmal nach allem gefragt sein, nicht nur nach den Alarmen. Zuletzt war das bei `alles_da`. */
	let [alles_ab, alles_da] = [0, 0];

	let wach = true;
	let leitung_steht = true;
	let laeuft = false;
	let eilig = false;
	let halt: AbortController | undefined;
	let geduld: ReturnType<typeof setTimeout> | undefined;
	let ersatz: ReturnType<typeof setTimeout> | undefined;
	/** Beendet die Pause, die gerade läuft. */
	let wecken: (() => void) | undefined;
	/** Wer worauf wartet. Mit `geduldig` auch noch, wenn die Seite aufgibt oder ruht. */
	const wartende = new Set<{ da: () => boolean; geduldig: boolean; weiter: (da: boolean) => void }>();

	const da = () => gezeigt().map((f) => mit_zahlen(f, lage));
	const sicher = (f: Frische) => gewissheit(f, lage) === 'sicher';
	const gefragt_ab = (ab: number) => da().every((f) => f.gefragt >= ab);
	const reicht = () => gefragt_ab(aufgefrischt_ab) && da().every((f) => belegt(f, lage.latte));
	function warten_auf(fertig: () => boolean, geduldig = false): Promise<boolean> {
		if (fertig() || (!geduldig && (!wach || lage.ratlos))) return Promise.resolve(fertig());
		return new Promise((weiter) => wartende.add({ da: fertig, geduldig, weiter }));
	}
	function wartende_wecken() {
		for (const w of wartende) {
			const ja = w.da();
			if (ja || (!w.geduldig && (!wach || lage.ratlos))) (wartende.delete(w), w.weiter(ja));
		}
	}

	function bescheid(neu: Partial<Lage> = {}) {
		lage = { ...lage, ...neu };
		zweifel = !da().every(sicher);
		sagen(lage);
		wartende_wecken();
	}
	/** Was dasteht, entwarnt nicht mehr, erst wieder, was ab dieser Zahl angefragt wurde. */
	const zuruecknehmen = (ab: number, ratlos = false) => bescheid({ latte: { ...lage.latte, ab }, geschont: [], ratlos });

	function warten(ms: number) {
		return new Promise<void>((weiter) => {
			const uhr = setTimeout(() => wecken?.(), ms);
			wecken = () => {
				clearTimeout(uhr);
				wecken = undefined;
				weiter();
			};
		});
	}

	async function einmal_laden(alles: boolean): Promise<boolean> {
		const h = (halt = new AbortController());
		const uhr = setTimeout(() => h.abort(), HOECHSTENS_MS);
		const kam = await Promise.race([laden(h.signal, alles).catch(() => false), new Promise<false>((um) => h.signal.addEventListener('abort', () => um(false), { once: true }))]);
		clearTimeout(uhr);
		halt = undefined;
		return kam;
	}

	function geduld_haben(ab = performance.now()) {
		clearTimeout(geduld);
		// Etwas ist neu oder unklar, und niemand sagt, was: „Alles ruhig“ wäre dann geraten. Was noch unterwegs ist, gilt trotzdem, es kommt nur spät.
		geduld = setTimeout(() => zuruecknehmen(Math.max(lage.latte.ab, aufgefrischt_ab), true), ab + GEDULD_MS - performance.now());
	}

	async function lauf() {
		clearTimeout(ersatz);
		laeuft = true;
		geduld_haben();
		let versuch = 0;
		while (wach && !reicht()) {
			if (!eilig) await warten(versuch ? bis_zum_naechsten(versuch) : PAUSE_MS);
			eilig = false;
			if (!wach || reicht()) break;
			const [n, um, alles] = [nr, performance.now(), alles_ab > alles_da];
			if (await einmal_laden(alles)) lage = { ...lage, beantwortet: n };
			if (gefragt_ab(n)) {
				versuch = 0;
				if (alles) alles_da = n;
				// Was jetzt noch fehlt, geschah nach dieser Frage. Von da an zählt die Geduld, sonst verlängerte sie jede überholte Antwort.
				geduld_haben(um);
				// Wer nur darauf wartete, wartet nicht auch noch auf den nächsten Alarm.
				wartende_wecken();
			} else versuch++;
		}
		laeuft = eilig = false;
		clearTimeout(geduld);
		if (!wach) return;
		bescheid({ ratlos: false });
		ersatz_planen();
	}

	function los(sofort: boolean) {
		if (!wach) return;
		if (sofort) {
			eilig = true;
			wecken?.();
		}
		if (!laeuft) void lauf();
	}

	/** Fragt sofort neu. Was vorher losging, gilt nicht mehr oder kommt nie an. */
	function von_vorn() {
		halt?.abort();
		if (laeuft) geduld_haben();
		los(true);
	}

	/** Was zu sehen ist, darf nicht mehr entwarnen, bis eine Antwort da ist, die ab jetzt angefragt wurde. */
	function ungewiss() {
		zuruecknehmen(++nr);
		von_vorn();
	}

	/** Einmal fragen, ohne dass etwas gemeldet ist. */
	function auffrischen() {
		aufgefrischt_ab = ++nr;
		los(true);
	}

	function ersatz_planen() {
		clearTimeout(ersatz);
		if (wach && !leitung_steht && !laeuft) ersatz = setTimeout(auffrischen, ERSATZ_MS);
	}

	bescheid();
	return {
		ungewiss,
		/** Wie `ungewiss`, aber ohne gleich zu fragen: Mitten im Wechsel bräche das ihn ab. */
		zweifeln: () => zuruecknehmen(++nr),
		auffrischen,
		/** Vink steht bei dieser Nummer. `null`: Es kann etwas geschehen sein, aber niemand sagt, was. Mit `sofort` ohne Sammelpause, mit `auch_sonst` nicht nur die Alarme. */
		gemeldet(stand: Stand | null, sofort = false, auch_sonst = false) {
			if (auch_sonst) alles_ab = nr + 1;
			const bisher = lage.latte.gemeldet?.stand;
			// Meldungen überholen sich: Die eigene Aktion nennt ihre Nummer oft vor der Leitung. Es gilt die höchste.
			if (!stand || !bisher || !enthaelt(bisher, stand)) bescheid({ geschont: da().filter(sicher), latte: { ...lage.latte, gemeldet: { stand, ab: ++nr } } });
			if (!reicht()) los(sofort);
		},
		/** Auf diesem Gerät kam eine Mitteilung an, und da stand Vink bei dieser Nummer. Was sie noch nicht enthält, entwarnt nicht mehr, auch nicht für einen Moment. */
		gepusht(stand: Stand | null) {
			if (wach && !(stand && da().every((f) => enthaelt(f, stand)))) ungewiss();
		},
		/** Steht die Leitung? Solange nicht, sagt niemand, wenn etwas geschieht. */
		leitung(steht: boolean) {
			if (steht === leitung_steht) return;
			leitung_steht = steht;
			ersatz_planen();
		},
		/**
		 * Jemand zieht die Seite herunter und will alles darauf neu. `true`, sobald dasteht, wonach ab jetzt gefragt wurde:
		 * Was währenddessen gemeldet wird, lädt danach, sonst nähme es in einem Sturm kein Ende.
		 */
		gezogen(geduldig = false): Promise<boolean> {
			const ab = (alles_ab = nr + 1);
			if (lage.ratlos) ungewiss();
			else {
				aufgefrischt_ab = ++nr;
				// Ohne neue Geduld: Wer immer wieder zieht, während es hängt, läse sonst immer weiter „Alles ruhig“.
				halt?.abort();
				los(true);
			}
			return warten_auf(() => gefragt_ab(ab), geduldig);
		},
		/** Eine Seite ist neu da. Fehlt ihr, was schon gemeldet ist, oder war sie vor `ab` angefragt, entwarnt sie noch nicht. */
		angekommen(f: Frische, ab = 0) {
			if (f.gefragt < ab || !belegt(f, lage.latte)) ungewiss();
		},
		/** Zeigt die Seite, was Vink zuletzt gemeldet hat und wonach jemand gefragt hat? */
		reicht,
		/** Löst sich ein, sobald sie es tut, spätestens mit der Geduld. */
		fertig: () => warten_auf(reicht),
		/** Im Hintergrund: nichts mehr holen, und schon jetzt nicht mehr entwarnen. Beim Aufwachen ist es das Erste, was man sieht. */
		ruhen() {
			wach = false;
			clearTimeout(geduld);
			clearTimeout(ersatz);
			halt?.abort();
			wecken?.();
			zuruecknehmen(++nr);
		},
		aufwachen() {
			wach = true;
			ungewiss();
		}
	};
}

/* ------------------------------------------------------------------ */
/* Für Seiten und Aktionen                                             */
/* ------------------------------------------------------------------ */

let dieser: Nachlader | null = null;

/** Aus lib/live.svelte.ts. Gibt das Aufräumen zurück. */
export function einsetzen(l: Nachlader): () => void {
	dieser = l;
	return () => {
		l.ruhen();
		if (dieser === l) dieser = null;
	};
}

/** Nach einer eigenen Aktion: wartet, bis die Seite zeigt, was daraus geworden ist, aber nicht lange. */
export async function nachladen(): Promise<void> {
	let uhr: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([dieser?.fertig(), new Promise((um) => (uhr = setTimeout(um, AKTION_MS)))]);
	clearTimeout(uhr);
}
/** Für Uhren: ab und zu fragen, auch wenn nichts gemeldet ist. */
export const nachsehen = () => dieser?.auffrischen();
/** Herunterziehen, und nach einer Änderung in den Einstellungen: fertig, wenn alles neu dasteht (`true`), spätestens mit der Geduld. Ohne Netz bleibt die Seite stehen. */
export const aktualisieren = async (): Promise<boolean> => !!(await dieser?.gezogen());
/** Kam auf etwas keine Antwort, das neu anlegt: erst, wenn die Liste zeigt, was gilt, so lange es dauert. */
export const klaeren = async (): Promise<unknown> => dieser?.gezogen(true);
let getan_um = -Infinity;
/** Eine Aktion ist durch. `null`: Vielleicht ist sie es. Dann lädt alles neu, sonst fehlte in den Einstellungen, was sie angelegt hat, und man täte es noch einmal. */
export function getan(stand: Stand | null) {
	getan_um = performance.now();
	dieser?.gemeldet(stand, true, !stand);
}
/** So lange nach dem eigenen Tipp kommt, was sich ändert, vermutlich von ihm. */
const EBEN_MS = 3000;
export const eben_getan = () => performance.now() - getan_um < EBEN_MS;

/** Von hier an gilt nur, was ab jetzt angefragt wird. Gibt die Zahl dafür zurück. */
export const weiterzaehlen = () => ++nr;

/* ------------------------------------------------------------------ */
/* Wie SvelteKit die Daten einer Seite holt                            */
/* ------------------------------------------------------------------ */

/** Der Abruf, den SvelteKit gleich für das stille Nachladen macht. */
let stiller: { pfad: string; signal: AbortSignal; gescheitert: () => void } | null = null;

let eigentlich: typeof fetch | null = null;

/**
 * SvelteKit holt Daten mit `window.fetch` und lässt ausdrücklich zu, dass
 * jemand es ersetzt. Jeder Abruf nimmt die Zahl mit, das stille Nachladen
 * bekommt dazu ein sanftes Ende, und eine Seite, die aufgeht, kommt ohne Netz
 * von vorhin (lib/seitenwechsel.ts). Entwarnen darf sie dann nicht: Sie bringt
 * die Zahl von damals mit. Gibt das `fetch` von davor zurück.
 */
export function abrufe_begleiten(): typeof fetch {
	if (eigentlich) return eigentlich;
	const holen = (eigentlich = window.fetch.bind(window));
	window.fetch = (was, wie) => {
		const url = was instanceof Request ? null : new URL(was, location.href);
		if (url?.origin !== location.origin) return holen(was, wie);
		// Wer etwas ändert, ändert vielleicht auch, was andere Seiten zeigen. Gelesen haben sie es womöglich noch, bevor die Antwort da ist.
		if (wie?.method && wie.method !== 'GET') return (vergessen(), holen(was, wie).finally(vergessen));
		if (!url.pathname.endsWith('/__data.json')) return holen(was, wie);
		const kopf = wie?.headers as Record<string, string> | undefined;
		// In die Angaben hinein statt in eine Kopie: An ihnen erkennt SvelteKit beim Entwickeln seine eigenen Abrufe. Die Zahl gilt je Versuch.
		// `no-store`: Sonst wartet in Chrome jede Frage an dieselbe Adresse, bis die davor Antwort hat. Hängt die in einer toten Leitung, hülfe auch Nachfragen nicht.
		const mit = (signal: AbortSignal) => holen(was, Object.assign(wie ?? {}, { signal, cache: 'no-store', headers: { ...kopf, [GEFRAGT_KOPF]: String(nr), ...(zweifel ? { [ZWEIFEL_KOPF]: '1' } : {}) } }));
		if (url.pathname !== stiller?.pfad) return seite_holen(url, mit);
		const dieser_abruf = stiller;
		stiller = null;
		return nachgeladen(url, behutsam_holen(mit, { ...dieser_abruf, seite: adresse(url) }));
	};
	return holen;
}

/** Lädt die Seite unter `pfad` still nach und sagt, ob es gelang. `laden` ist das `invalidate` von SvelteKit, es holt noch im selben Moment. */
export function still_laden(pfad: string, signal: AbortSignal, laden: () => Promise<unknown>): Promise<boolean> {
	return new Promise((fertig) => {
		const meiner = (stiller = { pfad: `${pfad.replace(/\/$/, '')}/__data.json`, signal, gescheitert: () => fertig(false) });
		const ende = (gelang: boolean) => {
			if (stiller === meiner) stiller = null;
			fertig(gelang);
		};
		laden().then(() => ende(true), () => ende(false));
	});
}
