/**
 * Hält Geheimnisse aus dem Log. Scheitert eine Abfrage, hängt Drizzle alle
 * Werte an den Fehlertext (`params: …`), darunter Sitzungen, Tokens und
 * Passwort-Hashes. Eine Sitzung aus dem Log zu kopieren hieße, angemeldet
 * zu sein. Fürs Suchen genügen die Abfrage und der Grund.
 *
 * Gefiltert wird an einer Stelle, `console.error` und `console.warn`, damit
 * auch Meldungen von SvelteKit und künftige Zeilen erfasst sind.
 */

import { ohne_zugang } from './woran';

/** Von „params:“ bis zum Aufrufstapel oder zum Ende; Werte dürfen Zeilenumbrüche enthalten. */
const WERTE = /\nparams: [\s\S]*?(?=\n {4}at |$)/g;
const kuerzen = (s: string) => ohne_zugang(s.replace(WERTE, '\nparams: …'));

function abfragefehler(x: unknown): x is Error {
	for (let f = x, tiefe = 0; f instanceof Error && tiefe < 5; f = f.cause, tiefe++) if (/\nparams: /.test(f.message)) return true;
	return false;
}

export function ohne_werte(x: unknown): unknown {
	if (typeof x === 'string') return kuerzen(x);
	if (!abfragefehler(x)) {
		const text = x instanceof Error ? (x.stack ?? x.message) : '';
		return ohne_zugang(text) === text ? x : ohne_zugang(text);
	}
	// Als Text: Am Fehler selbst hängen die Werte noch einmal (`params`, `detail`).
	const zeilen = [kuerzen(x.stack ?? x.message)];
	for (let f = x.cause, tiefe = 0; f instanceof Error && tiefe < 5; f = f.cause, tiefe++) zeilen.push(`Grund: ${kuerzen(f.message)}`);
	return zeilen.join('\n');
}

let geschuetzt = false;
export function log_schuetzen() {
	if (geschuetzt) return;
	geschuetzt = true;
	for (const art of ['error', 'warn'] as const) {
		const schreiben = console[art].bind(console);
		console[art] = (...teile: unknown[]) => schreiben(...teile.map(ohne_werte));
	}
}
