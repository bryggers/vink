/**
 * Damit VoiceOver eine Zeile in einem Zug liest statt in Stücken. Zu sehen ist davon nichts.
 */
import type { Action } from 'svelte/action';

/**
 * Für Zeilen, in denen nichts zu bedienen ist: `<div class="zeile" {...EIN_SATZ}>`. Name, Zusatz
 * und Wert wären sonst je ein eigener Halt. WebKit kennt dafür `role="text"`, in ARIA steht sie
 * nicht, deshalb als Spread: Die Prüfung hielte sie für einen Tippfehler. Wer sie nicht kennt,
 * liest wie bisher.
 */
export const EIN_SATZ: Record<string, string> = { role: 'text' };

/**
 * In `<label><span>Name</span><input></label>` liest VoiceOver erst „Name“ und dann „Name,
 * Textfeld“. Hier bekommt das Feld den Namen selbst, der Text daneben ist nur noch fürs Auge.
 * Ein Tipp darauf führt weiter ins Feld. Gilt für alle Zeilen darin, auch für spätere.
 */
export const feldnamen: Action<HTMLElement> = (bereich) => {
	const vergeben = new WeakMap<Element, string>();
	const setzen = () => {
		for (const zeile of bereich.querySelectorAll('label')) {
			const feld = zeile.querySelector('input:not([type="hidden"]), select, textarea');
			if (!feld) continue;
			const worte = [...zeile.children].filter((k) => !k.contains(feld));
			const name = worte
				.map((k) => k.textContent?.trim())
				.filter(Boolean)
				.join(', ');
			// Ohne Text ist es etwa das leere Label, das den Tipp spüren lässt (lib/haptik.ts).
			if (!name) continue;
			// Ein eigener Feldname nennt etwa auch die Zutat und die Einheit. Nur unsere Namen nachführen.
			const bisher = feld.getAttribute('aria-label');
			if (!feld.hasAttribute('aria-labelledby') && (!bisher || vergeben.get(feld) === bisher) && bisher !== name) {
				feld.setAttribute('aria-label', name);
				vergeben.set(feld, name);
			}
			for (const k of worte) k.setAttribute('aria-hidden', 'true');
		}
	};
	setzen();
	const wache = new MutationObserver(setzen);
	wache.observe(bereich, { childList: true, subtree: true, characterData: true });
	return { destroy: () => wache.disconnect() };
};
