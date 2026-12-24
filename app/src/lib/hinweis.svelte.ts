/**
 * Kurzer Hinweis unten, auf Wunsch mit „Rückgängig“, etwa nach dem
 * Stummschalten per Wischen, oder mit „Ansehen“, das irgendwohin führt.
 * Einer auf einmal; ein neuer ersetzt den alten.
 */
type Tun = () => void | Promise<void>;
export type Hinweis = { text: string; rueckgaengig?: Tun; ansehen?: Tun };

export const hinweis = $state<{ aktuell: Hinweis | null }>({ aktuell: null });

let timer: ReturnType<typeof setTimeout> | undefined;

/** Zeigt den Hinweis; mit Knopf länger, damit man ihn erwischt. */
export function hinweis_zeigen(h: Hinweis, ms = h.ansehen ? 10_000 : h.rueckgaengig ? 6000 : 3000) {
	clearTimeout(timer);
	hinweis.aktuell = h;
	timer = setTimeout(() => (hinweis.aktuell = null), ms);
}

export function hinweis_weg() {
	clearTimeout(timer);
	hinweis.aktuell = null;
}
