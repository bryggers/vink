/**
 * Zahlen über Vink selbst, im Textformat von Prometheus. Nur Zahlen,
 * keine Inhalte. Zwei Wege: Prometheus liest `/metrics`, oder Vink
 * schickt sie jede Minute an `METRIK_URL` (VictoriaMetrics nimmt das so).
 *
 * Beispielregeln, mit denen Vink sich überwachen lässt, stehen in
 * docker/beispiele/komplett/regeln/vink.yml.
 */
import { METRIK_URL } from '$app/env/private';
import { abgleich_stand, zahl_aktiv } from './alarme';
import { abrufen } from './abruf';
import { geraete_zahl } from './push';

const zaehler = { eingang: 0, ersatz_fehler: 0 };

export function zaehlen(name: keyof typeof zaehler) {
	zaehler[name]++;
}

export async function metriken_text(jetzt = new Date()): Promise<string> {
	const aktiv = await zahl_aktiv();
	const stand = abgleich_stand();
	const satz = (name: string, art: 'gauge' | 'counter', hilfe: string, werte: [string, number][]) =>
		[`# HELP ${name} ${hilfe}`, `# TYPE ${name} ${art}`, ...werte.map(([l, w]) => `${name}${l} ${w}`)].join('\n');
	return (
		[
			satz('vink_aktiv', 'gauge', 'Feuernde Alarme: alle, laute (nicht stumm) und laute kritische', [
				['{art="alle"}', aktiv.alle],
				['{art="laut"}', aktiv.laut],
				['{art="kritisch"}', aktiv.kritisch]
			]),
			satz('vink_geraete', 'gauge', 'Geraete, die fuer Mitteilungen angemeldet sind', [['', await geraete_zahl()]]),
			satz('vink_eingaenge_total', 'counter', 'Angenommene Webhooks und Standmeldungen seit dem Start', [['', zaehler.eingang]]),
			satz('vink_ersatz_fehler_total', 'counter', 'Gescheiterte Versuche ueber den Ersatzweg seit dem Start', [['', zaehler.ersatz_fehler]]),
			// Ohne Alertmanager fehlt die Zahl, statt dauernd „kaputt“ zu sagen.
			...(stand ? [satz('vink_abgleich_ok', 'gauge', '1, wenn der letzte Abgleich mit Alertmanager gelang', [['', stand.ok ? 1 : 0]])] : []),
			satz('vink_metriken_zeitstempel', 'gauge', 'Wann diese Zahlen entstanden, in Sekunden seit 1970', [['', Math.floor(jetzt.getTime() / 1000)]])
		].join('\n') + '\n'
	);
}

export async function metriken_schicken() {
	if (!METRIK_URL) return;
	await abrufen({ url: METRIK_URL }, '', { method: 'POST', body: await metriken_text(), ms: 5000 });
}
