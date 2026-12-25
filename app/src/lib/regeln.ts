/**
 * Alarmregeln aus vmalert oder Prometheus. Beide liefern sie unter
 * `/api/v1/rules`, mit kleinen Unterschieden; `regeln_lesen()` macht
 * daraus eine Form. Hier steht nur, was Server und Seiten beide brauchen;
 * das Holen steht in `server/regeln.ts`.
 *
 * Zustand: „feuert“ (firing), „bahnt sich an“ (pending: Bedingung
 * erfüllt, die Wartezeit `for` läuft noch), „ruhig“ (inactive). Dazu
 * „gestört“, wenn die Regel nicht ausgewertet werden konnte – dann weiß
 * niemand, ob sie feuern müsste.
 */
import type { Bereich } from './bereiche';
import { normale_schwere } from './schwere';

export type RegelZustand = 'feuert' | 'bahnt' | 'ruhig';

/** Eine Regel für Listen: ohne Ausdruck und Vorlagen. */
export type RegelKurz = {
	gruppe: string;
	name: string;
	/**
	 * Zählt Regeln mit demselben Namen in derselben Gruppe durch, etwa eine
	 * Warnung ab 80 % und eine kritische ab 95 %. Die erste hat 0.
	 */
	nr: number;
	titel: string;
	schwere: string;
	zustand: RegelZustand;
	/** Wie viele Alarme die Regel gerade feuern lässt bzw. anbahnt. */
	feuernd: number;
	anstehend: number;
	/** Wartezeit `for` in Sekunden. */
	wartezeit: number;
	/** Seit wann sich der früheste Alarm anbahnt oder feuert (ISO). */
	seit: string | null;
	fehler: string | null;
	/** Die Quelle hat sie noch nie ausgewertet, etwa gleich nach dem Start. „Ruhig“ hieße dann nichts. */
	ungeprueft: boolean;
	/** Stumm bis (ISO), wenn eine laufende Stummschaltung die ganze Regel trifft. */
	stumm_bis: string | null;
};

export type Regel = Omit<RegelKurz, 'stumm_bis'> & {
	/** Kennungen von vmalert für den Link in dessen Oberfläche, sonst leer. */
	id: string;
	gruppe_id: string;
	datei: string;
	/** Wie oft geprüft wird, in Sekunden. */
	intervall: number;
	ausdruck: string;
	/** `keep_firing_for` in Sekunden. */
	halten: number;
	labels: Record<string, string>;
	annotationen: Record<string, string>;
	zuletzt: string | null;
	alarme: { zustand: 'feuert' | 'bahnt'; wert: number; labels: Record<string, string>; text: string | null; seit: string }[];
};

export type Regelwerk = {
	/** Wer antwortet: vmalert schreibt die Gruppe als `alertgroup` an jeden Alarm, Prometheus nicht. */
	art: 'vmalert' | 'prometheus';
	regeln: Regel[];
};

/* ------------------------------------------------------------------ */
/* Lesen                                                               */
/* ------------------------------------------------------------------ */

type RohAlarm = { state?: string; value?: string | number; labels?: Record<string, string>; annotations?: Record<string, string>; activeAt?: string };
type RohRegel = {
	type?: string;
	id?: string;
	name?: string;
	query?: string;
	state?: string;
	health?: string;
	duration?: number;
	/** vmalert */
	keep_firing_for?: number;
	/** Prometheus */
	keepFiringFor?: number;
	labels?: Record<string, string>;
	annotations?: Record<string, string>;
	lastError?: string;
	lastEvaluation?: string;
	alerts?: RohAlarm[] | null;
};
type RohGruppe = { name?: string; id?: string; interval?: number; file?: string; rules?: RohRegel[] | null };

const zustand_von = (s: string | undefined): RegelZustand => {
	const w = (s ?? '').toLowerCase();
	return w === 'firing' || w === 'alerting' ? 'feuert' : w === 'pending' ? 'bahnt' : 'ruhig';
};

/** „Nie ausgewertet“ kommt als Jahr 1. */
function zeit(s: string | undefined): string | null {
	if (!s) return null;
	const d = new Date(s);
	return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 ? null : d.toISOString();
}

/** Aus der Antwort von `/api/v1/rules` die Alarmregeln. Aufzeichnungsregeln fallen weg. */
export function regeln_lesen(antwort: unknown, jetzt = new Date()): Regelwerk {
	const gruppen = ((antwort as { data?: { groups?: RohGruppe[] | null } } | null)?.data?.groups ?? []) as RohGruppe[];
	const regeln: Regel[] = [];
	const gezaehlt = new Map<string, number>();
	for (const g of gruppen) {
		const gruppe = g.name ?? '';
		for (const r of g.rules ?? []) {
			if (r.type !== 'alerting' || !r.name) continue;
			const schluessel = `${gruppe}\n${r.name}`;
			const nr = gezaehlt.get(schluessel) ?? 0;
			gezaehlt.set(schluessel, nr + 1);
			const alarme = (r.alerts ?? [])
				.map((a) => ({ a, z: zustand_von(a.state) }))
				.filter((x): x is { a: RohAlarm; z: 'feuert' | 'bahnt' } => x.z !== 'ruhig')
				.map(({ a, z }) => ({
					zustand: z,
					wert: Number(a.value),
					labels: a.labels ?? {},
					text: a.annotations?.description ?? a.annotations?.message ?? null,
					seit: zeit(a.activeAt) ?? jetzt.toISOString()
				}))
				.sort((x, y) => (x.zustand === y.zustand ? x.seit.localeCompare(y.seit) : x.zustand === 'feuert' ? -1 : 1));
			const annotationen = r.annotations ?? {};
			const labels = r.labels ?? {};
			const kaputt = Boolean(r.lastError) || /^(err|error|bad)$/i.test(r.health ?? '');
			const zuletzt = zeit(r.lastEvaluation);
			const zustand = zustand_von(r.state);
			regeln.push({
				id: r.id ?? '',
				gruppe_id: g.id ?? '',
				gruppe,
				nr,
				datei: g.file ?? '',
				intervall: g.interval ?? 0,
				name: r.name,
				titel: regel_titel(r.name, annotationen),
				schwere: normale_schwere(labels.severity),
				zustand,
				feuernd: alarme.filter((a) => a.zustand === 'feuert').length,
				anstehend: alarme.filter((a) => a.zustand === 'bahnt').length,
				wartezeit: r.duration ?? 0,
				halten: r.keep_firing_for ?? r.keepFiringFor ?? 0,
				seit: alarme.map((a) => a.seit).sort()[0] ?? null,
				fehler: kaputt ? r.lastError || 'Die Regel lässt sich nicht auswerten.' : null,
				// vmalert sagt auch dann `ok`, Prometheus `unknown`. Beide nennen das Jahr 1.
				ungeprueft: !kaputt && zustand === 'ruhig' && !zuletzt && (r.lastEvaluation !== undefined || r.health === 'unknown'),
				ausdruck: r.query ?? '',
				labels,
				annotationen,
				zuletzt,
				alarme
			});
		}
	}
	return { art: gruppen.some((g) => g.id) ? 'vmalert' : 'prometheus', regeln };
}

/**
 * Die Regel zu einem Alarm. Mit `alertgroup` (vmalert) eindeutig, sonst
 * über den Namen. Gibt es mehrere gleichen Namens, die, deren feste Labels
 * der Alarm trägt.
 */
export function regel_finden<T extends Pick<Regel, 'gruppe' | 'name' | 'labels'>>(
	regeln: T[],
	alarm: { name: string; labels: Record<string, string> }
): T | null {
	const gleich = regeln.filter((r) => r.name === alarm.name && (!alarm.labels.alertgroup || r.gruppe === alarm.labels.alertgroup));
	if (gleich.length <= 1) return gleich[0] ?? null;
	// Labels mit Vorlagen stehen erst am Alarm fest, die zählen nicht.
	const passt = (r: T) => Object.entries(r.labels).every(([k, v]) => v.includes('{{') || alarm.labels[k] === v);
	return gleich.find(passt) ?? gleich[0];
}

/* ------------------------------------------------------------------ */
/* Adressen                                                            */
/* ------------------------------------------------------------------ */

/** Adresse einer Regel in Vink; die zweite gleichen Namens endet auf `~1`. */
export const regel_pfad = (r: { gruppe: string; name: string; nr?: number }) =>
	`/regeln/regel/${encodeURIComponent(r.gruppe)}/${encodeURIComponent(r.nr ? `${r.name}~${r.nr}` : r.name)}`;

/** Gegenstück: Name und Nummer aus dem letzten Teil der Adresse. */
export function regel_aus_pfad(teil: string): { name: string; nr: number } {
	const m = /^(.+)~(\d{1,4})$/.exec(teil);
	return m ? { name: m[1], nr: Number(m[2]) } : { name: teil, nr: 0 };
}

export const regel_schluessel = (r: { gruppe: string; name: string; nr: number }) => `${r.gruppe}\n${r.name}\n${r.nr}`;

export const bereich_pfad = (schluessel: string) => `/regeln/bereich/${encodeURIComponent(schluessel)}`;

/** Schlüssel des Bereichs einer Gruppe; „sonstiges“, wenn keiner passt. */
export function bereich_von(gruppe: string, bereiche: Bereich[]): string {
	return bereiche.find((b) => b.gruppen.includes(gruppe))?.schluessel ?? 'sonstiges';
}

/* ------------------------------------------------------------------ */
/* Anzeigen                                                            */
/* ------------------------------------------------------------------ */

/** Vorlagen wie `{{ $labels.device }}` lassen sich ohne Alarm nicht füllen: auslassen. */
export function ohne_vorlagen(text: string): string {
	return text
		.replace(/\{\{[^}]*\}\}/g, '…')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Lesbarer Titel: die Zusammenfassung der Regel, sonst ihr Name in Wörtern. */
export function regel_titel(name: string, annotationen: Record<string, string>): string {
	const s = annotationen.summary ? ohne_vorlagen(annotationen.summary) : '';
	if (s && s !== '…') return s;
	return name.replace(/([a-zäöü0-9])([A-ZÄÖÜ])/g, '$1 $2');
}

/** Wichtigstes zuerst: gestört, feuert (kritisch vor Warnung), bahnt sich an, dann nach Titel. */
export function sortieren<T extends RegelKurz>(liste: T[]): T[] {
	const rang = (r: RegelKurz) =>
		(r.fehler ? 0 : 10) + (r.zustand === 'feuert' ? 0 : r.zustand === 'bahnt' ? 3 : 6) + (r.schwere === 'critical' ? 0 : 1);
	return [...liste].sort((a, b) => rang(a) - rang(b) || a.titel.localeCompare(b.titel, 'de') || a.nr - b.nr);
}

/** Suche über Titel, Name und Gruppe; mehrere Wörter müssen alle passen. */
export function suchen<T extends RegelKurz>(liste: T[], text: string): T[] {
	const woerter = text.toLocaleLowerCase('de').split(/\s+/).filter(Boolean);
	if (woerter.length === 0) return liste;
	return liste.filter((r) => {
		const heu = `${r.titel} ${r.name} ${r.gruppe}`.toLocaleLowerCase('de');
		return woerter.every((w) => heu.includes(w));
	});
}

export type BereichStand = {
	schluessel: string;
	name: string;
	regeln: number;
	feuernd: number;
	anstehend: number;
	gestoert: number;
	ungeprueft: number;
	kritisch: boolean;
};

/** Je Bereich: wie viele Regeln, wie viele davon feuern, sich anbahnen, gestört oder noch nicht geprüft sind. */
export function je_bereich(liste: RegelKurz[], bereiche: Bereich[]): BereichStand[] {
	return bereiche
		.map((b) => {
			const drin = liste.filter((r) => b.gruppen.includes(r.gruppe));
			return {
				schluessel: b.schluessel,
				name: b.name,
				regeln: drin.length,
				feuernd: drin.filter((r) => r.zustand === 'feuert').length,
				anstehend: drin.filter((r) => r.zustand === 'bahnt').length,
				gestoert: drin.filter((r) => r.fehler).length,
				ungeprueft: drin.filter((r) => r.ungeprueft).length,
				kritisch: drin.some((r) => r.zustand === 'feuert' && r.schwere === 'critical')
			};
		})
		.filter((b) => b.regeln > 0);
}

/** „82 Regeln, 3 aktiv, 1 bahnt sich an.“ oder „Alle 82 Regeln ruhig.“ */
export function zusammenfassung(liste: RegelKurz[]): string {
	const n = liste.length;
	if (n === 0) return 'Noch keine Alarmregeln.';
	const f = liste.filter((r) => r.zustand === 'feuert').length;
	const b = liste.filter((r) => r.zustand === 'bahnt').length;
	const g = liste.filter((r) => r.fehler).length;
	const u = liste.filter((r) => r.ungeprueft).length;
	const teile: string[] = [];
	if (f) teile.push(`${f}\u00a0aktiv`);
	if (b) teile.push(b === 1 ? '1\u00a0bahnt sich an' : `${b}\u00a0bahnen sich an`);
	if (g) teile.push(`${g}\u00a0gestört`);
	if (u) teile.push(u === n ? 'noch nicht geprüft' : `${u}\u00a0noch nicht geprüft`);
	if (teile.length === 0) return n === 1 ? 'Die eine Regel ist ruhig.' : `Alle ${n}\u00a0Regeln ruhig.`;
	return `${n}\u00a0${n === 1 ? 'Regel' : 'Regeln'}, ${teile.join(', ')}.`;
}

/** Wartezeit in Worten: „sofort“, „nach 5 Min.“, „nach 1 Std. 30 Min.“ */
export function wartezeit_text(sekunden: number): string {
	if (!sekunden) return 'sofort';
	const m = Math.round(sekunden / 60);
	if (m < 1) return `nach ${sekunden}\u00a0Sek.`;
	if (m < 60) return `nach ${m}\u00a0Min.`;
	const h = Math.floor(m / 60);
	const rest = m % 60;
	if (h >= 24 && rest === 0 && h % 24 === 0) return `nach ${h / 24}\u00a0${h === 24 ? 'Tag' : 'Tagen'}`;
	return `nach ${h}\u00a0Std.${rest ? ` ${rest}\u00a0Min.` : ''}`;
}
