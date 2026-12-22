/**
 * Woher kam man? Der Zurück-Knopf einer Seite geht per `history.back()`
 * zurück, wenn die Seite davor genau sein Ziel ist – dann bleibt die
 * Liste an ihrer Stelle stehen und es schiebt wie in iOS. Sonst (direkt
 * aus einer Mitteilung geöffnet) ist er ein gewöhnlicher Verweis.
 */
export const verlauf = $state<{ davor: string | null }>({ davor: null });

export function merken(von: URL | null) {
	verlauf.davor = von ? von.pathname + von.search : null;
}
