/**
 * Eins nach dem anderen, je Sache. Im langsamen Netz geschieht nach einem
 * Tipp erst einmal nichts, und man tippt oder wischt noch einmal: Der Alarm
 * wäre dann zweimal stumm, und „Rückgängig“ nähme nur das zweite zurück.
 *
 * Ein zweiter Aufruf zu derselben Sache tut nichts und liefert `null`, bis der
 * erste ganz fertig ist, das Nachladen eingeschlossen: So lange steht die
 * Zeile noch wie vorher da. Andere Sachen stört das nicht.
 */
export function einmal() {
	const unterwegs = new Set<string | number>();
	return async <T>(sache: string | number, tun: () => Promise<T>): Promise<T | null> => {
		if (unterwegs.has(sache)) return null;
		unterwegs.add(sache);
		try {
			return await tun();
		} finally {
			unterwegs.delete(sache);
		}
	};
}
