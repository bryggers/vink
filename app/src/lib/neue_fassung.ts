/**
 * Nach einem Update versteht die offene Seite womöglich die neuen Daten nicht. Und iOS hält eine
 * App vom Home-Bildschirm tagelang im Hintergrund, die alte Fassung liefe weiter, bis jemand sie
 * wegwischt. Deshalb lädt der nächste Wechsel die Seite ganz neu.
 *
 * Dass es eine neue gibt, merkt SvelteKit an jeder Antwort des Servers und beim Aufwachen. Ist er
 * inzwischen weg, käme auch die ganze Seite nicht. Dann bleibt es noch einmal bei der alten.
 */
import { goto, type BeforeNavigate } from '$app/navigation';
import { page, updated } from '$app/state';

/** Diesen Wechsel macht noch die alte Fassung. */
let noch_alt = false;

/** Aus `beforeNavigate` im Layout. */
export function neue_fassung(weg: BeforeNavigate, erreichbar: () => Promise<boolean>) {
	// Ein Blatt über der Seite (`shallow`) ist kein Wechsel: Neu geladen fehlte es, und der Tipp darauf täte nichts.
	if (!updated.current || noch_alt || weg.willUnload || !weg.to || weg.shallow) return;
	const ziel = weg.to.url.href;
	// Bei einem Schritt im Verlauf ist die Adresse schon die neue, da nähme `cancel` ihn zurück. Die alte Seite wechselt dann erst noch mit.
	const schritt = weg.type === 'popstate';
	if (!schritt) weg.cancel();
	void erreichbar().then(async (da) => {
		// Ist das offene Formular selbst ein Schritt im Verlauf (`blatt`), tritt die neue Seite an seine Stelle. Zurück führte sonst in ein leeres.
		if (da) (page.state as { blatt?: unknown }).blatt && !schritt ? location.replace(ziel) : (location.href = ziel);
		else if (!schritt) {
			noch_alt = true;
			await goto(ziel).catch(() => undefined);
			noch_alt = false;
		}
	});
}
