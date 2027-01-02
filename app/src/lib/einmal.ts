/**
 * Eins nach dem anderen, je Sache. Im langsamen Netz geschieht nach einem
 * Tipp erst einmal nichts, und man tippt oder wischt noch einmal: Der Alarm
 * wäre dann zweimal stumm, und „Rückgängig“ nähme nur das zweite zurück.
 *
 * Ein zweiter Aufruf zu derselben Sache tut nichts und liefert `null`, bis der
 * erste ganz fertig ist, das Nachladen eingeschlossen: So lange steht die
 * Zeile noch wie vorher da. Andere Sachen stört das nicht. Bei einer schnellen
 * Antwort hält `mindestens_ms` auch den zweiten Tipp eines Doppeltipps auf.
 */
export function einmal() {
	const unterwegs = new Set<string | number>();
	return async <T>(sache: string | number, tun: () => Promise<T>, mindestens_ms = 0): Promise<T | null> => {
		if (unterwegs.has(sache)) return null;
		unterwegs.add(sache);
		const frei_ab = performance.now() + mindestens_ms;
		try {
			return await tun();
		} finally {
			const rest = frei_ab - performance.now();
			if (rest > 0) setTimeout(() => unterwegs.delete(sache), rest);
			else unterwegs.delete(sache);
		}
	};
}
