/**
 * Die angetippte Zeile bleibt grau, bis die neue Seite da ist, und blendet beim Zurückkommen
 * aus, wie in jeder Liste von iOS: So ist zu sehen, dass der Tipp ankam und wo man war.
 *
 * Vorher war das Grau weg, sobald der Finger losließ. Über Funk vergingen dann noch 100 bis
 * 300 ms, in denen sich nichts tat.
 */
import type { AfterNavigate, BeforeNavigate } from '$app/navigation';

/** Liste → die Zeile, aus der es hinausging. */
const hinaus = new Map<string, string>();
const adresse = (u: URL) => u.pathname + u.search;
const flaeche = (a: Element) => a.closest('.zeile, .dok') ?? a;

/** Aus `beforeNavigate`. */
export function zeile_halten(weg: BeforeNavigate) {
	if (weg.type !== 'link' || weg.willUnload || !weg.from) return;
	const a = (weg.event?.target as Element | null)?.closest('main a[href]');
	if (!a || a.closest('.leiste, .segmente')) return;
	hinaus.set(adresse(weg.from.url), a.getAttribute('href')!);
	const f = flaeche(a);
	f.classList.add('angetippt');
	const los = () => f.classList.remove('angetippt');
	// Auch wenn nichts daraus wird, etwa ohne Netz.
	weg.complete.then(los, los);
}

/** Aus `afterNavigate`. */
export function zeile_loslassen({ type, to }: AfterNavigate) {
	const href = to && hinaus.get(adresse(to.url));
	if (!href) return;
	hinaus.delete(adresse(to.url));
	if (type !== 'popstate') return;
	const a = [...document.querySelectorAll('main a[href]')].find((x) => x.getAttribute('href') === href);
	if (a) flaeche(a).classList.add('war-angetippt');
}
