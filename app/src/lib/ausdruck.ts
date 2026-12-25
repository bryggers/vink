/**
 * Aus dem Ausdruck einer vmalert-Regel den Messwert und die Schwelle
 * herauslösen, für die Verlaufskurve.
 *
 * Eine Regel feuert, solange ihr Ausdruck Werte liefert. Meist ist das
 * ein Vergleich mit einer Zahl: `messwert > 90`. Für die Kurve zählt die
 * linke Seite (der Messwert über die Zeit), die Zahl ist die Schwelle.
 *
 * Zwei Fälle:
 * 1. Der Vergleich steht ganz außen: `a > 90`, `(a / b) * 100 >= 85`.
 * 2. Er steckt genau einmal tiefer drin, wie bei „Funkgerät stumm“:
 *    `round((lag(x[30d]) > 172800) * on(...) group_left(...) info, 60)`.
 *    Dann wird nur „> 172800“ herausgenommen, der Rest bleibt stehen.
 *
 * Alles andere (mehrere Vergleiche, `and`/`or`/`unless`, `bool`, keine Zahl
 * rechts) liefert den ganzen Ausdruck ohne Schwelle: Die Kurve zeigt dann
 * nur, wann und mit welchem Wert der Alarm feuerte.
 *
 * Reine Funktionen ohne Netz, getestet in tests/ausdruck.test.ts.
 */

export type Vergleich = '>' | '<' | '>=' | '<=' | '==' | '!=';

export type Zerlegt = {
	/** Was abgefragt wird. */
	wert: string;
	/** Die Schwelle, wenn sich eine findet. */
	schwelle: number | null;
	vergleich: Vergleich | null;
};

type Fund = { start: number; ende: number; op: Vergleich; tiefe: number; zahl: number | null; zahl_ende: number };

const ZAHL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i;

/**
 * Alle Vergleichsoperatoren außerhalb von Zeichenketten, Label-Klammern
 * `{…}` und Zeitbereichen `[…]`, mit Klammertiefe und – wenn rechts davon
 * direkt eine Zahl steht – dieser Zahl.
 */
function vergleiche(s: string): { funde: Fund[]; mengen_ops: boolean; bool: boolean } {
	const funde: Fund[] = [];
	let tiefe = 0;
	let mengen_ops = false;
	let bool = false;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '"' || c === "'" || c === '`') {
			const ende = s.indexOf(c, i + 1);
			i = ende < 0 ? s.length : ende;
			continue;
		}
		if (c === '{' || c === '[') {
			const zu = c === '{' ? '}' : ']';
			let j = i + 1;
			while (j < s.length && s[j] !== zu) {
				if (s[j] === '"' || s[j] === "'") {
					const e = s.indexOf(s[j], j + 1);
					j = e < 0 ? s.length : e;
				}
				j++;
			}
			i = j;
			continue;
		}
		if (c === '(') {
			tiefe++;
			continue;
		}
		if (c === ')') {
			tiefe--;
			continue;
		}
		// Wörter: and/or/unless/bool – nur als ganze Wörter.
		if (/[a-z_]/i.test(c) && (i === 0 || !/[a-z0-9_:]/i.test(s[i - 1]))) {
			const wort = /^[a-z_][a-z0-9_:]*/i.exec(s.slice(i))![0];
			const klein = wort.toLowerCase();
			if (klein === 'and' || klein === 'or' || klein === 'unless') mengen_ops = true;
			if (klein === 'bool') bool = true;
			i += wort.length - 1;
			continue;
		}
		let op: Vergleich | null = null;
		const zwei = s.slice(i, i + 2);
		if (zwei === '>=' || zwei === '<=' || zwei === '==' || zwei === '!=') op = zwei as Vergleich;
		else if (c === '>' || c === '<') op = c;
		if (!op) continue;
		const nach = i + op.length;
		const rest = s.slice(nach);
		const leer = /^\s*/.exec(rest)![0].length;
		const m = ZAHL.exec(rest.slice(leer));
		let zahl: number | null = null;
		let zahl_ende = nach;
		if (m) {
			const hinter = rest.slice(leer + m[0].length);
			// Eine Zahl, kein Anfang eines Namens oder Ausdrucks wie `1h` oder `2 * x`.
			if (!/^[a-z0-9_.]/i.test(hinter) && !/^\s*[*/+%^-]/.test(hinter)) {
				zahl = Number(m[0]);
				zahl_ende = nach + leer + m[0].length;
			}
		}
		funde.push({ start: i, ende: nach, op, tiefe, zahl, zahl_ende });
		i = nach - 1;
	}
	return { funde, mengen_ops, bool };
}

export function zerlegen(ausdruck: string): Zerlegt {
	const s = ausdruck.trim();
	const ganz: Zerlegt = { wert: s, schwelle: null, vergleich: null };
	const { funde, mengen_ops, bool } = vergleiche(s);
	if (mengen_ops || bool || funde.length !== 1) return ganz;
	const f = funde[0];
	if (f.zahl === null || !Number.isFinite(f.zahl)) return ganz;
	const wert = (s.slice(0, f.start) + s.slice(f.zahl_ende)).replace(/\s+\)/g, ')').trim();
	if (!wert) return ganz;
	return { wert: ohne_aeussere_klammern(wert), schwelle: f.zahl, vergleich: f.op };
}

/**
 * Derselbe Ausdruck mit einer anderen Schwelle („Schwelle
 * ausprobieren“). Nur, wo `zerlegen` eine Schwelle findet; sonst `null`.
 * Ersetzt wird genau die Zahl hinter dem einen Vergleich.
 */
export function mit_schwelle(ausdruck: string, neu: number): string | null {
	if (!Number.isFinite(neu)) return null;
	const s = ausdruck.trim();
	const { funde, mengen_ops, bool } = vergleiche(s);
	if (mengen_ops || bool || funde.length !== 1) return null;
	const f = funde[0];
	if (f.zahl === null || !Number.isFinite(f.zahl)) return null;
	return `${s.slice(0, f.ende)} ${neu}${s.slice(f.zahl_ende)}`;
}

/** `(a + b)` → `a + b`, aber `(a) * (b)` bleibt. */
function ohne_aeussere_klammern(s: string): string {
	let t = s.trim();
	while (t.startsWith('(') && t.endsWith(')')) {
		let tiefe = 0;
		let schliesst_am_ende = true;
		for (let i = 0; i < t.length; i++) {
			if (t[i] === '(') tiefe++;
			else if (t[i] === ')') tiefe--;
			if (tiefe === 0 && i < t.length - 1) {
				schliesst_am_ende = false;
				break;
			}
		}
		if (!schliesst_am_ende) break;
		t = t.slice(1, -1).trim();
	}
	return t;
}

/**
 * Wie die Werte zu lesen sind, aus der Beschreibung der Regel geraten:
 * vmalert-Vorlagen sagen mit `humanizeDuration` & Co., was `$value` ist.
 */
export type Wertart = 'dauer' | 'anteil' | 'bytes' | 'prozent' | 'zahl';

export function wertart(vorlagen: string[]): Wertart {
	const t = vorlagen.join(' ');
	if (/humanizeDuration/.test(t)) return 'dauer';
	if (/humanizePercentage/.test(t)) return 'anteil';
	if (/humanize1024/.test(t)) return 'bytes';
	if (/\$value[^}]*}}\s*%|\.Value[^}]*}}\s*%|\{\{\s*\$value[^}]*\}\}\s*(?:%|Prozent)/.test(t)) return 'prozent';
	return 'zahl';
}

/**
 * Die Einheit, die die Beschreibung hinter `$value` schreibt, kurz:
 * `{{ $value | printf "%.0f" }} °C` → `°C`, `… }} Stunden` → `Std.`.
 * Bei `humanize1024` die Grundeinheit (`B`, `B/s`, `bit/s`).
 */
const EINHEITEN: [RegExp, string][] = [
	[/^°C/, '°C'],
	[/^Grad\b/, '°C'],
	[/^Tagen?\b/, 'Tg.'],
	[/^Stunden\b/, 'Std.'],
	[/^W\b/, 'W'],
	[/^bit\/s/, 'bit/s'],
	[/^B\/s/, 'B/s'],
	[/^B\b/, 'B']
];

export function einheit(vorlagen: string[]): string {
	for (const v of vorlagen) {
		const m = /\{\{\s*\$value[^}]*\}\}\s?(\S+)/.exec(v);
		if (!m) continue;
		for (const [muster, e] of EINHEITEN) if (muster.test(m[1])) return e;
	}
	return '';
}

const zahl_de = (v: number, stellen: number) =>
	v.toLocaleString('de-DE', { maximumFractionDigits: stellen, minimumFractionDigits: 0 });

/** Ein Wert für Achse und Anzeige, kurz. */
export function wert_text(v: number, art: Wertart, einheit = ''): string {
	if (!Number.isFinite(v)) return '–';
	switch (art) {
		case 'dauer': {
			const a = Math.abs(v);
			if (a >= 86400 * 2) return `${zahl_de(v / 86400, 1)}\u00a0Tg.`;
			if (a >= 3600) return `${zahl_de(v / 3600, a >= 36000 ? 0 : 1)}\u00a0Std.`;
			if (a >= 60) return `${zahl_de(v / 60, 0)}\u00a0Min.`;
			return `${zahl_de(v, 0)}\u00a0Sek.`;
		}
		case 'anteil':
			return `${zahl_de(v * 100, Math.abs(v) < 0.1 ? 1 : 0)}\u00a0%`;
		case 'prozent':
			return `${zahl_de(v, Math.abs(v) < 10 ? 1 : 0)}\u00a0%`;
		case 'bytes': {
			const grund = einheit || 'B';
			const e = ['', 'Ki', 'Mi', 'Gi', 'Ti'].map((p) => p + grund);
			let x = v;
			let i = 0;
			while (Math.abs(x) >= 1024 && i < e.length - 1) {
				x /= 1024;
				i++;
			}
			return `${zahl_de(x, Math.abs(x) < 10 ? 1 : 0)}\u00a0${e[i]}`;
		}
		default: {
			const a = Math.abs(v);
			const dazu = einheit ? `\u00a0${einheit}` : '';
			if (a >= 1e6) return `${zahl_de(v / 1e6, 1)}\u00a0Mio.${dazu}`;
			if (a >= 1e4) return `${zahl_de(v / 1e3, 0)}\u00a0Tsd.${dazu}`;
			return zahl_de(v, a < 1 ? 3 : a < 10 ? 2 : a < 100 ? 1 : 0) + dazu;
		}
	}
}

/**
 * Aus den Serien, die eine Abfrage liefert, die zum Alarm: alle Labels,
 * die beide haben, müssen gleich sein. Gewinnt die Serie mit den meisten
 * gemeinsamen Labels. Liefert die Abfrage nur eine Serie, ist es die.
 */
export function passende_serie<T extends { metric: Record<string, string> }>(
	serien: T[],
	alarm: Record<string, string>
): T | null {
	if (serien.length === 0) return null;
	let beste: T | null = null;
	let beste_zahl = -1;
	for (const s of serien) {
		let gemeinsam = 0;
		let passt = true;
		for (const [k, v] of Object.entries(s.metric)) {
			if (k === '__name__' || !(k in alarm)) continue;
			if (alarm[k] !== v) {
				passt = false;
				break;
			}
			gemeinsam++;
		}
		if (passt && gemeinsam > beste_zahl) {
			beste = s;
			beste_zahl = gemeinsam;
		}
	}
	if (beste && beste_zahl === 0 && serien.length > 1) return null;
	return beste;
}
