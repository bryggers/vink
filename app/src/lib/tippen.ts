/** Schutz vor dem zweiten Tipp, der etwas anderes trifft als gemeint: Nach dem ersten heißt der Knopf anders, oder an seiner Stelle liegt ein neuer. */

/** So lange braucht man mindestens, um die Frage zu lesen. */
const LESEN_MS = 600;

let gefragt_um = 0;

/** Beim ersten Tipp auf etwas, das erst nachfragt („Wirklich löschen?“). Liefert `true`, für `sicher = nachfragen()`. */
export function nachfragen(): true {
	gefragt_um = Date.now();
	return true;
}

/** Beim zweiten: Die Frage steht am selben Fleck. Wer doppelt getippt hat, konnte sie nicht lesen. */
export const gelesen = () => Date.now() - gefragt_um >= LESEN_MS;
