/**
 * Kurzer Hinweis unten, auf Wunsch mit "Rückgängig". Etwa
 * nach dem Stummschalten per Wischen. Einer auf einmal; ein
 * neuer ersetzt den alten.
 */
export type Hinweis = { text: string; rueckgaengig?: () => void | Promise<void> };

export const hinweis = $state<{ aktuell: Hinweis | null }>({ aktuell: null });

let timer: ReturnType<typeof setTimeout> | undefined;

/** Zeigt den Hinweis; mit Rückgängig länger, damit man ihn erwischt. */
export function hinweis_zeigen(h: Hinweis, ms = h.rueckgaengig ? 6000 : 3000) {
	clearTimeout(timer);
	hinweis.aktuell = h;
	timer = setTimeout(() => (hinweis.aktuell = null), ms);
}

export function hinweis_weg() {
	clearTimeout(timer);
	hinweis.aktuell = null;
}
