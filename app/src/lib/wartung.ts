/**
 * Geplante Wartung: Stummschaltungen mit Beginn in der Zukunft, etwa für
 * einen angekündigten Stromausfall. Je nach Auswahl sind es mehrere, weil
 * eine Stummschaltung nicht „Gruppe A oder Label B“ kann.
 *
 * Zusammengehalten werden sie über den Kommentar mit einer Kennung:
 * `Vink: Wartung geplant · Stromausfall · k3x9qa`.
 *
 * Woran die Gruppe eines Alarms hängt, ist je Quelle anders: vmalert
 * schreibt sie als Label `alertgroup` an jeden Alarm, Prometheus nicht.
 * Dort nennt Vink stattdessen die Namen der Regeln (`Umfeld.regeln`).
 *
 * Reine Funktionen, getestet in tests/wartung.test.ts.
 */
import { NIE_STUMM_GRUPPEN, bereich_namen, bereiche_fuer_wartung, type Bereich } from './bereiche';
import { KRITISCH_REGEX } from './schwere';

export type Abgleicher = { name: string; value: string; isRegex: boolean; isEqual?: boolean };

const VORSILBE = 'Vink: Wartung geplant · ';

export function kommentar(anlass: string, kennung: string): string {
	return `${VORSILBE}${anlass} · ${kennung}`;
}

export function kommentar_lesen(k: string): { anlass: string; kennung: string } | null {
	if (!k.startsWith(VORSILBE)) return null;
	const m = /^(.*) · ([a-z0-9]{6})$/.exec(k.slice(VORSILBE.length));
	return m ? { anlass: m[1], kennung: m[2] } : null;
}

export function neue_kennung(): string {
	const z = 'abcdefghijkmnpqrstuvwxyz23456789';
	let s = '';
	for (let i = 0; i < 6; i++) s += z[Math.floor(Math.random() * z.length)];
	return s;
}

/**
 * Die Alarme über Vink selbst bleiben in jeder Wartung laut: Fällt Vink
 * währenddessen aus, ist genau das der Alarm, der noch kommen muss
 * (docs/betrieb.md, „Vink selbst überwachen“).
 */
export const SCHUTZ: Abgleicher[] = [
	{ name: 'alertname', value: 'Vink.+', isRegex: true, isEqual: false },
	{ name: 'alertgroup', value: [...NIE_STUMM_GRUPPEN].join('|'), isRegex: true, isEqual: false },
	{ name: 'app', value: 'vink', isRegex: false, isEqual: false },
	{ name: 'name', value: 'vink|vink-db|vink-ts', isRegex: true, isEqual: false }
];

const regex_teil = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const einer_aus = (name: string, werte: string[]): Abgleicher => ({ name, value: werte.map(regex_teil).join('|'), isRegex: true });

/** „außer Kritischem“ */
export const OHNE_KRITISCH: Abgleicher = { name: 'severity', value: KRITISCH_REGEX, isRegex: true, isEqual: false };

export type Umfang = { alle: boolean; bereiche: string[]; kritisch: boolean };

/** Was man über die Quelle der Alarme wissen muss, um sie zu treffen. */
export type Umfeld = {
	bereiche: Bereich[];
	/** Tragen die Alarme ihre Gruppe als `alertgroup` (vmalert)? */
	gruppen_label: boolean;
	/** Alle Regeln, um bei Prometheus die Namen einer Gruppe zu kennen. */
	regeln: { gruppe: string; name: string }[];
};

/** Die Abgleicher je Stummschaltung. Leer, wenn die Auswahl nichts trifft. */
export function abgleicher_fuer(u: Umfang, umfeld: Umfeld): Abgleicher[][] {
	const dazu = u.kritisch ? [] : [OHNE_KRITISCH];
	if (u.alle) return [[{ name: 'alertname', value: '.+', isRegex: true }, ...SCHUTZ, ...dazu]];
	const gewaehlt = bereiche_fuer_wartung(umfeld.bereiche).filter((b) => u.bereiche.includes(b.schluessel));
	const gruppen = [...new Set(gewaehlt.flatMap((b) => b.gruppen))].sort();
	const aus: Abgleicher[][] = [];
	if (umfeld.gruppen_label) {
		if (gruppen.length) aus.push([einer_aus('alertgroup', gruppen), ...SCHUTZ, ...dazu]);
	} else {
		const namen = [...new Set(umfeld.regeln.filter((r) => gruppen.includes(r.gruppe)).map((r) => r.name))].sort();
		if (namen.length) aus.push([einer_aus('alertname', namen), ...SCHUTZ, ...dazu]);
	}
	const labels = new Map(gewaehlt.flatMap((b) => (b.label ? [[`${b.label.name}\n${b.label.wert}`, b.label] as const] : [])));
	for (const l of labels.values()) aus.push([{ name: l.name, value: l.wert, isRegex: false }, ...SCHUTZ, ...dazu]);
	return aus;
}

/** Was eine Auswahl trifft, als Text zum Vergleichen: Ordnet jemand die Bereiche um, während das Blatt offen ist, träfe dieselbe Auswahl etwas anderes. */
export const trifft_text = (saetze: Abgleicher[][]) => JSON.stringify(saetze.map((s) => s.filter((m) => m.isEqual !== false).map((m) => [m.name, m.value])));

const teile = (m: Abgleicher) => (m.isRegex ? m.value.split('|').map((x) => x.replace(/\\(.)/g, '$1')) : [m.value]);
const ist_schutz = (m: Abgleicher) => SCHUTZ.some((s) => s.name === m.name && s.value === m.value && m.isEqual === false);

export type UmfangGelesen = { alle: boolean; namen: string[]; kritisch: boolean };

/** Was eine Gruppe von Stummschaltungen stumm schaltet, in Worten. */
export function umfang_lesen(saetze: Abgleicher[][], umfeld: Pick<Umfeld, 'bereiche' | 'regeln'>): UmfangGelesen {
	let alle = false;
	let kritisch = true;
	const gruppen: string[] = [];
	const labels: { name: string; wert: string }[] = [];
	for (const s of saetze) {
		for (const m of s) {
			if (ist_schutz(m)) continue;
			if (m.name === 'severity' && m.isEqual === false) kritisch = false;
			else if (m.isEqual === false) continue;
			else if (m.name === 'alertname' && m.isRegex && m.value === '.+') alle = true;
			else if (m.name === 'alertgroup') gruppen.push(...teile(m));
			else if (m.name === 'alertname') {
				const namen = new Set(teile(m));
				gruppen.push(...umfeld.regeln.filter((r) => namen.has(r.name)).map((r) => r.gruppe));
			} else labels.push({ name: m.name, wert: m.value });
		}
	}
	return { alle, namen: alle ? [] : bereich_namen(gruppen, labels, umfeld.bereiche), kritisch };
}

export function umfang_text(u: UmfangGelesen): string {
	const was = u.alle ? 'Alle Bereiche' : u.namen.join(', ') || 'Einzelne Alarme';
	return u.kritisch ? `${was}\u00a0· auch Kritisches` : `${was}\u00a0· außer Kritischem`;
}

/** Höchstens so weit voraus und so lang (Alertmanager hält mehr aus, aber wer plant drei Monate voraus?). */
export const HOECHSTENS_VORAUS_TAGE = 30;
export const HOECHSTENS_DAUER_TAGE = 7;

/** Fehlertext für die Eingaben, sonst `null`. */
export function pruefen(p: { anlass: string; ab: Date; bis: Date; umfang: Umfang }, jetzt = new Date()): string | null {
	if (!p.anlass.trim()) return 'Bitte einen Anlass angeben.';
	if (p.anlass.length > 80) return 'Der Anlass ist zu lang (höchstens 80\u00a0Zeichen).';
	if (/ · /.test(p.anlass)) return 'Der Anlass darf „ · “ nicht enthalten.';
	if (Number.isNaN(p.ab.getTime()) || Number.isNaN(p.bis.getTime())) return 'Beginn und Ende fehlen.';
	if (p.ab.getTime() < jetzt.getTime() - 5 * 60_000) return 'Der Beginn liegt in der Vergangenheit. Für sofort: „Wartung jetzt“.';
	if (p.ab.getTime() > jetzt.getTime() + HOECHSTENS_VORAUS_TAGE * 86400_000)
		return `Höchstens ${HOECHSTENS_VORAUS_TAGE}\u00a0Tage im Voraus.`;
	if (p.bis.getTime() <= p.ab.getTime()) return 'Das Ende muss nach dem Beginn liegen.';
	if (p.bis.getTime() - p.ab.getTime() > HOECHSTENS_DAUER_TAGE * 86400_000)
		return `Eine Wartung dauert höchstens ${HOECHSTENS_DAUER_TAGE}\u00a0Tage.`;
	if (!p.umfang.alle && p.umfang.bereiche.length === 0) return 'Bitte mindestens einen Bereich wählen.';
	return null;
}

/** Passt ein Satz Abgleicher auf diese Labels? Wie in Alertmanager: fehlendes Label = leer, Regex ganz. */
export function passt(abgleicher: Abgleicher[], labels: Record<string, string>): boolean {
	return abgleicher.every((a) => {
		const wert = Object.hasOwn(labels, a.name) ? labels[a.name] : '';
		let treffer: boolean;
		if (a.isRegex) {
			try {
				treffer = new RegExp(`^(?:${a.value})$`).test(wert);
			} catch {
				// Kein gültiger Ausdruck in JavaScript: lieber melden als verschweigen.
				return false;
			}
		} else treffer = wert === a.value;
		return (a.isEqual ?? true) ? treffer : !treffer;
	});
}
