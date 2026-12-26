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

/** Was die Quelle selbst dazu schreibt: `description` (oder `message`). */
export const beschreibung = (a: AlarmAnzeige): string => a.annotationen.description?.trim() || a.annotationen.message?.trim() || '';

/** Die konkrete Zeile: die Beschreibung, sonst die Labels, die etwas sagen. */
export function zeile(a: AlarmAnzeige): string {
	const d = beschreibung(a);
	if (d) return d;
	const rest = Object.entries(a.labels)
		.filter(([k]) => !LEISE_LABELS.has(k))
		.map(([k, v]) => `${k}=${v}`)
		.join(', ');
	return rest || a.name;
}

/** Labels, in denen üblicherweise der Name eines Geräts steht. */
export const NAMENS_LABELS = ['device', 'device_name', 'friendly_name', 'geraet', 'geraetename'];

/** Mehr liest in einem Hinweis niemand. */
const NAME_HOECHSTENS = 40;
const kuerzen = (s: string) => ([...s].length <= NAME_HOECHSTENS ? s : `${[...s].slice(0, NAME_HOECHSTENS).join('').replace(/(\s)\S*$/, '$1')}…`);

/** Wo `wort` in `text` für sich steht: „web“ steht nicht in „web-2“. Sonst -1. */
function fuer_sich(text: string, wort: string): number {
	for (let i = text.indexOf(wort); i >= 0; i = text.indexOf(wort, i + 1))
		if (!/[\p{L}\p{N}]$/u.test(text.slice(0, i)) && !/^[-_./:@]*[\p{L}\p{N}]/u.test(text.slice(i + wort.length))) return i;
	return -1;
}

/**
 * Wie dieser eine heißt, wenn unter seiner Überschrift noch andere stehen: wie
 * das Gerät, und zwar so, wie seine Zeile es nennt. Mit der Überschrift läse
 * sich „… stumm bis 16:20“, als wären alle stumm.
 *
 * Wo der Name in der Zeile endet, sagt ein Label, das nur dieser Alarm hat, am
 * liebsten eins für Gerätenamen: „Container web startet ständig neu“ heißt dann
 * „Container web“. Steht keins in der Zeile, bleibt das Label mit dem Gerätenamen,
 * sonst die Zeile ohne ihren Messwert.
 */
export function benannt(a: AlarmAnzeige, andere: AlarmAnzeige[]): string {
	const titel = ueberschrift(a);
	const gleiche = andere.filter((x) => ueberschrift(x) === titel);
	if (gleiche.length === 0) return titel;
	const text = zeile(a).split('\n')[0].trim();
	const eigene = Object.entries(a.labels)
		.filter(([k, v]) => v.trim() && !LEISE_LABELS.has(k) && gleiche.every((x) => x.labels[k] !== v))
		.map(([k, v]) => ({ wert: v.trim(), ab: fuer_sich(text, v.trim()), geraet: NAMENS_LABELS.includes(k) }))
		.sort((x, y) => Number(y.geraet) - Number(x.geraet) || x.ab - y.ab || y.wert.length - x.wert.length);
	const in_der_zeile = eigene
		.filter(({ ab }) => ab >= 0)
		.map(({ wert, ab }) => {
			// „Der Strom ist weg, usv1 läuft auf Akku“: Nur der letzte Teil gehört zum Namen.
			const davor = text.slice(0, ab).replace(/^.*(?:[,;.!?]\s|=)/, '');
			const ganz = davor + wert + (/^[)\]]/.exec(text.slice(ab + wert.length))?.[0] ?? '');
			return ganz.length > NAME_HOECHSTENS || /^(?:Von|Vom|Auf|Im|In|Am|An|Bei|Beim|On|At|From)\s+$/i.test(davor) ? wert : ganz;
		})
		// „1“ aus „Platte 1“ ist noch kein Name.
		.find((name) => /\p{L}{2}/u.test(name));
	const name = in_der_zeile ?? eigene.find((x) => x.geraet)?.wert ?? text.replace(/[\s:,·–(-]+\d+(?:[.,]\d+)?\s?%\)?\.?$/, '').replace(/[.!…]+$/, '');
	return kuerzen(name.replace(/["„“”]/g, ''));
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
