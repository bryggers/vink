/**
 * Wie ein Alarm in der Oberfläche heißt. Üblich ist: `summary` ist die
 * allgemeine Überschrift, `description` die konkrete Zeile. Fehlt eines
 * davon, springt das andere ein, zuletzt der Name und die Labels.
 */
export type AlarmAnzeige = {
	name: string;
	annotationen: Record<string, string>;
	labels: Record<string, string>;
};

/** Labels, die in der Anzeige nichts sagen: Name und Schwere stehen schon da. */
export const LEISE_LABELS = new Set(['alertname', 'severity', 'quelle']);

export function ueberschrift(a: AlarmAnzeige): string {
	return a.annotationen.summary?.trim() || a.annotationen.title?.trim() || a.name;
}

/** Die konkrete Zeile: `description` (oder `message`), sonst die Labels, die etwas sagen. */
export function zeile(a: AlarmAnzeige): string {
	const d = a.annotationen.description?.trim() || a.annotationen.message?.trim();
	if (d) return d;
	const rest = Object.entries(a.labels)
		.filter(([k]) => !LEISE_LABELS.has(k))
		.map(([k, v]) => `${k}=${v}`)
		.join(', ');
	return rest || a.name;
}

/** Bekannte Anmerkungen mit einer Adresse, in Worten. */
const VERWEISE: Record<string, string> = {
	runbook_url: 'Anleitung',
	runbook: 'Anleitung',
	dashboard_url: 'Dashboard',
	dashboardURL: 'Dashboard',
	panelURL: 'Diagramm',
	home_assistant: 'Home Assistant',
	pleje: 'Pleje',
	styr: 'Styr',
	__dashboardUid__: '',
	__panelId__: '',
	link: 'Mehr dazu'
};

export const ist_adresse = (v: string) => /^https?:\/\//.test(v);

/** Name einer weiteren Anmerkung; leer heißt weglassen. */
export const anmerkung_name = (schluessel: string) => (Object.hasOwn(VERWEISE, schluessel) ? VERWEISE[schluessel] : schluessel);
