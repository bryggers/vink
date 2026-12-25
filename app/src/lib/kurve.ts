/** Zeitbereiche und Form der Verlaufskurve, für Server und Seite. */
import type { Vergleich, Wertart } from './ausdruck';

export type Kurve = {
	/** [Sekunden seit 1970, Wert], Lücken als `null`-Wert. */
	punkte: [number, number | null][];
	schwelle: number | null;
	vergleich: Vergleich | null;
	art: Wertart;
	/** Einheit hinter dem Wert, aus der Beschreibung der Regel (`°C`, `Std.`), sonst leer. */
	einheit: string;
	von: number;
	bis: number;
	bereich: Zeitbereich;
};

export type Zeitbereich = '6h' | '24h' | '7d';

export const BEREICHE_ZEIT: Record<Zeitbereich, { text: string; vorlesen: string; sekunden: number; schritt: number }> = {
	'6h': { text: '6\u00a0Std.', vorlesen: '6 Stunden', sekunden: 6 * 3600, schritt: 120 },
	'24h': { text: '24\u00a0Std.', vorlesen: '24 Stunden', sekunden: 24 * 3600, schritt: 300 },
	'7d': { text: '7\u00a0Tage', vorlesen: '7 Tage', sekunden: 7 * 86400, schritt: 1800 }
};

export const ZEITBEREICHE = Object.keys(BEREICHE_ZEIT) as Zeitbereich[];

export function zeitbereich(roh: string | null | undefined): Zeitbereich {
	return roh === '6h' || roh === '7d' ? roh : '24h';
}
