/** Die Verlaufskurve in einem Satz, für alle, die das Bild nicht sehen (lib/kurve.ts). */
import { describe, expect, it } from 'vitest';
import { BEREICHE_ZEIT, kurve_satz, type Kurve, type Zeitbereich } from '#lib/kurve';

const BIS = 1_790_000_000;
/** `wert` nach Stunden vor dem Ende, `null` ist eine Lücke. */
function kurve(wert: (vor: number) => number | null, { bereich = '24h', ...rest }: Partial<Kurve> & { bereich?: Zeitbereich } = {}): Kurve {
	const { sekunden, schritt } = BEREICHE_ZEIT[bereich];
	const von = BIS - sekunden;
	const punkte: Kurve['punkte'] = [];
	for (let t = von; t <= BIS; t += schritt) punkte.push([t, wert((BIS - t) / 3600)]);
	return { punkte, schwelle: 85, vergleich: '>', art: 'prozent', einheit: '', von, bis: BIS, bereich, ...rest };
}
const steigt = (vor: number) => (vor <= 4 ? 91 : 79);

describe('Solange der Alarm aktiv ist', () => {
	it.each([
		['seit wann, wo und wie weit', kurve(steigt), 'Seit 4 Stunden über der Schwelle von 85 %, zuletzt 91 %.'],
		['darunter', kurve((v) => (v <= 0.5 ? 4 : 30), { schwelle: 10, vergleich: '<' }), 'Seit 30 Minuten unter der Schwelle von 10 %, zuletzt 4 %.'],
		['war es schon vor dem Bild so', kurve(() => 91), 'Seit über 24 Stunden über der Schwelle von 85 %, zuletzt 91 %.'],
		['auch in Tagen', kurve(() => 91, { bereich: '7d' }), 'Seit über 7 Tagen über der Schwelle von 85 %, zuletzt 91 %.'],
		['ein fester Wert', kurve((v) => (v <= 0.25 ? 0 : 1), { schwelle: 0, vergleich: '==', art: 'zahl' }), 'Seit 15 Minuten bei 0.'],
		['und wenn er fehlt', kurve((v) => (v <= 1 ? 0 : 1), { schwelle: 1, vergleich: '!=', art: 'zahl' }), 'Seit 1 Stunde nicht bei 1, zuletzt 0.'],
		['Dauern sind ausgeschrieben', kurve((v) => (v <= 2 ? 7200 : 60), { schwelle: 3600, art: 'dauer' }), 'Seit 2 Stunden über der Schwelle von 1 Stunde, zuletzt 2 Stunden.']
	])('%s', (_, k, satz) => expect(kurve_satz(k, true)).toBe(satz));

	it('zählt nur bis zur letzten Lücke: Was darin war, weiß niemand', () => {
		expect(kurve_satz(kurve((v) => (v > 1.9 && v < 2.6 ? null : 91)), true)).toMatch(/^Seit 1 Stunde 5\d Minuten über/);
	});

	it('kommen keine Werte mehr, sagt sie das statt „seit“', () => {
		expect(kurve_satz(kurve((v) => (v < 3 ? null : 91)), true)).toBe('Seit 3 Stunden keine Werte mehr, zuletzt 91 %. Schwelle 85 %.');
	});
});

describe('Sonst, wo sich der Wert bewegte', () => {
	it.each([
		['nach dem Ende', kurve((v) => (v < 1 ? 62 : v < 5 ? 97 : 40)), 'In 24 Stunden zwischen 40 % und 97 %, zuletzt 62 %. Schwelle 85 %.'],
		['ohne Schwelle', kurve(steigt, { schwelle: null, vergleich: null }), 'In 24 Stunden zwischen 79 % und 91 %, zuletzt 91 %.'],
		['immer gleich', kurve(() => 12, { bereich: '7d' }), 'In 7 Tagen immer 12 %. Schwelle 85 %.'],
		['gar nichts', kurve(() => null), 'Keine Werte.']
	])('%s', (_, k, satz) => expect(kurve_satz(k, false)).toBe(satz));
});
