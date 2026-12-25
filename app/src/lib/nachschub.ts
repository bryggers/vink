/**
 * Eine lange Liste, die beim Rollen nachkommt: Das erste Stück bringt die Seite mit, den Rest holt sich die Liste selbst
 * (lib/nachschub.svelte.ts). Hier steht nur, wie die Stücke zusammenpassen. Rein, getestet.
 *
 * Jede Zeile hat eine Stelle, etwa ihren Tag, und ein Stück endet an einer: `weiter` ist die, vor der es weitergeht, `null`
 * am Ende. Anders als mit „Seite 3“ bleibt so alles richtig, wenn vorn etwas dazukommt oder geht.
 */
export type Stueck<Z> = { zeilen: Z[]; weiter: string | null };

/** Alles, was schon da ist, das erste Stück mit. */
export type Geladen<Z> = Stueck<Z> & {
	/** Zu welcher Liste es gehört, etwa zu welchem Gerät. */
	zu: string;
	/** Hinter welchem ersten Stück es geholt wurde. Ist es nicht mehr dieses, ist es veraltet. */
	hinter: Z[];
};

export type Zeilenart<Z> = { stelle: (z: Z) => string; schluessel: (z: Z) => string | number };

/** Jede Zeile einmal: Svelte bricht bei doppelten Schlüsseln die ganze Seite ab. */
function untereinander<Z>(a: Z[], b: Z[], { schluessel }: Zeilenart<Z>): Z[] {
	const da = new Set(a.map(schluessel));
	return [...a, ...b.filter((z) => !da.has(schluessel(z)))];
}

/**
 * Was zu sehen ist. Kam das erste Stück frisch, steht dahinter, was schon geladen war, bis auch das noch einmal da ist:
 * Unter dem Finger verschwindet nichts.
 */
export function zeigen<Z>(erstes: Stueck<Z>, geladen: Geladen<Z> | null, art: Zeilenart<Z>): Stueck<Z> {
	if (!geladen) return erstes;
	if (geladen.hinter === erstes.zeilen) return geladen;
	const { weiter } = erstes;
	// Das erste Stück reicht jetzt so weit wie alles Geladene.
	if (weiter === null || (geladen.weiter !== null && weiter <= geladen.weiter)) return erstes;
	return { zeilen: untereinander(erstes.zeilen, geladen.zeilen.filter((z) => art.stelle(z) < weiter), art), weiter: geladen.weiter };
}

/** Das nächste Stück unten dran. */
export const anhaengen = <Z>(bisher: Stueck<Z>, x: Stueck<Z>, art: Zeilenart<Z>): Stueck<Z> => ({ zeilen: untereinander(bisher.zeilen, x.zeilen, art), weiter: x.weiter });
