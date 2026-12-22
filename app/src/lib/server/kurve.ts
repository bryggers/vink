/**
 * Verlaufskurve eines Alarms: Ausdruck der Regel, Messwert über die Zeit
 * aus Prometheus oder VictoriaMetrics, Schwelle aus dem Vergleich.
 *
 * Alles hier ist Zugabe: Jeder Fehler (Quelle weg, Regel umbenannt,
 * Abfrage zu teuer) ergibt `null`, und die Detailseite zeigt den
 * Abschnitt einfach nicht. Nie eine Fehlermeldung an dieser Stelle.
 */
import { einheit, passende_serie, wertart, zerlegen } from '#lib/ausdruck';
import { BEREICHE_ZEIT, type Kurve, type Zeitbereich } from '#lib/kurve';
import { regel_finden } from '#lib/regeln';
import { reihe } from './messwerte';
import { regelwerk_wenn_da } from './regeln';

/** Die Kurve zu einem Alarm. `null`, wenn es keine gibt, etwa weil er nicht aus einer Regel kommt. */
export async function kurve(
	a: { name: string; labels: Record<string, string>; beginn: Date; ende: Date | null },
	bereich: Zeitbereich
): Promise<Kurve | null> {
	try {
		const r = regel_finden((await regelwerk_wenn_da()).regeln, a);
		if (!r) return null;
		const z = zerlegen(r.ausdruck);
		const b = BEREICHE_ZEIT[bereich];
		// Behoben: das Fenster endet kurz nach dem Ende, damit man sieht, wie es ausging.
		const jetzt = Date.now() / 1000;
		const bis = Math.floor(a.ende ? Math.min(jetzt, a.ende.getTime() / 1000 + b.sekunden * 0.15) : jetzt);
		const von = bis - b.sekunden;
		const serie = passende_serie(await reihe(z.wert, { von, bis, schritt: b.schritt }), a.labels);
		if (!serie || serie.values.length === 0) return null;
		const vorlagen = Object.values(r.annotationen);
		return {
			punkte: luecken(serie.values.map(([t, v]) => [t, Number(v)] as [number, number]), b.schritt),
			schwelle: z.schwelle,
			vergleich: z.vergleich,
			art: wertart(vorlagen),
			einheit: einheit(vorlagen),
			von,
			bis,
			bereich
		};
	} catch (f) {
		console.warn('[kurve]', a.name, f instanceof Error ? f.message : f);
		return null;
	}
}

/** Wo mehr als drei Schritte fehlen, eine Lücke einsetzen, damit die Linie dort abreißt. */
function luecken(werte: [number, number][], schritt: number): [number, number | null][] {
	const aus: [number, number | null][] = [];
	for (let i = 0; i < werte.length; i++) {
		if (i > 0 && werte[i][0] - werte[i - 1][0] > 3 * schritt) aus.push([werte[i - 1][0] + schritt, null]);
		const v = werte[i][1];
		aus.push([werte[i][0], Number.isFinite(v) ? v : null]);
	}
	return aus;
}
