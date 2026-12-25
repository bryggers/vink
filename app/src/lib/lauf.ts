/**
 * Eine Lage in px, an der Elemente hängen: unter dem Finger sofort gesetzt, danach von einer Feder
 * weitergetragen (lib/feder.ts), und jederzeit wieder zu greifen.
 *
 * Die Feder läuft als Animation mit Stützstellen auf dem Compositor. JavaScript rechnet am iPhone mit
 * 60 Bildern, beschleunigte Animationen dürfen 120, und ein beschäftigter Hauptfaden hält sie nicht auf.
 * `linear(…)` wäre kürzer, wird dort aber nicht beschleunigt. Svelte bekommt von alldem nichts mit.
 */
import { auf_bahn, bahn, TAKT, type Feder, type Stand } from './feder';

/** Ein Element und wie es bei einer Lage aussieht. Bei 0 gilt, was im CSS steht. */
export type Teil = { knoten: HTMLElement | null | undefined; bild: (lage: number) => Record<string, string> };

/** „Bewegung reduzieren“. Bei jeder Bewegung neu gefragt, die App läuft tagelang. */
export const ruhig = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** So viele Bilder steht etwas Neues noch, bis die Feder anzieht. */
const VORLAUF = 2;

export class Lauf {
	/** Wo es steht. Fährt es gerade, erst nach `halt()` richtig. */
	lage: number;
	#teile: () => Teil[];
	#bahn: number[] | null = null;
	#laeufe: Animation[] = [];
	#uhr: ReturnType<typeof setTimeout> | undefined;
	#melden: ((angekommen: boolean) => void) | null = null;

	constructor(teile: () => Teil[], lage = 0) {
		this.#teile = teile;
		this.lage = lage;
	}

	get faehrt() {
		return this.#bahn !== null;
	}

	/** Unter dem Finger. */
	setzen(lage: number) {
		this.#malen(lage);
		this.#ab(false);
	}

	/** Hält an, wo es gerade ist, und sagt, wie schnell es war. */
	halt(): Stand {
		if (!this.#bahn) return { lage: this.lage, tempo: 0 };
		const s = auf_bahn(this.#bahn, Number(this.#laeufe[0]?.currentTime ?? 0));
		this.setzen(s.lage);
		return s;
	}

	/**
	 * Fährt zu `ziel`, von da, wo es gerade ist, und mit dem Tempo, das es gerade hat (oder `tempo`, das des Fingers).
	 * Wahr, wenn es ankam. Falsch, wenn jemand hineingriff oder es woanders hinschickte.
	 *
	 * `neu`: Es kommt eben erst auf die Seite. Bis es zum ersten Mal gezeichnet ist, vergehen zwei Bilder. Liefe die
	 * Feder schon, wäre es im ersten, das man sieht, über hundert Pixel weit.
	 *
	 * Bis es steht, trägt es `kommt`, und darin rollt nichts: Was rollt, hat in WebKit eine eigene Ebene, und die malt
	 * es nicht, solange sie neben dem Schirm liegt. Ein Blatt, dessen Inhalt nicht ganz hineinpasst, kam nach dem Start
	 * der App manchmal leer herein und füllte sich erst, als es stand.
	 */
	fahren(ziel: number, { feder, tempo, ende, neu }: { feder: Feder; tempo?: number; ende?: number; neu?: boolean }): Promise<boolean> {
		const jetzt = this.halt();
		const werte = bahn(feder, jetzt.lage, ziel, tempo ?? jetzt.tempo, ende);
		if (neu) werte.unshift(...Array<number>(VORLAUF).fill(jetzt.lage));
		const dauer = (werte.length - 1) * TAKT;
		const letzte = werte[werte.length - 1];
		const laeufe: Animation[] = [];
		if (!ruhig() && document.visibilityState === 'visible' && Math.abs(jetzt.lage - letzte) > 0.2) {
			for (const t of this.#teile()) {
				const bilder = werte.map(t.bild);
				if (!t.knoten?.animate || bilder.every((b) => JSON.stringify(b) === JSON.stringify(bilder[0]))) continue;
				const a = t.knoten.animate(bilder, { duration: dauer, easing: 'linear', fill: 'both' });
				// Das erste Bild ist schon das nächste: Sonst stünde es nach dem Loslassen eines lang still.
				if (!neu) a.currentTime = Math.min(TAKT, dauer);
				laeufe.push(a);
			}
		}
		if (!laeufe.length) {
			this.setzen(letzte);
			return Promise.resolve(true);
		}
		this.#bahn = werte;
		this.#laeufe = laeufe;
		if (neu) this.#kommt(true);
		return new Promise((melden) => {
			this.#melden = melden;
			const da = () => {
				if (this.#laeufe !== laeufe) return;
				this.#malen(letzte);
				this.#ab(true);
			};
			laeufe[0].onfinish = da;
			// In einem verdeckten Tab stehen Animationen.
			this.#uhr = setTimeout(da, dauer + 300);
		});
	}

	#kommt(ja: boolean) {
		for (const t of this.#teile()) t.knoten?.classList.toggle('kommt', ja);
	}

	#malen(lage: number) {
		this.lage = lage;
		for (const t of this.#teile()) {
			if (!t.knoten) continue;
			for (const [was, wert] of Object.entries(t.bild(lage))) t.knoten.style.setProperty(was, lage === 0 ? '' : wert);
		}
	}

	/** Erst nach dem Malen, sonst blitzte dazwischen das CSS auf. */
	#ab(angekommen: boolean) {
		clearTimeout(this.#uhr);
		const melden = this.#melden;
		for (const a of this.#laeufe) {
			a.onfinish = null;
			a.cancel();
		}
		if (this.#bahn) this.#kommt(false);
		this.#laeufe = [];
		this.#bahn = null;
		this.#melden = null;
		melden?.(angekommen);
	}
}

/** Überblenden statt fahren: für „Bewegung reduzieren“ und für Blätter in der Mitte. Dreht um, wo es gerade steht. */
export function blenden(knoten: (HTMLElement | null | undefined)[], ein: boolean, dauer: number): Promise<unknown> {
	const laeufe = knoten.flatMap((k) => {
		if (!k?.animate) return [];
		const alt = k.getAnimations().filter((a) => a.id === 'blende');
		const von = alt.length ? getComputedStyle(k).opacity : ein ? '0' : getComputedStyle(k).opacity;
		const a = k.animate([{ opacity: von }, ein ? {} : { opacity: '0' }], { duration: dauer, easing: 'ease-out', fill: 'both', id: 'blende' });
		for (const x of alt) x.cancel();
		// Ist es da, gilt wieder das CSS. Ist es weg, bleibt es weg, bis `klar()` aufräumt.
		if (ein) a.onfinish = () => a.cancel();
		return [a];
	});
	return Promise.race([Promise.allSettled(laeufe.map((a) => a.finished)), new Promise((r) => setTimeout(r, dauer + 300))]);
}

/** Nimmt die Blende wieder weg, etwa wenn der Dialog zu ist. */
export function klar(knoten: (HTMLElement | null | undefined)[]) {
	for (const k of knoten) for (const a of k?.getAnimations?.() ?? []) if (a.id === 'blende') a.cancel();
}
