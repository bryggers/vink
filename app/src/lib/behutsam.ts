/**
 * SvelteKit nur Antworten geben, an denen es nicht scheitert. Bekommt es eine schlechte, lädt es die ganze Seite neu
 * oder zeigt die Fehlerseite, und weg ist, was dastand und was in einem Blatt gerade getippt war.
 */

/** So lange darf zwischen zwei Zeilen nichts kommen. Großzügig: Was eine Seite nachreicht, ist manchmal nur langsam. */
const STILLE_MS = 60_000;
/** Liegt die App so lange im Hintergrund, wartet niemand mehr auf den Rest. */
const SCHONZEIT_MS = 5000;

/** Jede eigene Antwort trägt die Fassung. Was ohne kommt, schickt jemand davor: ein Proxy, eine Anmeldeseite, das WLAN im Hotel. */
const mit_fassung = (a: Response) => a.headers.has('x-sveltekit-version');
/** Nur einen Weg, den es nicht gibt, beantwortet SvelteKit ohne. Das erkennt man an der Form. Wer nachlädt, ist schon dort: Dann sagt das jemand davor. */
const kein_weg = (a: Response, zeilen: Uint8Array) => a.status === 404 && (gelesen(zeilen) as { status?: number } | undefined)?.status === 404;

/** Das legt sich wieder. Alles andere ist eine Auskunft: Den Eintrag gibt es nicht mehr, oder man darf ihn nicht sehen. */
const voruebergehend = (status: number) => status >= 500 || status === 408 || status === 425 || status === 429;

/** Eine Zeile, `undefined` für eine halbe: Auch wer sauber auflegt, tut es manchmal mittendrin. */
function gelesen(zeile: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(zeile));
	} catch {
		return undefined;
	}
}

/**
 * SvelteKit liest die Antwort zeilenweise. Reißt sie unterwegs ab, fehlt der Rest
 * eben: Eine halbe Zeile hielte es für einen Fehler. Ganz abwarten geht auch
 * nicht, was eine Seite nachreicht, steht erst in den späteren.
 */
async function* ganze_zeilen(strom: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<Uint8Array<ArrayBuffer>, void> {
	const leser = strom.getReader();
	const abbruch = new Promise<null>((weg) => signal.addEventListener('abort', () => weg(null), { once: true }));
	let rest = new Uint8Array();
	try {
		for (;;) {
			const teil = signal.aborted ? null : await Promise.race([leser.read().catch(() => null), abbruch]);
			if (!teil) return;
			if (teil.done) {
				if (gelesen(rest) !== undefined) yield rest;
				return;
			}
			const da = new Uint8Array(rest.length + teil.value.length);
			da.set(rest);
			da.set(teil.value, rest.length);
			const ende = da.lastIndexOf(10) + 1;
			if (ende) yield da.slice(0, ende);
			rest = da.slice(ende);
		}
	} finally {
		void leser.cancel().catch(() => undefined);
	}
}

/** Scheitert auf dem Server eine `load`-Funktion, antwortet SvelteKit trotzdem mit 200. Der Fehler steckt in der ersten Zeile. */
function taugt(zeilen: Uint8Array, auch_fehler: boolean): boolean {
	const erste = gelesen(zeilen.subarray(0, zeilen.indexOf(10) + 1 || undefined)) as { nodes?: ({ type?: string; error?: { status?: number } } | null)[] } | undefined;
	return erste !== undefined && (auch_fehler || !erste?.nodes?.some((n) => n?.type === 'error' && voruebergehend(n.error?.status ?? 500)));
}

/** Antworten, die noch etwas nachreichen, und für welche Seite. */
const offene = new Map<AbortController, string>();

/** Jetzt ist diese Seite zu sehen: Auf den Rest aller anderen wartet niemand mehr. */
export function nur_noch(seite: string) {
	for (const [halt, s] of offene) if (s !== seite) halt.abort();
}

/**
 * Holt die Antwort auf `__data.json` für SvelteKit. Taugt sie nichts, bekommt es gar keine und wartet, bis das
 * nächste Nachladen dieses ablöst. `gescheitert` sagt es dem, der darauf wartet. Geht eine Seite auf, taugt mit
 * `auch_fehler` auch ein Fehler der App selbst: Den soll man dort lesen.
 *
 * Steht die erste Zeile, darf der Rest dauern, aber nicht ewig: Eine Verbindung, an der nichts mehr kommt, hielte
 * bald alle weiteren auf. Er endet nach langer Stille, im Hintergrund, sobald die nächste Antwort für dieselbe
 * `seite` da ist, denn die bringt alles noch einmal mit, und wenn eine andere zu sehen ist (`nur_noch`).
 */
export async function behutsam_holen(
	holen: (signal: AbortSignal) => Promise<Response>,
	{ signal, gescheitert, auch_fehler = false, seite = '' }: { signal: AbortSignal; gescheitert: () => void; auch_fehler?: boolean; seite?: string }
): Promise<Response> {
	// SvelteKit fragt erst einen Augenblick später. Will es bis dahin niemand mehr, bräche eine Anfrage niemand mehr ab, und Chrome hielte dahinter jede weitere an dieselbe Adresse zurück.
	if (signal.aborted) return (gescheitert(), new Promise(() => {}));
	const halt = new AbortController();
	const abbrechen = () => halt.abort();
	signal.addEventListener('abort', abbrechen, { once: true });
	const a = await holen(halt.signal).catch(() => null);
	const zeilen = a?.body && (mit_fassung(a) || (auch_fehler && a.status === 404)) && (auch_fehler || !voruebergehend(a.status)) ? ganze_zeilen(a.body, halt.signal) : null;
	const erste = (await zeilen?.next())?.value;
	if (!a || !zeilen || !erste || (a.ok ? !taugt(erste, auch_fehler) : !mit_fassung(a) && !kein_weg(a, erste))) {
		signal.removeEventListener('abort', abbrechen);
		abbrechen();
		void zeilen?.return();
		gescheitert();
		return new Promise(() => {});
	}

	for (const [davor, s] of offene) if (s === seite) davor.abort();
	offene.set(halt, seite);
	let stille: ReturnType<typeof setTimeout> | undefined;
	let schonzeit: ReturnType<typeof setTimeout> | undefined;
	const weiter = () => {
		clearTimeout(stille);
		stille = setTimeout(abbrechen, STILLE_MS);
	};
	const sicht = () => {
		clearTimeout(schonzeit);
		if (document.visibilityState === 'hidden') schonzeit = setTimeout(abbrechen, SCHONZEIT_MS);
	};
	const fertig = () => {
		clearTimeout(stille);
		clearTimeout(schonzeit);
		document.removeEventListener('visibilitychange', sicht);
		signal.removeEventListener('abort', abbrechen);
		offene.delete(halt);
	};
	weiter();
	document.addEventListener('visibilitychange', sicht);
	const antwort = new ReadableStream<Uint8Array>({
		start: (c) => c.enqueue(erste),
		async pull(c) {
			const { value } = await zeilen.next();
			if (value) {
				weiter();
				c.enqueue(value);
			} else {
				fertig();
				c.close();
			}
		},
		cancel() {
			fertig();
			abbrechen();
			void zeilen.return();
		}
	});
	return new Response(antwort, a);
}
