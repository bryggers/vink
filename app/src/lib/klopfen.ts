/** Was Vink beim Anklopfen über die andere App sagt (lib/server/klopfen.ts, components/Klopft.svelte). Styr klopft hier nicht: Vorrat und Einkaufsliste kommen über Pleje. */
export type Partner = 'pleje';
export const TEXTE: Record<Partner, { /** Was der Schlüssel erlaubt, den die App hier bekommt. */ hier: string; /** Und der, den Vink dort bekommt. */ dort: string; danach: string }> = {
	pleje: {
		hier: 'Überfälliges als Alarm melden',
		dort: 'Aufgaben, Batterien und Material sehen und ändern',
		danach: 'Am Batterie-Alarm steht ab jetzt, welche Zelle passt und ob sie da ist.'
	}
};
