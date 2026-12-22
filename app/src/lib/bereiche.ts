/**
 * Bereiche: die Gruppen der Alarmregeln in Worten, wie man an die eigene
 * Anlage denkt („Netzwerk“, „Speicher“). Sie ordnen den Tab „Regeln“ und
 * sind die Auswahl in „Wartung planen“.
 *
 * Ohne eigene Bereiche ist jede Gruppe ihr eigener. Wer welche anlegt
 * (Einstellungen › Bereiche, Tabelle `bereich`), findet den Rest unter
 * „Sonstiges“.
 *
 * Ein Bereich kann zusätzlich Alarme ohne Regel umfassen, die ein anderes
 * Programm schickt; erkannt werden sie an einem Label.
 */
export type Bereich = {
	schluessel: string;
	name: string;
	gruppen: string[];
	label?: { name: string; wert: string } | null;
};

/** Gruppen, die nie in eine Wartung gehören: Die Regeln über Vink selbst müssen immer melden. */
export const NIE_STUMM_GRUPPEN = new Set(['vink']);

/** „node-exporter“ → „Node exporter“, „general.rules“ → „General rules“. */
export function gruppen_name(gruppe: string): string {
	const s = gruppe.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
	return s ? s.charAt(0).toLocaleUpperCase('de') + s.slice(1) : gruppe;
}

/** Die Bereiche für den Tab „Regeln“, passend zu den Gruppen, die es gibt. */
export function bereiche_bilden(eigene: Bereich[], gruppen: string[]): Bereich[] {
	const da = [...new Set(gruppen)];
	if (eigene.length === 0) {
		return da
			.map((g) => ({ schluessel: `gruppe-${g}`, name: gruppen_name(g), gruppen: [g] }))
			.sort((a, b) => a.name.localeCompare(b.name, 'de'));
	}
	const bekannt = new Set(eigene.flatMap((b) => b.gruppen));
	const rest = da.filter((g) => !bekannt.has(g)).sort();
	return rest.length ? [...eigene, { schluessel: 'sonstiges', name: 'Sonstiges', gruppen: rest }] : eigene;
}

/** Dieselben Bereiche für eine Wartung: ohne die Gruppen, die immer laut bleiben. */
export function bereiche_fuer_wartung(bereiche: Bereich[]): Bereich[] {
	return bereiche
		.map((b) => ({ ...b, gruppen: b.gruppen.filter((g) => !NIE_STUMM_GRUPPEN.has(g)) }))
		.filter((b) => b.gruppen.length > 0 || b.label);
}

/** Namen der Bereiche, die eine Auswahl abdeckt – für die Anzeige. */
export function bereich_namen(gruppen: string[], labels: { name: string; wert: string }[], alle: Bereich[]): string[] {
	const g = new Set(gruppen);
	return alle
		.filter((b) => b.gruppen.some((x) => g.has(x)) || labels.some((l) => l.name === b.label?.name && l.wert === b.label.wert))
		.map((b) => b.name);
}
