/**
 * Was sich in Vink tut, für alle, die gerade zuhören: offene Seiten
 * (`/live`) und Programme (`/api/v1/ereignisse`). Ein Prozess, also reicht
 * eine Menge im Speicher. Verpasstes reicht niemand nach; wer sich
 * verbindet, lädt einmal alles.
 */

/** Was Vink aufs Handy schickt, für Programme (docs/api.md, „Ereignisse“). */
export type Mitteilungsereignis = {
	art: 'alarm' | 'entwarnung';
	name: string;
	titel: string;
	text: string;
	schwere: string;
	feuernd: number;
	behoben: number;
	alarm_ids: number[];
};

export type Ereignis = { art: 'aenderung' } | { art: 'mitteilung'; daten: Mitteilungsereignis };

type Hoerer = (e: Ereignis) => void;

const hoerer = new Set<Hoerer>();
/** Womit ein Strom geöffnet wurde (Schlüssel oder Sitzung) und ob das noch gilt. `wem: null` endet nur von selbst. */
export type Stromzugang = { wem: string | null; gilt: () => Promise<boolean> };

/** Offene Ströme und womit sie geöffnet wurden. */
const stroeme = new Map<() => void, string | null>();

export const strom_von_sitzung = (hash: string) => `sitzung:${hash}`;

/** Der Kommentar, den docs/api.md den Programmen zusagt. */
const HERZSCHLAG = ': herzschlag\n';
/**
 * Seiten bekommen dazu ein Ereignis mit Namen: Von einem Kommentar erfährt
 * eine `EventSource` nichts, und erst am ausbleibenden `puls` merkt der
 * Browser, dass die Leitung tot ist (lib/leitung.ts). Programme öffnen ihren
 * Strom mit einem Schlüssel und bekommen nur, was ihnen zugesagt ist.
 */
const lebenszeichen = (wem: string | null) => (wem === null || wem.startsWith(strom_von_sitzung('')) ? `${HERZSCHLAG}event: puls\ndata: 1\n\n` : `${HERZSCHLAG}\n`);

export function anmelden(h: Hoerer): () => void {
	hoerer.add(h);
	return () => hoerer.delete(h);
}

/** Ohne Angabe: Etwas an Alarmen oder Stummschaltungen ist anders, bitte neu laden. */
export function melden(e: Ereignis = { art: 'aenderung' }) {
	for (const h of hoerer) {
		try {
			h(e);
		} catch {
			hoerer.delete(h);
		}
	}
}

/**
 * Ein Strom aus Server-Sent Events. `uebersetzen` macht aus einem Ereignis
 * Name und Nutzlast, `null` lässt es weg. Alle 25 s ein Lebenszeichen, damit
 * Proxys und Safari die Verbindung nicht für tot halten.
 *
 * Er endet mit dem Schlüssel oder der Sitzung, womit er geöffnet wurde
 * (`stroeme_schliessen`). Ob die noch gelten, fragt er gleich nach dem
 * Eintragen noch einmal: Zwischen Einlass und Eintragen könnte der
 * Schlüssel widerrufen worden sein.
 */
export function ereignisstrom(signal: AbortSignal, { wem, gilt }: Stromzugang, uebersetzen: (e: Ereignis) => { name: string; daten: unknown } | null): Response {
	let aufraeumen = () => {};
	const strom = new ReadableStream<string>({
		start(steuerung) {
			steuerung.enqueue('retry: 5000\n\n');
			const abmelden = anmelden((e) => {
				const x = uebersetzen(e);
				if (x) steuerung.enqueue(`event: ${x.name}\ndata: ${JSON.stringify(x.daten)}\n\n`);
			});
			const puls = setInterval(() => {
				try {
					steuerung.enqueue(lebenszeichen(wem));
				} catch {
					clearInterval(puls);
				}
			}, 25_000);
			const schliessen = () => {
				aufraeumen();
				try {
					steuerung.close();
				} catch {
					/* schon zu */
				}
			};
			stroeme.set(schliessen, wem);
			aufraeumen = () => {
				abmelden();
				stroeme.delete(schliessen);
				clearInterval(puls);
			};
			signal.addEventListener('abort', schliessen);
			void gilt().then((ja) => ja || schliessen(), schliessen);
		},
		cancel: () => aufraeumen()
	});
	return new Response(strom.pipeThrough(new TextEncoderStream()), {
		headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
	});
}

/** Der Schlüssel oder die Sitzung ist weg: Was damit offen ist, endet sofort. */
export function stroeme_schliessen(wem: string) {
	for (const [schliessen, w] of [...stroeme]) if (w === wem) schliessen();
}

/** Dasselbe für gelöschte Zeilen aus `sitzung`. */
export function sitzungen_verstummen(weg: { id: string }[]) {
	for (const s of weg) stroeme_schliessen(strom_von_sitzung(s.id));
}

/** Beim Beenden: Sonst wartet der Server auf offene Ströme. */
export function alle_stroeme_schliessen() {
	for (const s of [...stroeme.keys()]) {
		try {
			s();
		} catch {
			// schon zu
		}
	}
	stroeme.clear();
}
