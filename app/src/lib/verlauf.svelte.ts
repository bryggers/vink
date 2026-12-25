/**
 * Woher kam man? Der Zurück-Knopf einer Seite geht per `history.back()`
 * zurück, wenn die Seite davor genau sein Ziel ist – dann bleibt die
 * Liste an ihrer Stelle stehen und es schiebt wie in iOS. Sonst (direkt
 * aus einer Mitteilung geöffnet) ist er ein gewöhnlicher Verweis.
 *
 * Was im Verlauf davor liegt, verrät der Browser nicht, und nach einem
 * Zurück ist es gerade nicht die Seite, von der man kam. Vink führt deshalb
 * selbst mit, was wo liegt.
 */
export const verlauf = $state<{ davor: string | null }>({ davor: null });

/** Stelle im Verlauf → Adresse, gezählt ab der ersten Seite. Nach einem Neuladen geht es davor ins Minus. */
const liegt = new Map<number, string>();
let stelle = 0;

type Wechsel = { type: string; from: { url: URL } | null; to: { url: URL } | null; delta?: number };

/**
 * Vor jedem Wechsel, aus `onNavigate`: Liegt hier gerade das Einstellungsblatt über einer
 * Liste, führt „‹ Einstellungen“ zu ihm zurück und nicht auf eine neue Seite davor.
 */
export const verlassen = (mit_einstellungen: boolean) => void (mit_einstellungen && liegt.set(stelle, '/einstellungen'));

/** Nach jedem Wechsel der Seite, aus `afterNavigate`. */
export function merken({ type, from, to, delta }: Wechsel) {
	if (!to) return;
	if (type === 'popstate') {
		// Kam die Seite nicht, geht es den Schritt gleich wieder zurück, und von dem ersten hat niemand erzählt (lib/seitenwechsel.ts).
		if (from?.url.href !== to.url.href) stelle += delta ?? 0;
	}
	// Dieselbe Adresse noch einmal legt keinen neuen Eintrag an.
	else if (from && from.url.href !== to.url.href) stelle++;
	liegt.set(stelle, to.url.pathname + to.url.search);
	verlauf.davor = liegt.get(stelle - 1) ?? null;
}
