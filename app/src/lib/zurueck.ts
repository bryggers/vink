/**
 * Zurückwischen bei offenem Blatt schließt nur das Blatt.
 *
 * iOS geht beim Wischen vom Rand einen Schritt im Verlauf zurück, und ein Blatt ist dort kein
 * eigener Eintrag: Die Seite darunter verschwand mit, samt allem, was im Blatt schon getippt
 * war. Jetzt bleibt sie stehen, und das oberste Blatt schließt wie mit Escape. Ob es vorher
 * nachfragt, entscheidet es selbst (`schliessbar` in lib/dialog.ts). Unter Android kommt die
 * Geste ohnehin zuerst beim Blatt an.
 */
import type { BeforeNavigate } from '$app/navigation';
import { page } from '$app/state';

/** Alles unter dem obersten Blatt ist `inert`: Am Rand trifft man deshalb immer nur seinen Grund. */
const oberstes = () => document.elementFromPoint(1, 1)?.closest('dialog');

function schliessen(blatt: HTMLDialogElement) {
	// Vor iOS 18.4 gibt es `requestClose` nicht.
	if (blatt.requestClose) blatt.requestClose();
	else if (blatt.dispatchEvent(new Event('cancel', { cancelable: true }))) blatt.close();
}

/** Aus `beforeNavigate` im Layout. `true`: Der Schritt schließt nur ein Blatt, die Seite bleibt. */
export function blatt_zuerst(weg: BeforeNavigate): boolean {
	const blatt = weg.type === 'popstate' && oberstes();
	// Der Kochmodus in Styr ist eine ganze Seite. Zurück verlässt sie samt Wachhaltesperre.
	if (!blatt || blatt.hasAttribute('data-seite')) return false;
	weg.cancel();
	schliessen(blatt);
	return true;
}

let geht_wieder_vor = false;

/**
 * Dasselbe für ein Blatt über den Einstellungen. Die sind im Verlauf nur ein flacher Eintrag,
 * dafür gibt es kein `beforeNavigate`: Das `popstate` hier abfangen, bevor SvelteKit es sieht
 * (`capture`), und wieder vorgehen.
 */
export function ueber_den_einstellungen(e: PopStateEvent) {
	if (geht_wieder_vor) return void (geht_wieder_vor = false);
	// Nur der Schritt auf die Seite darunter. Führt er woandershin, etwa vorwärts, regelt es `blatt_zuerst`.
	const blatt = page.state.einstellungen && location.href === page.url.href && oberstes();
	if (!blatt) return;
	e.stopImmediatePropagation();
	geht_wieder_vor = true;
	history.forward();
	schliessen(blatt);
}

/** Die Frage beim Anklopfen (components/Klopft.svelte) gehört zu keiner Seite, und vielleicht handelt die Mitteilung gerade von ihr. */
const bleibt = (blatt: HTMLDialogElement) => blatt.matches('[data-bleibt]');
/** Das oberste, das zugehen soll, auch wenn die Frage darüber liegt. */
function zuoberst() {
	const blatt = oberstes();
	return blatt && bleibt(blatt) ? [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].filter((b) => !bleibt(b)).at(-1) : blatt;
}

/** So lange darf ein Blatt hinausfahren. */
const GEHT_MS = 1200;
/** Und so lange wartet es auf die Antwort, ob Getipptes weg kann. */
const ANTWORT_MS = 30_000;

async function ist_zu(blatt: HTMLDialogElement): Promise<boolean> {
	const ende = Date.now() + ANTWORT_MS;
	let bis = Date.now() + GEHT_MS;
	while (blatt.open) {
		// Liegt etwas darüber, fragt es gerade nach.
		if (zuoberst() !== blatt) bis = Date.now() + GEHT_MS;
		if (Date.now() > Math.min(bis, ende)) return false;
		await new Promise((weiter) => setTimeout(weiter, 50));
	}
	return true;
}

/**
 * Ein Tipp auf eine Mitteilung führt weg von hier, auch wenn gerade ein Blatt offen ist. Führt er auf
 * dieselbe Art Seite, etwa von einem Gerät zum anderen, baut SvelteKit sie nicht neu: Das Blatt des
 * einen bliebe offen und gehörte danach zum anderen, und „Sichern“ schriebe dorthin. Deshalb gehen
 * zuerst alle Blätter zu, wie mit Escape, nur die Frage beim Anklopfen nicht. Fragt eins, ob Getipptes weg kann, entscheidet die Antwort.
 * `false`: Man bleibt, wo man ist.
 */
export async function blaetter_zu(): Promise<boolean> {
	for (let mal = 0; mal < 6; mal++) {
		const blatt = zuoberst();
		if (!blatt) return true;
		schliessen(blatt);
		if (!(await ist_zu(blatt))) return false;
	}
	return false;
}
