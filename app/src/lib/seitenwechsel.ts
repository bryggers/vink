/**
 * Eine Seite öffnen, wenn das Netz gerade weg ist.
 *
 * Kommen ihre Daten nicht, lädt SvelteKit alles neu. Das kommt dann auch nicht, und statt der App
 * steht „Keine Verbindung“ da, ohne Leiste und ohne das, was man eben noch las. Hier zeigt sie, was
 * auf der anderen Seite zuletzt stand. War man dort noch nicht, bleibt sie, wo sie ist.
 *
 * Gemerkt wird nur im Speicher, und nur, solange niemand etwas geändert hat: Eine Rechnung, die
 * inzwischen überwiesen ist, soll nicht noch einmal als offen dastehen.
 *
 * Weiß nichts von der App darum herum. Aufgerufen aus lib/nachladen.ts für jeden Abruf von SvelteKit.
 */
import { goto } from '$app/navigation';
import { navigating, page } from '$app/state';
import { behutsam_holen, nur_noch } from './behutsam';

type Rahmen = {
	/** Antwortet der Server überhaupt? Höchstens so lange fragen. */
	erreichbar: (ms: number) => Promise<boolean>;
	/** Die Seite kam nicht. Gleich steht eine von vorhin da oder weiter die alte: Was sie zusagen, ist ab jetzt nicht mehr belegt. */
	zweifel?: () => void;
	/** Jetzt steht da, was dort um diese Zeit zuletzt stand. Sagen, und nachladen, sobald es geht. */
	von_vorhin: (um: Date) => void;
	/** Die Seite ließ sich nicht öffnen, alles ist, wie es war. */
	geblieben: () => void;
};
let rahmen: Rahmen | null = null;
/** Einmal im Layout. */
export const wechsel_absichern = (r: Rahmen) => void (rahmen = r);

/** Eben aufgewacht, ist das Netz oft ein, zwei Sekunden später da. So lange versucht es die App noch einmal, ehe sie bleibt, wo sie ist. */
const NOCHMAL_BIS_MS = 2500;
const NOCHMAL_MS = 400;
/** So lange wartet es ohne Rückfrage, das genügt fast immer. */
const NACHSEHEN_MS = 1500;
/** Und so lange auf die Antwort, ob der Server da ist. */
const DA_MS = 2500;
/** Ist er da und nur langsam, darf es dauern. */
const HOECHSTENS_MS = 30_000;

/* ---- Was zuletzt da war ---- */

const BEHALTEN = 30;
/** `lfd`: das wievielte Mal gefragt. Eine späte Antwort ersetzt keine, nach der später gefragt wurde. */
const zuletzt = new Map<string, { text: string; um: Date; lfd: number }>();
/** Zählt jede Änderung. Wonach vorher gefragt wurde, das weiß vielleicht noch nichts davon. */
let nr = 0;
let gefragt = 0;

/** Etwas hat sich geändert: Was gemerkt ist, stimmt vielleicht nicht mehr, und was unterwegs ist, auch nicht. */
export function vergessen() {
	nr++;
	zuletzt.clear();
}

/** Die Adresse der Seite, zu der ein Abruf gehört. */
export function adresse(url: URL): string {
	const suche = new URLSearchParams([...url.searchParams].filter(([k]) => !k.startsWith('x-sveltekit-')));
	return `${url.pathname.replace(/\/__data\.json$/, '') || '/'}?${suche}`;
}

/** Beim Fragen festhalten, fürs Merken danach. */
const frage = () => ({ ab: nr, lfd: ++gefragt, um: new Date() });
type Frage = ReturnType<typeof frage>;

/** Liest mit, was SvelteKit bekommt. */
function merken(url: URL, antwort: Response, { ab, lfd, um }: Frage): Response {
	if (!antwort.ok || !antwort.body) return antwort;
	const [hin, her] = antwort.body.tee();
	void new Response(her).text().then(
		(text) => {
			const wo = adresse(url);
			if (ab !== nr || (zuletzt.get(wo)?.lfd ?? 0) > lfd || !text.startsWith('{"type":"data"')) return;
			zuletzt.delete(wo);
			zuletzt.set(wo, { text, um, lfd });
			if (zuletzt.size > BEHALTEN) zuletzt.delete(zuletzt.keys().next().value!);
		},
		() => undefined
	);
	return new Response(hin, antwort);
}

function gemerkt(url: URL): { antwort: Response; um: Date } | null {
	const da = zuletzt.get(adresse(url));
	if (!da) return null;
	const [erste, ...rest] = da.text.split('\n');
	const daten = JSON.parse(erste) as { nodes: unknown[] };
	// Den Rahmen hat SvelteKit noch, und seiner ist frischer.
	const gefragt = url.searchParams.get('x-sveltekit-invalidated') ?? '';
	daten.nodes = daten.nodes.map((n, i) => (gefragt[i] === '0' ? { type: 'skip' } : n));
	return { antwort: new Response([JSON.stringify(daten), ...rest].join('\n'), { headers: { 'content-type': 'text/sveltekit-data' } }), um: da.um };
}

/* ---- Holen ---- */

/** Abrufe, die noch laufen. `geoeffnet`: SvelteKit wartet damit auf eine Seite, statt sie nur vorzuladen. */
const laufend = new Set<{ wo: string; geoeffnet: boolean }>();

/** Aus einem Effekt im Layout, sobald ein Wechsel beginnt (`navigating.to`): Was dafür schon vorlädt, gehört ab jetzt zu ihm. */
export function geht_los(nach: URL) {
	for (const l of laufend) if (l.wo === adresse(nach)) l.geoeffnet = true;
}
/** Aus `afterNavigate`: Diese Seite ist jetzt zu sehen. */
export const seite_da = (url: URL) => nur_noch(adresse(url));
/** Und wartet noch darauf? Vielleicht hat inzwischen jemand woanders getippt. */
const geht_auf = (url: URL) => !!navigating.to && adresse(navigating.to.url) === adresse(url);

/**
 * SvelteKit soll den Abruf vergessen und beim nächsten Tipp neu ansetzen. Das tut es bei einer
 * Umleitung auf sich selbst. Bei einem Fehler lüde es noch die ganze Seite neu, auch für einen
 * Wechsel, den längst ein anderer abgelöst hat. Und ohne Antwort wartete der nächste Tipp mit.
 */
const neu_ansetzen = (url: URL) => new Response(JSON.stringify({ type: 'redirect', status: 303, location: adresse(url).replace(/\?$/, '') }), { headers: { 'content-type': 'application/json' } });

/**
 * Den begonnenen Wechsel zurücknehmen. Beim Schritt im Verlauf steht die andere Adresse schon da, dann
 * diesen Schritt wieder zurück. Auch vor einem Tipp kann ein solcher Schritt liegen, der nie ankam:
 * Deshalb zählt die Seite, die zu sehen ist, nicht die Adresse oben.
 */
async function bleiben() {
	if (navigating.type !== 'popstate' || !navigating.delta) return goto(page.url.href, { shallow: true, replace: true, reset: false, state: page.state });
	const da = new Promise((ja) => window.addEventListener('popstate', ja, { once: true }));
	history.go(-navigating.delta);
	await da;
}

type Holen = (signal: AbortSignal) => Promise<Response>;

/** Beim stillen Nachladen: nur merken. */
export const nachgeladen = (url: URL, antwort: Promise<Response>): Promise<Response> => {
	const f = frage();
	return antwort.then((a) => merken(url, a, f));
};

/** Für eine Seite, die aufgeht oder vorgeladen wird. */
export function seite_holen(url: URL, holen: Holen): Promise<Response> {
	if (!rahmen) return holen(new AbortController().signal);
	const { erreichbar, zweifel, von_vorhin, geblieben } = rahmen;
	const beginn = performance.now();
	const dieser = { wo: adresse(url), geoeffnet: geht_auf(url) };
	laufend.add(dieser);
	return new Promise((fertig, scheitern) => {
		let offen = true;
		/** Kam eine Änderung dazwischen, noch einmal lesen: Eben abgehakt, stünde es dort sonst wieder da. */
		let nochmal_lesen = 2;
		/** Was gerade unterwegs ist. Meist eins, höchstens zwei. */
		const versuche = new Set<AbortController>();
		let pause: ReturnType<typeof setTimeout> | undefined;
		let uhr = setTimeout(async () => {
			const da = await erreichbar(DA_MS);
			if (!offen) return;
			if (!da) return aufgeben();
			// Er ist da. Ist er nur langsam, oder hängt die Frage in einer Leitung, die es nicht mehr gibt? Noch einmal fragen, die erste Antwort gilt.
			versuchen();
			uhr = setTimeout(aufgeben, HOECHSTENS_MS);
		}, NACHSEHEN_MS);

		function versuchen() {
			const halt = new AbortController();
			const f = frage();
			versuche.add(halt);
			const gescheitert = () => {
				versuche.delete(halt);
				if (!offen || versuche.size) return;
				if (!geht_auf(url) || zuletzt.has(adresse(url)) || performance.now() - beginn > NOCHMAL_BIS_MS) return aufgeben();
				pause = setTimeout(versuchen, NOCHMAL_MS);
			};
			void behutsam_holen(holen, { signal: halt.signal, gescheitert, auch_fehler: true, seite: adresse(url) }).then((a) => {
				if (!offen) return halt.abort();
				versuche.delete(halt);
				if (f.ab !== nr && nochmal_lesen-- > 0) return (halt.abort(), versuchen());
				vorbei();
				fertig(merken(url, a, f));
			});
		}
		function vorbei() {
			offen = false;
			clearTimeout(uhr);
			clearTimeout(pause);
			laufend.delete(dieser);
			for (const v of versuche) v.abort();
		}
		function aufgeben() {
			if (!offen) return;
			vorbei();
			if (!geht_auf(url)) return dieser.geoeffnet ? fertig(neu_ansetzen(url)) : scheitern(new TypeError('Failed to fetch'));
			zweifel?.();
			const alt = gemerkt(url);
			if (alt) {
				void navigating.complete?.then(() => von_vorhin(alt.um), () => undefined);
				return fertig(alt.antwort);
			}
			geblieben();
			void bleiben().then(() => fertig(neu_ansetzen(url)));
		}
		versuchen();
	});
}

/** Erst danach: Beim Start gibt es Wichtigeres. */
const START_MERKEN_MS = 3000;
/** Kommt es nicht ganz, soll es keine Verbindung belegen. */
const START_FRIST_MS = 10_000;

/**
 * Die Daten der Seite, mit der die App aufging, kamen mit dem HTML und nicht über einen Abruf. Damit
 * „‹ …“ auch dorthin ohne Netz zurückführt, werden sie nachgeholt. `holen`: das `fetch` des Browsers,
 * denn dafür wartet niemand auf eine Seite. Aus `onMount`, gibt das Aufräumen zurück.
 */
export function start_merken(holen: typeof fetch): () => void {
	const url = new URL(`${location.pathname.replace(/\/$/, '')}/__data.json${location.search}`, location.href);
	const halt = new AbortController();
	let uhr = setTimeout(() => {
		const f = frage();
		uhr = setTimeout(() => halt.abort(), START_FRIST_MS);
		void holen(url, { signal: halt.signal }).then((a) => merken(url, a, f).text()).catch(() => undefined).finally(() => clearTimeout(uhr));
	}, START_MERKEN_MS);
	return () => {
		clearTimeout(uhr);
		halt.abort();
	};
}
