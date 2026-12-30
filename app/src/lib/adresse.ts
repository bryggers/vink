/**
 * Steht die App unter einer anderen Adresse offen als der aus `ORIGIN`, lehnt SvelteKit jedes Formular ab (AdressHinweis.svelte).
 * Ist sie auf https eingestellt und hier ohne geöffnet, hilft die andere Adresse: Wer stattdessen `ORIGIN` ändert, macht ab
 * jetzt ohne https weiter. Aber nur, wenn es dort etwas geben kann. Fehlt `ORIGIN`, nimmt der Server https am selben Port an,
 * und in der Vorlage steht ein Beispiel.
 */
export function dort_oeffnen(eingestellt: string, hier: string): boolean {
	const [e, h] = [new URL(eingestellt), new URL(hier)];
	const erraten = e.host === h.host && h.port !== '';
	return e.protocol === 'https:' && h.protocol === 'http:' && !erraten && !/(^|\.)example\.(com|net|org)$/.test(e.hostname);
}
