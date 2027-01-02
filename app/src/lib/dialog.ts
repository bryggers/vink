/**
 * Was alle modalen Blätter gemeinsam haben: wie sie schließen, und wie sie kommen und gehen.
 */
import type { Action } from 'svelte/action';
import type { Feder } from './feder';
import { blenden, klar, Lauf, ruhig } from './lauf';

/**
 * Schließen, als Svelte-Action auf dem `<dialog>`:
 *
 * - **Escape** fängt die Seite schon beim Drücken der Taste ab. Allein
 *   über `cancel` schloss Chromium den Dialog nach ein paar Escapes ohne
 *   neue Eingabe trotzdem selbst (Schutz gegen Seiten, die sich nicht
 *   schließen lassen). Die Komponente stand dann weiter auf „offen“,
 *   `html.blatt-offen` blieb, und nichts ließ sich mehr öffnen.
 *   `cancel` bleibt als Rückfall (Zurück-Geste unter Android).
 * - **Zurückwischen** kommt ebenfalls als `cancel` an (lib/zurueck.ts).
 * - **Ein Tipp auf den Grund** schließt nur, wenn er dort auch begann.
 *   Wer im Blatt Text markiert und draußen loslässt, erzeugt einen Klick
 *   auf das `<dialog>` – und verlöre damit die Eingabe. Dasselbe
 *   gilt für das Loslassen nach einem langen Druck, der das Kontextmenü
 *   erst geöffnet hat.
 *
 * Ob beim Schließen nachgefragt wird, entscheidet weiter die Komponente.
 *
 * Solange der Dialog offen ist, steht die Seite dahinter still (`html.blatt-offen`), egal wer ihn auf- und zumacht.
 */
export const schliessbar: Action<HTMLDialogElement, () => void> = (dialog, schliessen) => {
	let tun = schliessen;
	let auf_grund = false;

	const taste = (e: KeyboardEvent) => {
		if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
		e.preventDefault();
		tun();
	};
	const abbrechen = (e: Event) => {
		// Wer die Fotoauswahl abbricht, meint nicht das Blatt: Auch ihr `cancel` steigt bis hierher auf.
		if (e.target !== dialog) return;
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

	const sperre = () => (dialog.open ? document.documentElement.classList.add('blatt-offen') : sperre_loesen());
	const wache = new MutationObserver(sperre);
	wache.observe(dialog, { attributeFilter: ['open'] });
	if (dialog.open) sperre();

	return {
		update(neu: () => void) {
			tun = neu;
		},
		destroy() {
			dialog.removeEventListener('keydown', taste);
			dialog.removeEventListener('cancel', abbrechen);
			dialog.removeEventListener('pointerdown', runter);
			dialog.removeEventListener('click', klick);
			wache.disconnect();
			// Verschwindet er mit der Seite, während er offen ist, bliebe die nächste sonst gesperrt.
			sperre_loesen(dialog);
		}
	};
};

/**
 * Den Seitenhintergrund erst freigeben, wenn kein Dialog mehr offen ist.
 * Liegt ein Blatt über einem anderen, ließe sich sonst nach dem oberen
 * die Seite hinter dem unteren rollen. `ohne`: Der hier verschwindet gerade.
 */
function sperre_loesen(ohne?: HTMLDialogElement): void {
	if (![...document.querySelectorAll('dialog[open]')].some((d) => d !== ohne)) document.documentElement.classList.remove('blatt-offen');
}

/** Herein und zurück an den Platz. Zwischen den 300 und 400 ms, die Apple dafür nennt (WWDC 2018, „Designing Fluid Interfaces“), ohne Überschwingen. */
export const BLATT: Feder = { antwort: 350, daempfung: 1 };
/** Hinaus, so weich wie `.smooth` in SwiftUI: Der Weg ist lang, mit der flinken Feder schösse es nach einem kleinen Schnipp davon. */
export const HINAUS: Feder = { antwort: 500, daempfung: 1 };

/** Wo der letzte Finger aufsetzte, also auch der, der das Blatt geöffnet hat. */
const NIRGENDS = { x: -Infinity, y: -Infinity };
let letzter = NIRGENDS;
let hoert_zu = false;
/** So lange nach dem Aufgehen gilt ein Tipp an derselben Stelle als zweite Hälfte eines Doppeltipps. */
const DOPPELT_MS = 350;

/**
 * Kommen und Gehen eines Blatts. Es fährt von unten herein, und ruft es jemand unterwegs zurück, kehrt es
 * dort um, wo es gerade ist, mit dem Tempo, das es gerade hat. Der Grund dahinter hängt an der Lage und hellt
 * mit auf. Ab 768 px steht es in der Mitte und blendet, ebenso bei „Bewegung reduzieren“.
 *
 * Unterwegs hinaus ist `blatt` inert: Ein zweiter Tipp auf „Sichern“ schickte sonst noch einmal ab, und die
 * Tastatur soll gleich mitgehen.
 */
export class Auftritt {
	readonly lauf: Lauf;
	/** Auf dem Weg hinaus, oder schon draußen und noch nicht zu. */
	geht = false;
	draussen = false;
	#weit = 1;
	#oeffner = letzter;
	#auf = -Infinity;

	constructor(
		readonly dialog: HTMLDialogElement,
		readonly blatt: HTMLElement,
		readonly grund: HTMLElement
	) {
		this.lauf = new Lauf(() => [
			{ knoten: blatt, bild: (l) => ({ translate: `0 ${l}px` }) },
			{ knoten: grund, bild: (l) => ({ opacity: String(Math.min(1, Math.max(0, 1 - l / this.#weit))) }) }
		]);
		if (!hoert_zu) {
			window.addEventListener('pointerdown', (e) => (letzter = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
			// Öffnet Escape eine Rückfrage, gehört der letzte Tipp zum Blatt darunter.
			window.addEventListener('keydown', () => (letzter = NIRGENDS), true);
			hoert_zu = true;
		}
		dialog.addEventListener('click', this.#doppelt, true);
	}

	/** Wer doppelt tippt, trifft sonst schon etwas im Blatt, oder daneben, und es ist gleich wieder zu. Woanders gilt jeder Tipp sofort. */
	#doppelt = (e: MouseEvent) => {
		// Tastatur und Vorlesestimme tippen nicht doppelt.
		if (e.detail === 0 || performance.now() - this.#auf > DOPPELT_MS) return;
		if (Math.hypot(e.clientX - this.#oeffner.x, e.clientY - this.#oeffner.y) > 24) return;
		e.preventDefault();
		e.stopImmediatePropagation();
	};

	/** So weit muss es hinunter, bis es samt Schatten draußen ist. Nur fragen, wenn es steht. */
	aus(): number {
		this.#weit = Math.max(1, window.innerHeight - this.blatt.getBoundingClientRect().top + this.lauf.lage + 24);
		return this.#weit;
	}

	#art(): 'unten' | 'mitte' | 'blende' {
		if (ruhig()) return 'blende';
		return matchMedia('(min-width: 768px)').matches ? 'mitte' : 'unten';
	}

	/** `steht`: gleich nach dem Öffnen, ehe es sich bewegt. Wer hier den Fokus setzt, bekommt am iPhone die Tastatur, und Safari richtet sich danach, wo das Feld am Ende steht. */
	herein(steht?: () => void): void {
		const zu = !this.dialog.open;
		this.geht = this.draussen = false;
		this.blatt.inert = false;
		if (zu) {
			this.#oeffner = letzter;
			this.dialog.showModal();
			steht?.();
			this.#auf = performance.now();
		}
		const { tempo } = this.lauf.halt();
		const art = this.#art();
		const weit = this.aus();
		if (zu && art !== 'blende') this.lauf.setzen(art === 'unten' ? weit : 34);
		void this.lauf.fahren(0, { feder: BLATT, tempo: zu ? 0 : tempo, neu: zu });
		if (art !== 'unten') void blenden([this.blatt, this.grund], true, 220);
	}

	/** Hinaus, aber noch nicht zu. Falsch, wenn es unterwegs gegriffen oder wieder geöffnet wurde. */
	async raus(tempo?: number): Promise<boolean> {
		if (this.draussen) return true;
		if (!this.dialog.open) return false;
		this.geht = true;
		this.blatt.inert = true;
		const jetzt = this.lauf.halt();
		const weit = this.aus();
		const art = this.#art();
		if (art === 'unten' || (art === 'mitte' && jetzt.lage > 40)) {
			// Etwas weiter gezielt, als man es sieht: So ist es mit Schwung weg und schleicht nicht über den Rand.
			if (!(await this.lauf.fahren(weit * 1.15, { feder: HINAUS, tempo: tempo ?? jetzt.tempo, ende: weit }))) return false;
		} else {
			if (art === 'mitte') void this.lauf.fahren(26, { feder: BLATT });
			await blenden([this.blatt, this.grund], false, 180);
			if (!this.geht) return false;
		}
		this.draussen = true;
		return true;
	}

	/** Hinaus und zu. Falsch, wenn es unterwegs gegriffen oder wieder geöffnet wurde. */
	async hinaus(tempo?: number): Promise<boolean> {
		if (!(await this.raus(tempo)) || !this.geht) return false;
		if (this.dialog.open) this.dialog.close();
		this.aufraeumen();
		return true;
	}

	/** Alles wie im CSS. Auch, wenn der Browser den Dialog selbst geschlossen hat. */
	aufraeumen(): void {
		this.geht = this.draussen = false;
		this.lauf.setzen(0);
		klar([this.blatt, this.grund]);
		this.blatt.inert = false;
	}
}
