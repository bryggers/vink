/**
 * Tage nach dem Kalender der eingestellten Zone. Gerechnet wird mit dem Datum
 * und nicht mit 24 Stunden: Am Ende der Sommerzeit hat ein Tag 25, und wer
 * abends 24 Stunden abzieht, landet noch einmal am selben Tag.
 */
import { tag_schluessel, uhrzeit } from './zeit';

/** JJJJ-MM-TT des Tages, der `versatz` Tage nach `jetzt` liegt; -1 ist gestern. */
export function kalendertag(jetzt: Date | string, versatz: number): string {
	return new Date(Date.parse(`${tag_schluessel(jetzt)}T00:00:00Z`) + versatz * 86400_000).toISOString().slice(0, 10);
}

/** Was die Uhr an der Wand zu diesem Zeitpunkt zeigt, gelesen, als wäre es UTC. */
const wand = (t: number) => Date.parse(`${tag_schluessel(new Date(t))}T${uhrzeit(new Date(t))}:00Z`);

/**
 * Tag („JJJJ-MM-TT“) und Uhrzeit („HH:MM“) aus einem Formular als Zeitpunkt,
 * in der eingestellten Zone und nicht in der des Geräts: 10 Uhr meint auch
 * auf Reisen 10 Uhr zu Hause, so wie Vink es danach anzeigt. Wer am Mac das
 * Jahr tippt, ist erst im Jahr 2, dann im Jahr 20: Das ist noch keins.
 */
export function an_der_wand(tag: string, zeit: string): Date {
	const gemeint = Date.parse(`${tag}T${zeit}:00Z`);
	if (Number.isNaN(gemeint) || tag < '1000') return new Date(NaN);
	// Zweimal: Um die Zeitumstellung gilt am geratenen Zeitpunkt noch der andere Versatz.
	const geraten = gemeint - (wand(gemeint) - gemeint);
	return new Date(gemeint - (wand(geraten) - geraten));
}

/** Die letzten `tage` Tage, heute zuletzt. */
export const letzte_tage = (jetzt: Date | string, tage: number): string[] =>
	Array.from({ length: tage }, (_, i) => kalendertag(jetzt, i + 1 - tage));
