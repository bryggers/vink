/**
 * Zahl und Einheit bleiben in einer Zeile: Dazwischen steht ein geschütztes
 * Leerzeichen (`\u00a0`). Ebenso vor dem Punkt zwischen zwei Angaben: Er steht
 * am Ende einer Zeile, nie am Anfang der nächsten. Eigene Texte bekommen es
 * dort, wo sie entstehen (lib/zeit.ts, lib/ausdruck.ts, lib/regeln.ts), fremde
 * beim Anzeigen mit `fest()`, etwa die Beschreibung eines Alarms.
 *
 * Es gehört nur auf den Schirm. In Mitteilungen, in der Schnittstelle, in der
 * Suche und in geteilten Texten steht ein gewöhnliches: Dort vergleicht oder
 * verarbeitet sie vielleicht jemand.
 */
const EINHEITEN = [
	'%|°C?|€|[kMGT]?i?B|[kMG]?bit|k?Wh?|m?[VA]|Hz|[ckm]?m|h|m?s|min',
	'Sek|Min|Std|Tg|Uhr|Stück|Grad|Prozent',
	'Sekunden?|Minuten?|Stunden?|Tage?n?|Wochen?|Monate?n?|Jahre?n?',
	'(?:second|minute|hour|day|week)s?'
];
const VOR_EINHEIT = new RegExp(`(\\d) (?=(?:${EINHEITEN.join('|')})(?![\\p{L}\\d]))`, 'gu');

/** Für fremden Text, der gleich auf dem Schirm steht. */
export const fest = (text: string) => text.replace(VOR_EINHEIT, '$1\u00a0').replaceAll(' · ', '\u00a0· ');

/** Zurück zu gewöhnlichen Leerzeichen, für alles, was den Schirm verlässt. */
export const schlicht = (text: string) => text.replaceAll('\u00a0', ' ');
