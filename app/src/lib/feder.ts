/**
 * Rechnen für Gesten, ohne Seite und ohne Uhr (tests/feder.test.ts).
 * Strecken in px, Zeiten in ms, Tempo in px/ms.
 */

/** So weit gibt UIScrollView über seine Grenze hinaus nach. */
export const GUMMI = 0.55;

/** Über die Grenze gezogen: erst gut die Hälfte des Wegs, dann immer zäher. Weiter als `platz` kommt es nie. */
export function gummiband(weg: number, platz: number): number {
	if (!(platz > 0) || !weg) return 0;
	const x = GUMMI * Math.abs(weg);
	return (Math.sign(weg) * platz * x) / (platz + x);
}

/** Umgekehrt: welcher Weg des Fingers zu dieser Dehnung gehört. Wer in die laufende Bewegung greift, beginnt dort. */
export function gummiband_weg(dehnung: number, platz: number): number {
	if (!(platz > 0) || !dehnung) return 0;
	const y = Math.min(Math.abs(dehnung), platz * 0.95);
	return (Math.sign(dehnung) * platz * y) / (GUMMI * (platz - y));
}

/** Was vom Tempo des Fingers im Gummiband ankommt. */
export function gummiband_tempo(weg: number, tempo: number, platz: number): number {
	if (!(platz > 0)) return 0;
	return tempo * GUMMI * (platz / (platz + GUMMI * Math.abs(weg))) ** 2;
}

/** Was je Millisekunde vom Tempo bleibt, `UIScrollView.DecelerationRate.fast`. */
const AUSLAUF = 0.99;
/** So weit käme es noch, liefe es nach dem Loslassen einfach aus (WWDC 2018, „Designing Fluid Interfaces“). */
export const projektion = (tempo: number) => (tempo * AUSLAUF) / (1 - AUSLAUF);

/** Ab diesem Tempo rückwärts hat es sich jemand anders überlegt, egal wie weit schon gezogen ist. */
const UMKEHR = 0.15;
/** Losgelassen: Geht es weiter, oder zurück? Lage und Tempo zählen in der Richtung, in die es ginge. */
export const geht_weiter = (lage: number, tempo: number, schwelle: number): boolean => tempo > -UMKEHR && lage + projektion(tempo) > schwelle;

/** Eine Feder wie in SwiftUI: `antwort` (response) in ms, `daempfung` (dampingFraction). Bei 1 schwingt sie nicht über. */
export type Feder = { antwort: number; daempfung: number };
export type Stand = { lage: number; tempo: number };

/** Wo die Feder nach `t` steht. Beginnt sie mitten in einer Bewegung, nimmt sie deren Tempo mit. */
export function feder(f: Feder, von: number, nach: number, tempo: number, t: number): Stand {
	const w = (2 * Math.PI) / f.antwort;
	const x = von - nach;
	const d = Math.min(1, f.daempfung);
	const a = d * w;
	const e = Math.exp(-a * t);
	if (d === 1) {
		const b = tempo + w * x;
		return { lage: nach + (x + b * t) * e, tempo: (b - w * (x + b * t)) * e };
	}
	const g = w * Math.sqrt(1 - d * d);
	const b = (tempo + a * x) / g;
	const [c, s] = [Math.cos(g * t), Math.sin(g * t)];
	return { lage: nach + e * (x * c + b * s), tempo: e * ((b * g - a * x) * c - (x * g + a * b) * s) };
}

/** Abstand der Stützstellen. Dazwischen läuft der Browser gerade. */
export const TAKT = 1000 / 60;
const LAENGSTENS = 1200;

/**
 * Die ganze Bewegung als Stützstellen, die letzte genau am Ziel. `ende` hört früher auf, sobald sie dort
 * vorbeikommt: Ein Blatt, das draußen ist, läuft nicht noch unsichtbar aus.
 */
export function bahn(f: Feder, von: number, nach: number, tempo: number, ende = nach): number[] {
	const werte = [von];
	const vorbei = (l: number) => ende !== nach && (nach > von ? l >= ende : l <= ende);
	for (let t = TAKT; t < LAENGSTENS && !vorbei(von); t += TAKT) {
		const s = feder(f, von, nach, tempo, t);
		if (vorbei(s.lage) || (Math.abs(s.lage - nach) < 0.3 && Math.abs(s.tempo) < 0.02)) break;
		werte.push(s.lage);
	}
	werte.push(ende);
	return werte;
}

/** Wo eine Bahn nach `t` ist und wie schnell, gelesen wie der Browser sie zeigt. */
export function auf_bahn(werte: number[], t: number): Stand {
	const i = Math.min(Math.max(0, t) / TAKT, werte.length - 1);
	const a = Math.min(Math.floor(i), werte.length - 2);
	if (a < 0) return { lage: werte[0] ?? 0, tempo: 0 };
	const schritt = werte[a + 1] - werte[a];
	return { lage: werte[a] + schritt * (i - a), tempo: i >= werte.length - 1 ? 0 : schritt / TAKT };
}
