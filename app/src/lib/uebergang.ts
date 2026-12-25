/**
 * Schieben wie in einer iOS-Navigation. Die Datei ist in allen Apps dieselbe, wie tief eine
 * Seite liegt, steht in ebenen.ts.
 *
 * Geht es eine Ebene tiefer, schiebt sich die neue Seite von rechts herein, die alte rückt
 * ein Stück nach links und dunkelt ab. Zurück läuft es umgekehrt. Ein anderer Bereich
 * wechselt ohne Bewegung, wie im System, und bei „Bewegung reduzieren“ bewegt sich nichts.
 *
 * Die Zurück-Wischgeste vom Rand animiert Safari selbst. Damit es nicht doppelt schiebt,
 * bewegt sich ein Schritt im Verlauf nur, wenn er vom Knopf „‹ …“ kam oder der Browser
 * sagt, dass er selbst nichts gezeigt hat (`hasUAVisualTransition === false`).
 */
import type { OnNavigate } from '$app/navigation';
import { navigating } from '$app/state';
import { ebene, ohne_bewegung, ort } from './ebenen';

type Griff = { art: 'zurueck' | 'oben' | 'bereich'; ziel?: string };
/** Worauf zuletzt getippt wurde und wohin es führen soll. Kommt es anders, gilt es nicht mehr. */
let griff: Griff | null = null;
let ua_zeigt: boolean | undefined;

/** Aus dem Knopf „‹ …“, bevor es losgeht. Auch wenn er ein gewöhnlicher Verweis ist, schiebt es zurück. */
export const zurueck_per_knopf = (ziel?: string) => void (griff = { art: 'zurueck', ziel });
/** Aus der Leiste unten: noch einmal der eigene Bereich, dann an seinen Anfang, oder ein anderer. */
export const bereich_getippt = (ziel: string, eigener: boolean) => void (griff = { art: eigener ? 'oben' : 'bereich', ziel });

if (typeof window !== 'undefined') {
	window.addEventListener('popstate', (e) => (ua_zeigt = e.hasUAVisualTransition), { capture: true });
}

/** Wohin es schiebt. `schritt`: so weit ging es im Verlauf, bei Zurück negativ. */
export function richtung(von: string, nach: string, schritt = 0, art?: Griff['art']): 'vor' | 'zurueck' | null {
	const [a, b] = [ebene(von), ebene(nach)];
	if (von === nach || (a === 1 && b === 1) || ohne_bewegung(von, nach)) return null;
	if (art === 'bereich') return null;
	if (art || schritt < 0) return 'zurueck';
	return schritt > 0 || b > 1 ? 'vor' : 'zurueck';
}

let laufend: ViewTransition | null = null;
export const laeuft = () => laufend !== null;
/** Für alles, was bis nach der Bewegung warten soll. */
export const bewegung_zu_ende = () => laufend?.finished.catch(() => undefined) ?? Promise.resolve();

/** Was statt des Schiebens fährt (lib/fahrt.ts): Es sieht sich die neue Seite an, sobald sie steht, und räumt am Ende auf. */
export type Fahrt = { ankommen: () => Promise<void>; ende: () => void };
let aufraeumen: Fahrt['ende'] | undefined;

/** Für `onNavigate` im Layout. `fahrt` wird vor dem ersten Bild gefragt, mit `null` schiebt es wie immer. */
export function uebergang(nav: OnNavigate, fahrt?: (nav: OnNavigate, wohin: 'vor' | 'zurueck') => Fahrt | null) {
	const ua = ua_zeigt;
	ua_zeigt = undefined;
	const g = griff;
	griff = null;
	if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	if (!nav.from || !nav.to || nav.from.url.origin !== nav.to.url.origin) return;

	const [von, nach] = [ort(nav.from.url), ort(nav.to.url)];
	const art = g && (!g.ziel || g.ziel.split('?')[0] === nach) ? g.art : undefined;
	if (nav.type === 'popstate' && art !== 'zurueck' && ua !== false) return;
	const wohin = richtung(von, nach, nav.type === 'popstate' ? nav.delta : 0, art);
	if (!wohin) return;

	return new Promise<void>((bereit) => {
		// Die vorige ist damit vorbei. Was sie benannt hat, soll diese nicht mit aufnehmen.
		aufraeumen?.();
		let f: Fahrt | null | undefined;
		try {
			f = fahrt?.(nav, wohin);
		} catch (x) {
			// Sie schmückt nur. Der Wechsel selbst darf daran nicht scheitern.
			console.error(x);
		}
		aufraeumen = f?.ende;
		// Für app.css: `richtung` von Anfang an, `steht`, sobald die neue Seite dasteht, `rahmenNeu`, wenn die alte keine Leiste zeigte.
		delete document.documentElement.dataset.steht;
		delete document.documentElement.dataset.rahmenNeu;
		document.documentElement.dataset.richtung = wohin;
		if (document.documentElement.classList.contains('einstellungen-offen') || !document.querySelector('.navigation')) document.documentElement.dataset.rahmenNeu = '';
		const t = document.startViewTransition(async () => {
			// Ein paar Millisekunden liegen zwischen Adresse und Bild. Ging es in der Zeit schon
			// wieder zurück, setzte SvelteKit (3.5) die alte Seite trotzdem noch ein, unter der
			// neuen Adresse. Ohne `bereit()` kommt es nicht mehr dazu, der nächste Wechsel gilt.
			if (navigating.complete !== nav.complete) return t.skipTransition();
			bereit();
			// Bricht SvelteKit diesen Wechsel später ab, ist das kein Fehler.
			await nav.complete.catch(() => undefined);
			await f?.ankommen().catch(() => undefined);
			document.documentElement.dataset.steht = '';
		});
		laufend = t;
		// Beginnt schon die nächste Bewegung, überspringt der Browser diese und meldet auch das als Fehler.
		t.ready.catch(() => undefined);
		void t.finished
			.catch(() => undefined)
			.then(() => {
				// Die nächste hat ihre Richtung dann schon gesetzt.
				if (laufend !== t) return;
				laufend = null;
				for (const marke of ['richtung', 'steht', 'rahmenNeu']) delete document.documentElement.dataset[marke];
				aufraeumen?.();
				aufraeumen = undefined;
			});
	});
}

let letzter = { x: 0, y: 0, wann: -Infinity };
const FUEHRT_WEITER = '.zurueck, .navigation a, [data-avatar]';

/**
 * Solange es schiebt, liegt das Bild der Bewegung über der Seite, und ein Tipp ginge ins
 * Leere: Rund 0,4 s nach jedem Wechsel war „‹ …“ taub. Jetzt springt die Bewegung ans Ende,
 * und der Tipp gilt. Aber nur für das, was irgendwohin führt und auf jeder Seite dasselbe ist:
 * „‹ …“, die Leiste unten und das Profilbild. Alles andere tut etwas, und auf der neuen Seite
 * liegt dort etwas anderes: Wo eben noch „Bearbeiten“ stand, ist es vielleicht ein Schalter.
 * Auch der zweite von zwei schnellen Tipps auf „‹ …“ ist keiner.
 */
export function tipp_weiterreichen(e: MouseEvent) {
	const { clientX: x, clientY: y, timeStamp: wann } = e;
	const doppelt = wann - letzter.wann < 400 && Math.hypot(x - letzter.x, y - letzter.y) < 30;
	letzter = { x, y, wann };
	if (!laufend || e.target !== document.documentElement) return;
	e.preventDefault();
	if (doppelt) return;
	void bewegung_zu_ende().then(() => document.elementFromPoint(x, y)?.closest<HTMLElement>(FUEHRT_WEITER)?.click());
	laufend.skipTransition();
}
