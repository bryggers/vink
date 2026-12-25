/**
 * Was der Server nachreicht: ein Versprechen in den Daten der Seite, das erst
 * nach ihr ankommt (Kurve, Karte aus Pleje). Es ist noch `unterwegs`, es ist da
 * (`wert`), oder es gibt nichts. Solange es unterwegs ist, hält die Seite ihm
 * den Platz frei: Schöbe es sich später dazwischen, spränge alles darunter
 * unter dem Finger weg.
 *
 * Mit jedem Nachladen kommt ein neues. Bis es eingelöst ist, bleibt das
 * Bisherige stehen. `wozu` sagt, wozu es gehört; bei einem anderen Alarm fängt
 * es von vorn an.
 */
import { untrack } from 'svelte';

/** Etwas länger, als der Server selbst wartet. Reißt die Verbindung ab, kommt nie etwas, und der freie Platz bliebe leer. */
const LAENGSTENS_MS = 10_000;

export function nachgereicht<T>(wozu: () => unknown, lesen: () => Promise<T | null> | T | null) {
	let zuletzt = $state.raw<{ wozu: unknown; wert: T | null } | null>(null);
	const bisher = $derived(zuletzt?.wozu === wozu() ? zuletzt : null);
	$effect.pre(() => {
		const was = lesen();
		const ziel = wozu();
		if (!(was instanceof Promise)) return void (zuletzt = { wozu: ziel, wert: was });
		let gilt = true;
		const da = (wert: T | null) => void (gilt && (zuletzt = { wozu: ziel, wert }));
		// Es kommt nichts mehr: Dann gilt weiter das Bisherige.
		const nichts = () => untrack(() => bisher) ?? da(null);
		const uhr = setTimeout(nichts, LAENGSTENS_MS);
		void was.then(da, nichts).finally(() => clearTimeout(uhr));
		return () => {
			gilt = false;
			clearTimeout(uhr);
		};
	});
	return {
		get wert(): T | null {
			const was = lesen();
			return was instanceof Promise ? (bisher?.wert ?? null) : was;
		},
		get unterwegs(): boolean {
			return lesen() instanceof Promise && !bisher;
		}
	};
}
