/**
 * Am iPhone und iPad führt die Eingabetaste ins nächste Feld und sichert erst im letzten, und
 * auf ihr steht, was sie tut („Weiter“, „Fertig“). Vorher schickte sie aus jedem Feld das ganze
 * Blatt ab, auch gleich nach dem Namen.
 *
 * Suchfelder schließen nur die Tastatur, mehrzeilige Felder bekommen weiter eine neue Zeile.
 * Was selbst ein `enterkeyhint` trägt, behält es.
 */
import type { Action } from 'svelte/action';

const FELDER = 'input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=date], [type=time], [type=hidden], [hidden]), textarea';

export const eingabe: Action<HTMLElement> = (bereich) => {
	const felder = (form: HTMLFormElement | null) =>
		[...(form ?? bereich).querySelectorAll<HTMLInputElement>(FELDER)].filter((f) => f.getClientRects().length && !f.disabled && !f.readOnly);

	/** Von uns beschriftet: Kommt ein Feld dazu, ist das letzte von eben nicht mehr das letzte. */
	const beschriftet = new WeakSet<Element>();
	/** iOS liest die Beschriftung im Augenblick des Fokus, sie muss also vorher stimmen. */
	const beschriften = () => {
		for (const form of new Set(felder(null).map((f) => f.form))) {
			if (!form) continue;
			felder(form).forEach((f, i, alle) => {
				if (f.tagName !== 'INPUT' || (f.enterKeyHint && !beschriftet.has(f))) return;
				beschriftet.add(f);
				f.enterKeyHint = i < alle.length - 1 ? 'next' : 'done';
			});
		}
	};

	const taste = (e: KeyboardEvent) => {
		const f = e.target as HTMLInputElement;
		if (e.key !== 'Enter' || e.isComposing || e.defaultPrevented || f.tagName !== 'INPUT' || !f.matches(FELDER) || !f.form) return;
		const suche = f.enterKeyHint === 'search';
		// Am Mac sichert die Eingabetaste, wie in jedem Dialog. Weiter geht es dort mit Tab.
		if (!suche && !matchMedia('(pointer: coarse)').matches) return;
		e.preventDefault();
		if (suche) return f.blur();
		const alle = felder(f.form);
		const naechstes = alle[alle.indexOf(f) + 1];
		if (naechstes) {
			beschriften();
			return naechstes.focus();
		}
		const knopf = [...f.form.elements].find((k): k is HTMLButtonElement => k instanceof HTMLButtonElement && k.type === 'submit');
		// Ein grauer Knopf hieße: Es fehlt noch etwas, oder es läuft schon.
		if (knopf?.disabled || knopf?.ariaDisabled === 'true') f.blur();
		else f.form.requestSubmit(knopf);
	};

	bereich.addEventListener('pointerdown', beschriften);
	bereich.addEventListener('focusout', beschriften);
	bereich.addEventListener('keydown', taste);
	return {
		destroy() {
			bereich.removeEventListener('pointerdown', beschriften);
			bereich.removeEventListener('focusout', beschriften);
			bereich.removeEventListener('keydown', taste);
		}
	};
};

/**
 * Suchfeld einer Seite: „Suchen“ auf der Tastatur schließt sie, und wer durch die Treffer
 * rollt, will sie auch nicht mehr sehen. Escape leert.
 */
export const suchfeld: Action<HTMLInputElement, () => void> = (feld, leeren) => {
	let tun = leeren;
	let ab: number | null = null;
	const taste = (e: KeyboardEvent) => {
		if (e.key === 'Enter' && !e.isComposing) feld.blur();
		else if (e.key === 'Escape') tun();
	};
	const runter = (e: TouchEvent) => (ab = e.touches.length === 1 && e.target !== feld ? e.touches[0].clientY : null);
	const weiter = (e: TouchEvent) => {
		if (ab !== null && document.activeElement === feld && Math.abs(e.touches[0].clientY - ab) > 12) feld.blur();
	};
	feld.addEventListener('keydown', taste);
	window.addEventListener('touchstart', runter, { passive: true });
	window.addEventListener('touchmove', weiter, { passive: true });
	return {
		update(neu) {
			tun = neu;
		},
		destroy() {
			feld.removeEventListener('keydown', taste);
			window.removeEventListener('touchstart', runter);
			window.removeEventListener('touchmove', weiter);
		}
	};
};

/** Ein Klick hat das Feld gefüllt oder geleert: Am Mac schreibt man darin weiter oder schickt es mit Enter ab. Am iPhone ginge davon die Tastatur auf. */
export const zurueck_ins_feld = (feld: HTMLElement | null | undefined) => void (matchMedia('(pointer: fine)').matches && feld?.focus());

/**
 * Das Kreuz in einem Feld: Wer darin schrieb, schreibt danach weiter. Sonst nähme ihm der Klick den Fokus, und am
 * Mac wechselte die nächste Ziffer den Bereich. Am iPhone bleibt eine offene Tastatur so auch stehen.
 */
export const kreuz: Action<HTMLButtonElement> = (knopf) => {
	const halten = (e: Event) => e.preventDefault();
	const weiter = () => zurueck_ins_feld(knopf.parentElement?.querySelector('input'));
	knopf.addEventListener('mousedown', halten);
	knopf.addEventListener('click', weiter);
	return {
		destroy() {
			knopf.removeEventListener('mousedown', halten);
			knopf.removeEventListener('click', weiter);
		}
	};
};

/** ⌘F sucht nur im vordersten Blatt oder, wenn keines offen ist, auf der Seite. */
export function suchziel(auch_seite = true) {
	const blatt = document.activeElement?.closest('dialog[open]') ?? document.querySelector('dialog[open]');
	const bereich = blatt ?? (auch_seite ? document.querySelector('main') : null);
	if (!bereich) return;
	const felder = bereich.querySelectorAll<HTMLInputElement>('input[type="search"], input[enterkeyhint="search"]');
	return [...felder].find((feld) => feld.getClientRects().length && !feld.disabled && !feld.closest('[inert]'));
}
