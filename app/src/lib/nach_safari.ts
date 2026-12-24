/**
 * Links in eine andere App, etwa von Pleje nach Vink: `onclick={nach_safari}`.
 *
 * Vom Home-Bildschirm gestartet, öffnet iOS jede fremde Adresse in einem
 * Fenster innerhalb der App, auch mit `target="_blank"`. Dort fehlt die
 * Anmeldung aus Safari, und man steckt weiter in der falschen App.
 * `x-safari-https:` gibt die Adresse stattdessen an Safari ab. Apple
 * beschreibt das nirgends. Es geht ab iOS 17 und nur mit `https`.
 * Geradewegs in eine andere App vom Home-Bildschirm führt in iOS kein Link.
 *
 * Läden und andere fremde Seiten bleiben gewöhnliche Links: Hat der Laden
 * eine eigene App, kann iOS sie öffnen, über Safari ginge das verloren.
 */
export function nach_safari(e: MouseEvent): void {
	const { href } = e.currentTarget as HTMLAnchorElement;
	// Am Mac meldet sich auch die App aus dem Dock als `standalone`, aber ohne Finger. `canParse` kam mit iOS 17.
	const vom_home_bildschirm = (navigator as { standalone?: boolean }).standalone === true && navigator.maxTouchPoints > 1;
	if (!vom_home_bildschirm || !('canParse' in URL) || !href.startsWith('https:')) return;
	e.preventDefault();
	location.href = `x-safari-${href}`;
}
