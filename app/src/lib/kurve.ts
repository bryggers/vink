/** Zeitbereiche und Form der Verlaufskurve, für Server und Seite, und was sie zeigt, in einem Satz. */
import { wert_text, type Vergleich, type Wertart } from './ausdruck';
import { ausgeschrieben, dauer } from './zeit';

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

export const BEREICHE_ZEIT: Record<Zeitbereich, { text: string; /** Hinter „in“ und „seit über“. */ vorlesen: string; sekunden: number; schritt: number }> = {
	'6h': { text: '6\u00a0Std.', vorlesen: '6 Stunden', sekunden: 6 * 3600, schritt: 120 },
	'24h': { text: '24\u00a0Std.', vorlesen: '24 Stunden', sekunden: 24 * 3600, schritt: 300 },
	'7d': { text: '7\u00a0Tage', vorlesen: '7 Tagen', sekunden: 7 * 86400, schritt: 1800 }
};

export const ZEITBEREICHE = Object.keys(BEREICHE_ZEIT) as Zeitbereich[];

export function zeitbereich(roh: string | null | undefined): Zeitbereich {
	return roh === '6h' || roh === '7d' ? roh : '24h';
}

const ERFUELLT: Record<Vergleich, (wert: number, schwelle: number) => boolean> = {
	'>': (w, s) => w > s,
	'>=': (w, s) => w >= s,
	'<': (w, s) => w < s,
	'<=': (w, s) => w <= s,
	'==': (w, s) => w === s,
	'!=': (w, s) => w !== s
};
const WO: Record<Vergleich, (schwelle: string) => string> = {
	'>': (s) => `über der Schwelle von ${s}`,
	'>=': (s) => `über der Schwelle von ${s}`,
	'<': (s) => `unter der Schwelle von ${s}`,
	'<=': (s) => `unter der Schwelle von ${s}`,
	'==': (s) => `bei ${s}`,
	'!=': (s) => `nicht bei ${s}`
};
/**
 * Das Bild für VoiceOver: „Seit 4 Stunden über der Schwelle von 85 %, zuletzt 91 %.“ Ist der Wert gerade nicht
 * drüber, dann, wo er sich in dem Zeitraum bewegte. `laeuft`: Der Alarm ist noch aktiv, es müssten also Werte kommen.
 */
export function kurve_satz(k: Kurve, laeuft: boolean): string {
	const da = k.punkte.filter((p): p is [number, number] => p[1] !== null);
	const letzter = da.at(-1);
	if (!letzter) return 'Keine Werte.';
	const { vorlesen: zeitraum, schritt } = BEREICHE_ZEIT[k.bereich];
	const text = (v: number) => wert_text(v, k.art, k.einheit);
	const zuletzt = `zuletzt ${text(letzter[1])}`;
	const satz = (...teile: string[]) => teile.map((t) => ausgeschrieben(t).replace(/[^.]$/, '$&.')).join(' ');
	const schwelle = k.schwelle === null ? [] : [`Schwelle ${text(k.schwelle)}`];

	const still = k.bis - letzter[0];
	if (laeuft && still > 3 * schritt) return satz(`Seit ${dauer(still * 1000)} keine Werte mehr, ${zuletzt}`, ...schwelle);

	if (k.schwelle !== null && k.vergleich) {
		const drueber = (v: number | null) => v !== null && ERFUELLT[k.vergleich!](v, k.schwelle!);
		// Von hinten bis zur ersten Lücke oder dem ersten Wert, der noch in Ordnung war.
		let ab = k.punkte.length;
		while (ab > 0 && drueber(k.punkte[ab - 1][1])) ab--;
		if (ab < k.punkte.length) {
			// Reicht es bis an den Rand, war es vielleicht schon davor so.
			const seit = k.punkte[ab][0] - k.von < 3 * schritt ? `über ${zeitraum}` : dauer((k.bis - k.punkte[ab][0]) * 1000);
			const wo = WO[k.vergleich](text(k.schwelle));
			return satz(k.vergleich === '==' ? `Seit ${seit} ${wo}` : `Seit ${seit} ${wo}, ${zuletzt}`);
		}
	}
	const werte = da.map(([, v]) => v);
	const [von, bis] = [Math.min(...werte), Math.max(...werte)].map(text);
	return satz(`In ${zeitraum} ${von === bis ? `immer ${von}` : `zwischen ${von} und ${bis}, ${zuletzt}`}`, ...schwelle);
}
