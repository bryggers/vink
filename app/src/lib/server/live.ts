/**
 * Was sich in Vink tut, für alle, die gerade zuhören: offene Seiten
 * (`/live`) und Programme (`/api/v1/ereignisse`). Ein Prozess, also reicht
 * eine Menge im Speicher. Verpasstes reicht niemand nach. Eine Seite erfährt
 * beim Verbinden, bei welcher Nummer Vink steht, und lädt, wenn sie eine
 * kleinere zeigt; Programme laden einmal alles.
 */
import { randomUUID } from 'node:crypto';
import type { Stand } from '#lib/frische';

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

/** Zählt jede Änderung an Alarmen und Stummschaltungen (lib/frische.ts). Nach einem Neustart von vorn, dann mit anderem `lauf`. */
let nummer = 0;
const lauf = randomUUID().slice(0, 8);
export const stand = (): Stand => ({ lauf, nummer });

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

/** Ohne Angabe: Etwas an Alarmen oder Stummschaltungen ist anders, bitte neu laden. Erst rufen, wenn es gespeichert ist. */
export function melden(e: Ereignis = { art: 'aenderung' }) {
	if (e.art === 'aenderung') nummer++;
	for (const h of hoerer) {
		try {
			h(e);
		} catch {
			hoerer.delete(h);
		}
	}
}

/** So viele Mitteilungen warten höchstens auf einen, der nicht liest. */
const RUECKSTAU = 100;

/**
 * Ein Strom aus Server-Sent Events. `uebersetzen` macht aus einem Ereignis
 * Name und Nutzlast, `null` lässt es weg. `anfang` kommt als Erstes, gelesen,
 * wenn der Strom schon zuhört: Dazwischen geht nichts verloren. Alle 25 s ein
 * Lebenszeichen, damit Proxys und Safari die Verbindung nicht für tot halten.
 *
 * Er endet mit dem Schlüssel oder der Sitzung, womit er geöffnet wurde
 * (`stroeme_schliessen`). Ob die noch gelten, fragt er gleich nach dem
 * Eintragen noch einmal: Zwischen Einlass und Eintragen könnte der
 * Schlüssel widerrufen worden sein.
 *
 * Liest gerade niemand, wartet, was kommt: „Etwas ist anders“ nur einmal, das
 * jüngste genügt. Wer bis zum übernächsten Lebenszeichen nicht liest oder zu
 * viele Mitteilungen liegen lässt, wird getrennt. Er verbindet sich neu und lädt
 * dann ohnehin alles.
 */
export function ereignisstrom(
	signal: AbortSignal,
	{ wem, gilt }: Stromzugang,
	uebersetzen: (e: Ereignis) => { name: string; daten: unknown } | null,
	anfang?: () => { name: string; daten: unknown }
): Response {
	let aufraeumen = () => {};
	let nachreichen = () => {};
	const strom = new ReadableStream<string>({
		start(steuerung) {
			steuerung.enqueue('retry: 5000\n\n');
			const wartet: { text: string; ersetzbar: boolean }[] = [];
			let stockt = 0;
			let geprueft = false;
			nachreichen = () => {
				stockt = 0;
				while (geprueft && wartet.length && steuerung.desiredSize! > 0) steuerung.enqueue(wartet.shift()!.text);
			};
			const senden = (x: { name: string; daten: unknown } | null | undefined, ersetzbar = false) => {
				if (!x) return;
				const i = ersetzbar ? wartet.findIndex((w) => w.ersetzbar) : -1;
				if (i >= 0) wartet.splice(i, 1);
				wartet.push({ text: `event: ${x.name}\ndata: ${JSON.stringify(x.daten)}\n\n`, ersetzbar });
				if (geprueft && steuerung.desiredSize! > 0) nachreichen();
				else if (wartet.length > RUECKSTAU) schliessen();
			};
			const abmelden = anmelden((e) => senden(uebersetzen(e), e.art === 'aenderung'));
			const puls = setInterval(() => {
				if (steuerung.desiredSize! > 0) steuerung.enqueue(lebenszeichen(wem));
				else if (++stockt > 1) schliessen();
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
				wartet.length = 0;
				stroeme.delete(schliessen);
				clearInterval(puls);
			};
			senden(anfang?.());
			signal.addEventListener('abort', schliessen);
			// Erst nach der Prüfung senden, auch wenn zwischenzeitlich eine Mitteilung kam.
			void gilt().then((ja) => {
				if (!ja) return schliessen();
				geprueft = true;
				nachreichen();
			}, schliessen);
		},
		pull: () => nachreichen(),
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
