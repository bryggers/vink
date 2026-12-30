/**
 * Aus einem Eingang wird der Text der Mitteilung. Reine Funktionen ohne
 * Datenbank, damit sie sich testen lassen (tests/text.test.ts).
 *
 * Am besten sehen Regeln aus, die sich an die übliche Aufteilung halten:
 * - `summary` ist die Überschrift ohne Platzhalter. Alertmanager liefert
 *   sie dann als `commonAnnotations.summary`; sie wird der Titel.
 * - `description` ist eine Zeile je Instanz mit Platzhaltern. Daraus
 *   wird der Text, doppelte Zeilen fallen weg.
 *
 * Fehlt etwas davon, springen Name und Labels ein (lib/alarm.ts).
 */
import { zeile as alarm_zeile } from '#lib/alarm';
import { normale_schwere } from '#lib/schwere';

export type AmAlarm = {
	status: 'firing' | 'resolved';
	labels: Record<string, string>;
	annotations: Record<string, string>;
	startsAt: string;
	endsAt: string;
	generatorURL?: string;
	fingerprint: string;
};

export type AmEingang = {
	version?: string;
	groupKey: string;
	truncatedAlerts?: number;
	status: 'firing' | 'resolved';
	receiver?: string;
	groupLabels: Record<string, string>;
	commonLabels: Record<string, string>;
	commonAnnotations: Record<string, string>;
	externalURL?: string;
	alerts: AmAlarm[];
};

/**
 * Ein Text, den Postgres auch speichert: ohne Nullzeichen (hängen gern an
 * Namen aus SNMP) und ohne halbe Zeichen (bleiben beim Kürzen übrig). An einem
 * davon scheiterte sonst der ganze Eingang, und zwar bei jedem Versuch wieder.
 */
export const speicherbar = (s: string) => s.replaceAll('\u0000', '').toWellFormed();

/**
 * Labels oder Anmerkungen als Texte. `__proto__` fällt weg: Als Name wäre es
 * erlaubt, aber SvelteKit gibt kein Objekt an eine Seite, das so etwas trägt,
 * und ein einziger solcher Alarm legte die ganze Oberfläche lahm.
 */
export const texte = (x: unknown): Record<string, string> =>
	x && typeof x === 'object' && !Array.isArray(x)
		? Object.fromEntries(
				Object.entries(x)
					.filter(([, v]) => v !== null && v !== undefined)
					.map(([k, v]) => [speicherbar(k), speicherbar(typeof v === 'object' ? JSON.stringify(v) : String(v))])
					.filter(([k]) => k !== '__proto__')
			)
		: {};

/**
 * Liest einen Webhook im Format von Alertmanager (Fassung 4). Grafana
 * schickt dasselbe mit ein paar Feldern mehr; Adressen von Dashboard und
 * Diagramm übernimmt Vink als Anmerkungen. `null`, wenn es keiner ist.
 *
 * Ein eigenes Programm muss nicht alles mitschicken: Der Zustand und was allen gemeinsam ist, ergeben sich aus den Alarmen.
 */
export function eingang_lesen(x: unknown): AmEingang | null {
	if (!x || typeof x !== 'object') return null;
	const e = x as Record<string, unknown>;
	const { status = e.alerts instanceof Array && e.alerts.some((a) => (a as { status?: unknown } | null)?.status !== 'resolved') ? 'firing' : 'resolved' } = e;
	if (!Array.isArray(e.alerts) || (status !== 'firing' && status !== 'resolved')) return null;
	const alerts: AmAlarm[] = [];
	for (const roh of e.alerts) {
		// Einer ohne Labels ist keiner. Die anderen gelten trotzdem: Nach einer Ablehnung schickt Alertmanager sie nicht noch einmal.
		if (!roh || typeof roh !== 'object') continue;
		const a = roh as Record<string, unknown>;
		const labels = texte(a.labels);
		if (Object.keys(labels).length === 0) continue;
		const annotations = texte(a.annotations);
		for (const feld of ['dashboardURL', 'panelURL']) {
			if (typeof a[feld] === 'string' && a[feld]) annotations[feld] ??= a[feld] as string;
		}
		alerts.push({
			status: a.status === 'resolved' ? 'resolved' : 'firing',
			labels,
			annotations,
			startsAt: typeof a.startsAt === 'string' ? a.startsAt : '',
			endsAt: typeof a.endsAt === 'string' ? a.endsAt : '',
			generatorURL: typeof a.generatorURL === 'string' && a.generatorURL ? speicherbar(a.generatorURL) : undefined,
			fingerprint: typeof a.fingerprint === 'string' ? speicherbar(a.fingerprint) : ''
		});
	}
	if (alerts.length === 0 && e.alerts.length > 0) return null;
	const groupLabels = texte(e.groupLabels);
	const eigenes = e.version === undefined;
	return {
		version: typeof e.version === 'string' ? e.version : undefined,
		groupKey: typeof e.groupKey === 'string' && e.groupKey ? speicherbar(e.groupKey) : JSON.stringify(groupLabels),
		truncatedAlerts: typeof e.truncatedAlerts === 'number' ? e.truncatedAlerts : 0,
		status,
		receiver: typeof e.receiver === 'string' ? e.receiver : undefined,
		groupLabels,
		commonLabels: eigenes && !e.commonLabels ? gemeinsam(alerts.map((a) => a.labels)) : texte(e.commonLabels),
		commonAnnotations: eigenes && !e.commonAnnotations ? gemeinsam(alerts.map((a) => a.annotations)) : texte(e.commonAnnotations),
		externalURL: typeof e.externalURL === 'string' ? e.externalURL : undefined,
		alerts
	};
}

const RANG: Record<string, number> = { critical: 3, warning: 2, info: 1 };

/** Die schwerste Schwere unter den Alarmen. */
export function schwerste(alarme: { labels: Record<string, string> }[]): 'critical' | 'warning' | 'info' {
	let beste: 'critical' | 'warning' | 'info' = 'info';
	for (const a of alarme) {
		const s = normale_schwere(a.labels.severity);
		if (RANG[s] > RANG[beste]) beste = s;
	}
	return alarme.length ? beste : 'warning';
}

/** Name der Gruppe: `alertname`, sonst die Gruppenlabels. */
export function gruppen_name(e: AmEingang): string {
	return (
		e.groupLabels.alertname ??
		e.commonLabels.alertname ??
		e.alerts[0]?.labels.alertname ??
		(Object.values(e.groupLabels).join(' · ') || 'Alarm')
	);
}

/** Zeile eines Alarms: description, sonst summary, sonst die Labels. */
export function zeile(a: AmAlarm): string {
	const d = a.annotations.description?.trim() || a.annotations.message?.trim();
	if (d) return d;
	const s = a.annotations.summary?.trim();
	if (s) return s;
	return alarm_zeile({ name: a.labels.alertname ?? 'Alarm', labels: a.labels, annotationen: a.annotations });
}

/** Doppelte Zeilen raus, Reihenfolge bleibt. */
export function eindeutig(zeilen: string[]): string[] {
	return [...new Set(zeilen)];
}

/** So viele Zeilen zeigt eine Mitteilung höchstens, dann „und N weitere“. */
export const HOECHSTENS_ZEILEN = 4;

export function zeilen_kuerzen(zeilen: string[], hoechstens = HOECHSTENS_ZEILEN): string {
	if (zeilen.length <= hoechstens) return zeilen.join('\n');
	const rest = zeilen.length - (hoechstens - 1);
	return [...zeilen.slice(0, hoechstens - 1), `und ${rest} weitere`].join('\n');
}

export type Text = {
	titel: string;
	text: string;
	/** Feuernde Alarme in diesem Eingang. */
	feuernd: number;
	/** Behobene Alarme in diesem Eingang. */
	behoben: number;
	/** Nur Entwarnung, nichts feuert mehr. */
	entwarnung: boolean;
	schwere: string;
	name: string;
};

/**
 * Titel und Text der Mitteilung.
 *
 * Feuert noch etwas, zeigt der Text nur die feuernden Zeilen, und eine
 * angehängte Zeile sagt, wie viele inzwischen behoben sind. Ist alles
 * behoben, steht „Behoben:“ vor dem Titel. Die Entwarnung ersetzt die
 * Alarmmitteilung (gleiche Marke), statt sie nur zu entfernen: Web Push
 * verlangt, dass jede Nachricht sichtbar ist, sonst nimmt iOS die
 * Erlaubnis zurück.
 *
 * Zu lesen sind nur die ersten Zeilen, deshalb steht das Schlimmste oben. Gleich
 * Schlimmes bleibt in der Reihenfolge, in der es kam.
 *
 * `zusatz` steht je Alarm (gleiche Reihenfolge) hinter seiner Zeile: welche Zelle
 * er braucht (lib/server/pleje.ts), solange er feuert, und wann es war, wenn jemand
 * erst hinterher davon erfährt. Dann heißt es statt „Behoben“ „Vorbei“ (`wort`).
 */
export function text_bauen(e: AmEingang, zusatz: (string | null)[] = [], wort: 'Behoben' | 'Vorbei' = 'Behoben'): Text {
	const name = gruppen_name(e);
	const feuernd = e.alerts.filter((a) => a.status === 'firing');
	const behoben = e.alerts.filter((a) => a.status === 'resolved');
	const entwarnung = feuernd.length === 0;
	const ueberschrift = e.commonAnnotations.summary?.trim() || e.commonAnnotations.title?.trim() || name;
	const schwere = schwerste(entwarnung ? behoben : feuernd);
	const rang = (a: AmAlarm) => RANG[normale_schwere(a.labels.severity)];
	const mit_zusatz = (a: AmAlarm) => [zeile(a), zusatz[e.alerts.indexOf(a)]].filter(Boolean).join(' · ');
	const zeilen = (welche: AmAlarm[]) => zeilen_kuerzen(eindeutig([...welche].sort((x, y) => rang(y) - rang(x)).map(mit_zusatz)));

	if (entwarnung) {
		return {
			titel: `${wort}: ${ueberschrift}`,
			text: zeilen(behoben),
			feuernd: 0,
			behoben: behoben.length,
			entwarnung: true,
			schwere,
			name
		};
	}

	let text = zeilen(feuernd);
	if (behoben.length > 0) text += `\n${behoben.length} davon behoben`;
	if (e.truncatedAlerts) text += `\n(${e.truncatedAlerts} weitere nicht übertragen)`;
	return {
		titel: ueberschrift,
		text,
		feuernd: feuernd.length,
		behoben: behoben.length,
		entwarnung: false,
		schwere,
		name
	};
}

/**
 * Marke der Mitteilung: je Gruppe eine, damit Entwarnung und Erinnerung
 * ersetzen, aber nicht den gleichnamigen Alarm einer anderen Quelle (`quelle`).
 * Gekürzt, sonst füllte ein endloser Name die ganze Mitteilung.
 */
export function marke(e: AmEingang, quelle = ''): string {
	return `gruppe:${quelle && `${quelle}:`}${gruppen_name(e).slice(0, 200)}`;
}

/** Was allen gemeinsam ist, wie Alertmanager `commonLabels` bildet. */
export function gemeinsam(alle: Record<string, string>[]): Record<string, string> {
	if (alle.length === 0) return {};
	return Object.fromEntries(Object.entries(alle[0]).filter(([k, v]) => alle.every((x) => x[k] === v)));
}
