/**
 * „Schwelle ausprobieren“: fragt nach dem Ausdruck der Regel über sieben
 * Tage, mit der heutigen und mit einer neuen Schwelle, und rechnet daraus
 * Alarme (lib/schwelle.ts). Nur lesend, an der Regel ändert sich nichts.
 */
import { mit_schwelle } from '#lib/ausdruck';
import { nachrechnen, raster, type Probe } from '#lib/schwelle';
import { EingabeFehler } from './fehler';
import { messwerte_zugang, reihe } from './messwerte';

const TAGE = 7;
/** Mehr Serien, die die Bedingung erfüllen, wären keine sinnvolle Regel mehr. */
const HOECHSTENS_SERIEN = 2000;

async function wahr_zeiten(ausdruck: string, von: number, bis: number, schritt: number): Promise<number[][]> {
	const serien = await reihe(ausdruck, { von, bis, schritt, ms: 20_000 });
	if (serien.length > HOECHSTENS_SERIEN) {
		throw new EingabeFehler('Mit dieser Schwelle wären zu viele Serien betroffen, das rechnet Vink nicht nach.', 422);
	}
	return serien.map((s) => s.values.filter(([, v]) => Number.isFinite(Number(v))).map(([t]) => Number(t)));
}

export async function probieren(r: { ausdruck: string; wartezeit: number }, schwelle: number): Promise<Probe> {
	if (!(await messwerte_zugang())) throw new EingabeFehler('Dafür fehlt eine Verbindung zu den Messwerten (Einstellungen › Quellen).', 409);
	const neu = mit_schwelle(r.ausdruck, schwelle);
	if (!neu) throw new EingabeFehler('Diese Regel hat keine einfache Schwelle.', 422);
	const schritt = raster(r.wartezeit);
	const bis = Math.floor(Date.now() / 1000 / schritt) * schritt;
	const von = bis - TAGE * 86400;
	const [a, b] = await Promise.all([wahr_zeiten(r.ausdruck, von, bis, schritt), wahr_zeiten(neu, von, bis, schritt)]);
	return {
		heute: nachrechnen(a, r.wartezeit, schritt),
		neu: nachrechnen(b, r.wartezeit, schritt),
		schwelle,
		tage: TAGE,
		schritt
	};
}
