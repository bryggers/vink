/**
 * „Schwelle ausprobieren“: wie oft hätte eine Regel mit
 * einer anderen Schwelle gefeuert? Reine Rechnung ohne Netz, getestet in
 * tests/schwelle.test.ts.
 *
 * Der Server fragt VictoriaMetrics nach dem Ausdruck der Regel (einmal
 * mit der heutigen, einmal mit der neuen Schwelle) über 7 Tage. Weil der
 * Ausdruck ein Vergleich ist, kommen nur die Zeitpunkte zurück, an denen
 * die Bedingung erfüllt war. Daraus macht `nachrechnen` Alarme wie
 * vmalert: Eine Folge ohne Lücke, die mindestens die Wartezeit (`for`)
 * dauert, ist ein Alarm. `keep_firing_for` bleibt außen vor.
 */
import type { Wertart } from './ausdruck';
import { tag_schluessel } from './zeit';

export type Ergebnis = {
	/** Wie viele Alarme. */
	alarme: number;
	/** Wie viele verschiedene Serien (Geräte, Ziele …) dabei waren. */
	serien: number;
	/** Wie lange alle zusammen gefeuert hätten, in Sekunden. */
	dauer: number;
	/** Alarme je Tag (Beginn des Feuerns), Schlüssel wie `tag_schluessel`. */
	je_tag: Record<string, number>;
};

export type Probe = {
	heute: Ergebnis;
	neu: Ergebnis;
	schwelle: number;
	tage: number;
	schritt: number;
};

/**
 * Aus den Zeitpunkten (Sekunden), an denen die Bedingung je Serie
 * erfüllt war, die Alarme. Fehlt mehr als anderthalb Schritte, ist die
 * Folge unterbrochen.
 */
export function nachrechnen(serien: number[][], wartezeit: number, schritt: number): Ergebnis {
	const e: Ergebnis = { alarme: 0, serien: 0, dauer: 0, je_tag: {} };
	for (const zeiten of serien) {
		const t = [...zeiten].sort((a, b) => a - b);
		let gefeuert = false;
		let i = 0;
		while (i < t.length) {
			let j = i;
			while (j + 1 < t.length && t[j + 1] - t[j] <= schritt * 1.5) j++;
			const anfang = t[i];
			const ende = t[j];
			// vmalert: feuert, sobald die Bedingung `wartezeit` lang ununterbrochen gilt.
			if (ende - anfang >= wartezeit) {
				const feuert_ab = anfang + wartezeit;
				e.alarme++;
				e.dauer += ende - feuert_ab + schritt;
				const tag = tag_schluessel(new Date(feuert_ab * 1000));
				e.je_tag[tag] = (e.je_tag[tag] ?? 0) + 1;
				gefeuert = true;
			}
			i = j + 1;
		}
		if (gefeuert) e.serien++;
	}
	return e;
}

/** Raster der Abfrage: fein genug für kurze Wartezeiten, grob genug für 7 Tage. */
export const raster = (wartezeit: number) => (wartezeit <= 600 ? 60 : 300);

/**
 * In welcher Einheit man die Schwelle eintippt: dieselbe, in der die App
 * sie anzeigt (Tage statt Sekunden, Prozent statt Anteil, GiB statt Byte).
 * `faktor` rechnet die Eingabe in den Wert im Ausdruck um.
 */
export function eingabe_einheit(art: Wertart, schwelle: number, einheit = ''): { faktor: number; text: string } {
	const a = Math.abs(schwelle);
	switch (art) {
		case 'dauer':
			if (a >= 86400 * 2) return { faktor: 86400, text: 'Tage' };
			if (a >= 3600) return { faktor: 3600, text: 'Std.' };
			if (a >= 60) return { faktor: 60, text: 'Min.' };
			return { faktor: 1, text: 'Sek.' };
		case 'anteil':
			return { faktor: 0.01, text: '%' };
		case 'prozent':
			return { faktor: 1, text: '%' };
		case 'bytes': {
			const grund = einheit || 'B';
			const stufen = ['', 'Ki', 'Mi', 'Gi', 'Ti'];
			let i = 0;
			while (i < stufen.length - 1 && a >= 1024 ** (i + 1)) i++;
			return { faktor: 1024 ** i, text: stufen[i] + grund };
		}
		default:
			return { faktor: 1, text: einheit };
	}
}

/** Was jemand ins Feld tippt: „80“, „80 %“, „0,5“, „1.234,5“. Kein Unsinn: dann `null`. */
export function eingabe_lesen(s: string): number | null {
	const m = s.replace(/\s/g, '').match(/^([+-]?(?:\d{1,3}(?:\.\d{3})+(?=,)|\d+))?(?:[.,](\d+))?[^\d,]*$/);
	if (!m || (m[1] === undefined && m[2] === undefined)) return null;
	return Number(`${(m[1] ?? '0').replaceAll('.', '')}.${m[2] ?? '0'}`);
}

/** Die Eingabe in der Anzeige-Einheit, gerundet, ohne Gleitkomma-Reste. */
export function eingabe_wert(schwelle: number, faktor: number): string {
	const v = schwelle / faktor;
	return String(Number(v.toPrecision(6)));
}
