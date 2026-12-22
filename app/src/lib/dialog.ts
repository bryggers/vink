/**
 * Schließen wie bei allen modalen Dialogen, als Svelte-Action auf dem
 * `<dialog>`:
 *
 * - **Escape** fängt die Seite schon beim Drücken der Taste ab. Allein
 *   über `cancel` schloss Chromium den Dialog nach ein paar Escapes ohne
 *   neue Eingabe trotzdem selbst (Schutz gegen Seiten, die sich nicht
 *   schließen lassen). Die Komponente stand dann weiter auf „offen“,
 *   `html.blatt-offen` blieb, und nichts ließ sich mehr öffnen.
 *   `cancel` bleibt als Rückfall (Zurück-Geste unter Android).
 * - **Ein Tipp auf den Grund** schließt nur, wenn er dort auch begann.
 *   Wer im Blatt Text markiert und draußen loslässt, erzeugt einen Klick
 *   auf das `<dialog>` – und verlöre damit die Eingabe. Dasselbe
 *   gilt für das Loslassen nach einem langen Druck, der das Kontextmenü
 *   erst geöffnet hat.
 *
 * Ob beim Schließen nachgefragt wird, entscheidet weiter die Komponente.
 */
import type { Action } from 'svelte/action';

export const schliessbar: Action<HTMLDialogElement, () => void> = (dialog, schliessen) => {
	let tun = schliessen;
	let auf_grund = false;

	const taste = (e: KeyboardEvent) => {
		if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
		e.preventDefault();
		tun();
	};
	const abbrechen = (e: Event) => {
		e.preventDefault();
		tun();
	};
	const runter = (e: PointerEvent) => {
		auf_grund = e.target === dialog;
	};
	const klick = (e: MouseEvent) => {
		const daneben = e.target === dialog && auf_grund;
		auf_grund = false;
		if (daneben) tun();
	};

	dialog.addEventListener('keydown', taste);
	dialog.addEventListener('cancel', abbrechen);
	dialog.addEventListener('pointerdown', runter);
	dialog.addEventListener('click', klick);

	return {
		update(neu: () => void) {
			tun = neu;
		},
		destroy() {
			dialog.removeEventListener('keydown', taste);
			dialog.removeEventListener('cancel', abbrechen);
			dialog.removeEventListener('pointerdown', runter);
			dialog.removeEventListener('click', klick);
		}
	};
};

/**
 * Den Seitenhintergrund erst freigeben, wenn kein Dialog mehr offen ist.
 * Liegt ein Blatt über einem anderen, ließe sich sonst nach dem oberen
 * die Seite hinter dem unteren rollen.
 */
export function sperre_loesen(): void {
	if (!document.querySelector('dialog[open]')) document.documentElement.classList.remove('blatt-offen');
}

/**
 * Öffnen und Schließen mit Bewegung. `dialog.close()` allein schließt
 * sofort, das Blatt verschwände einfach.
 * `hinaus` setzt die Klasse `schliesst`, wartet auf die Animationen, die
 * das CSS der Komponente daran hängt, und schließt dann. Ohne Animation
 * („Bewegung reduzieren“) geht es sofort.
 *
 * Unterwegs ist `flaeche` inert: Ein zweiter Tipp auf „Sichern“ schickte
 * sonst noch einmal ab, und die Tastatur soll gleich mitgehen.
 */
export function hinein(dialog: HTMLDialogElement, flaeche: HTMLElement): void {
	dialog.classList.remove('schliesst');
	flaeche.inert = false;
	if (!dialog.open) dialog.showModal();
}

/** Liefert false, wenn der Dialog unterwegs wieder geöffnet wurde. */
export async function hinaus(dialog: HTMLDialogElement, flaeche: HTMLElement): Promise<boolean> {
	dialog.classList.add('schliesst');
	flaeche.inert = true;
	const laeufe = dialog
		.getAnimations({ subtree: true })
		.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
	// Die Uhr ist nur Rückfall: In einem verdeckten Tab stehen Animationen.
	await Promise.race([
		Promise.allSettled(laeufe.map((a) => a.finished)),
		new Promise((weiter) => setTimeout(weiter, 900))
	]);
	if (!dialog.classList.contains('schliesst')) return false;
	dialog.close();
	dialog.classList.remove('schliesst');
	flaeche.inert = false;
	// Hier und nicht im Blatt: Schließen Blatt und Rückfrage zusammen,
	// gibt der letzte von beiden die Seite frei.
	sperre_loesen();
	return true;
}
