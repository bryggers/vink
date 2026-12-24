/**
 * Schieben wie in einer iOS-Navigation.
 *
 * Geht es eine Ebene tiefer (Aktiv → Alarm), schiebt sich die neue Seite
 * von rechts herein, die alte rückt ein Stück nach links und dunkelt ab.
 * Zurück läuft es umgekehrt. Tabs wechseln ohne Bewegung, wie im System.
 * Bei „Bewegung reduzieren“ gar nicht.
 *
 * Die Zurück-Wischgeste vom Rand animiert Safari selbst. Damit es nicht
 * doppelt schiebt, bewegt sich ein Zurück aus der Geschichte nur, wenn es
 * vom Knopf „‹ …“ kam (`zurueck_per_knopf()`) oder der Browser sagt, dass
 * er selbst nichts gezeigt hat (`hasUAVisualTransition === false`).
 */
import type { onNavigate } from '$app/navigation';

type OnNavigate = Parameters<Parameters<typeof onNavigate>[0]>[0];

let per_knopf = false;
let ua_zeigt: boolean | undefined;

/** Vor `history.back()` aus einem Zurück-Knopf aufrufen. */
export function zurueck_per_knopf() {
	per_knopf = true;
}

if (typeof window !== 'undefined') {
	window.addEventListener(
		'popstate',
		(e) => {
			ua_zeigt = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
		},
		{ capture: true }
	);
}

/** Ebene einer Seite: die vier Bereiche oben, Alarm, Einstellungen und ein Regel-Bereich darunter, eine Regel noch tiefer. */
export function ebene(pfad: string): number {
	if (pfad.startsWith('/regeln/regel/')) return 3;
	if (pfad.startsWith('/regeln/bereich/')) return 2;
	if (pfad.startsWith('/alarm/')) return 2;
	if (pfad.startsWith('/einstellungen')) return 2;
	return 1;
}

/** Für `onNavigate` im Layout. */
export function uebergang(nav: OnNavigate) {
	const knopf = per_knopf;
	per_knopf = false;
	const ua = ua_zeigt;
	ua_zeigt = undefined;

	const doc = document as Document & {
		startViewTransition?: (f: () => Promise<void>) => { ready: Promise<void>; finished: Promise<void> };
	};
	if (!doc.startViewTransition) return;
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	if (!nav.from || !nav.to || nav.from.url.origin !== nav.to.url.origin) return;

	const von = ebene(nav.from.url.pathname);
	const nach = ebene(nav.to.url.pathname);
	// Von einem Alarm zu einem früheren desselben: auch das ist „tiefer“.
	// Ebenso von einer Regel zu einem ihrer Alarme.
	const tiefer_gleich =
		nav.type !== 'popstate' &&
		nav.from.url.pathname !== nav.to.url.pathname &&
		((von === 2 && nach === 2) || (von === 3 && nav.to.url.pathname.startsWith('/alarm/')));
	if (von === nach && !tiefer_gleich) return;
	if (nav.type === 'popstate' && !knopf && ua !== false) return;

	const richtung = nach > von || tiefer_gleich ? 'vor' : 'zurueck';
	return new Promise<void>((bereit) => {
		document.documentElement.dataset.richtung = richtung;
		const t = doc.startViewTransition!(async () => {
			bereit();
			await nav.complete;
		});
		// Schnell weitergetippt oder der Server antwortet nicht: Dann bricht der Übergang ab. Das ist kein Fehler.
		t.ready.catch(() => undefined);
		void t.finished.catch(() => undefined).then(() => delete document.documentElement.dataset.richtung);
	});
}
