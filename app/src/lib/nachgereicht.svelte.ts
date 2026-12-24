/**
 * Was der Server nachreicht: ein Versprechen in den Daten der Seite, das erst
 * nach ihr ankommt (Kurve, Karte aus Pleje).
 *
 * Mit jedem Nachladen kommt ein neues. Bis es eingelöst ist, bleibt das
 * Bisherige stehen: Mit `{#await}` verschwände es bei jedem Alarm irgendwo
 * für einen Moment, und alles darunter spränge unter dem Finger weg. `wozu`
 * sagt, wozu es gehört; bei einem anderen Alarm fängt es leer an.
 */
export function nachgereicht<T>(wozu: () => unknown, lesen: () => Promise<T> | T) {
	let wert = $state.raw<T | null>(null);
	let fuer: unknown;
	$effect.pre(() => {
		const ziel = wozu();
		if (ziel !== fuer) {
			fuer = ziel;
			wert = null;
		}
		let gilt = true;
		// Bricht die Verbindung unterwegs ab, bleibt es beim Bisherigen.
		Promise.resolve(lesen()).then(
			(neu) => gilt && (wert = neu),
			() => undefined
		);
		return () => (gilt = false);
	});
	return {
		get wert() {
			return wert;
		}
	};
}
