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
const stroeme = new Set<() => void>();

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
 * Name und Nutzlast, `null` lässt es weg. Alle 25 s ein Kommentar, damit
 * Proxys und Safari die Verbindung nicht für tot halten.
 */
export function ereignisstrom(signal: AbortSignal, uebersetzen: (e: Ereignis) => { name: string; daten: unknown } | null): Response {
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
					steuerung.enqueue(': herzschlag\n\n');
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
			stroeme.add(schliessen);
			aufraeumen = () => {
				abmelden();
				stroeme.delete(schliessen);
				clearInterval(puls);
			};
			signal.addEventListener('abort', schliessen);
		},
		cancel: () => aufraeumen()
	});
	return new Response(strom.pipeThrough(new TextEncoderStream()), {
		headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
	});
}

/** Beim Beenden: Sonst wartet der Server auf offene Ströme. */
export function alle_stroeme_schliessen() {
	for (const s of [...stroeme]) {
		try {
			s();
		} catch {
			// schon zu
		}
	}
	stroeme.clear();
}
