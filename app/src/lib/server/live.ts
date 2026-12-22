/**
 * Ereigniskanal `/live`: Offene Seiten erfahren, dass sich etwas geändert
 * hat, und laden neu. Ein Prozess, also reicht eine Menge im Speicher.
 */
type Hoerer = (ereignis: string) => void;

const hoerer = new Set<Hoerer>();
const stroeme = new Set<() => void>();

export function anmelden(h: Hoerer): () => void {
	hoerer.add(h);
	return () => hoerer.delete(h);
}

export function melden(ereignis = 'aenderung') {
	for (const h of hoerer) {
		try {
			h(ereignis);
		} catch {
			hoerer.delete(h);
		}
	}
}

/** Offene Ströme merken, damit der Server beim Beenden nicht auf sie wartet. */
export function strom_registrieren(schliessen: () => void): () => void {
	stroeme.add(schliessen);
	return () => stroeme.delete(schliessen);
}

export function alle_stroeme_schliessen() {
	for (const s of [...stroeme]) {
		try {
			s();
		} catch {
			// schon zu
		}
	}
	stroeme.clear();
}
