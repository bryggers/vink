/**
 * Zeiten so, wie man sie liest: „seit 2 Std. 13 Min.“, „vor 5 Min.“,
 * „Heute“, „Gestern“, „Mo., 15. Dez.“. Immer in der eingestellten Zone
 * (`TZ`), auch wenn der Laptop gerade woanders steht: „03:12“ soll auf
 * jedem Gerät dieselbe Nacht meinen.
 */
import { TZ } from '$app/env/public';
import { schlicht } from './umbruch';

const ZONE = TZ || 'Europe/Berlin';

const uhr = new Intl.DateTimeFormat('de-DE', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' });
const tag_kurz = new Intl.DateTimeFormat('de-DE', {
	timeZone: ZONE,
	weekday: 'short',
	day: 'numeric',
	month: 'short'
});
const tag_lang = new Intl.DateTimeFormat('de-DE', {
	timeZone: ZONE,
	weekday: 'long',
	day: 'numeric',
	month: 'long',
	year: 'numeric'
});
const tag_jahr = new Intl.DateTimeFormat('de-DE', { timeZone: ZONE, day: 'numeric', month: 'short', year: 'numeric' });
const stunde_fmt = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', hourCycle: 'h23' });
const schluessel = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

export const als_datum = (d: Date | string) => (typeof d === 'string' ? new Date(d) : d);

export function uhrzeit(d: Date | string): string {
	return uhr.format(als_datum(d));
}

/** JJJJ-MM-TT in der eingestellten Zone, zum Gruppieren nach Tagen. */
export function tag_schluessel(d: Date | string): string {
	return schluessel.format(als_datum(d));
}

/** So viele Kalendertage nach `tag` (JJJJ-MM-TT). Nicht mal 24 Stunden: Zweimal im Jahr hat ein Tag 23 oder 25. */
const tage_weiter = (tag: string, n: number) => new Date(Date.parse(`${tag}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** „Heute“, „Gestern“ oder „Mo., 15. Dez.“ */
export function tag_name(d: Date | string, jetzt = new Date()): string {
	const k = tag_schluessel(d);
	const heute = tag_schluessel(jetzt);
	if (k === heute) return 'Heute';
	if (k === tage_weiter(heute, -1)) return 'Gestern';
	return tag_kurz.format(als_datum(d));
}

export function tag_ausgeschrieben(d: Date | string): string {
	return tag_lang.format(als_datum(d));
}

/** „3. Nov. 2025“, neben einem Namen in einer Zeile. */
export function tag_mit_jahr(d: Date | string): string {
	return tag_jahr.format(als_datum(d));
}

/** Zeitpunkt kurz: „14:32“ heute, sonst „Gestern, 14:32“ oder „Mo., 15. Dez., 14:32“. */
export function zeitpunkt(d: Date | string, jetzt = new Date()): string {
	const t = tag_name(d, jetzt);
	return t === 'Heute' ? uhrzeit(d) : `${t}, ${uhrzeit(d)}`;
}

/**
 * Von wann bis wann: „10:05 bis 10:20“, an einem anderen Tag „Mo., 15. Dez., 10:05 bis 10:20“, und was keine
 * Minute dauerte, nur „10:05“. Nie „Gestern“: Das steht in einer Mitteilung, und die liest vielleicht erst
 * morgen jemand.
 */
export function zeitraum(von: Date | string, bis: Date | string, jetzt = new Date()): string {
	const genau = (d: Date | string) => (tag_schluessel(d) === tag_schluessel(jetzt) ? uhrzeit(d) : `${tag_kurz.format(als_datum(d))}, ${uhrzeit(d)}`);
	if (tag_schluessel(von) !== tag_schluessel(bis)) return `${genau(von)} bis ${genau(bis)}`;
	return uhrzeit(von) === uhrzeit(bis) ? genau(von) : `${genau(von)} bis ${uhrzeit(bis)}`;
}

/** Dauer in Worten, grob: „45 Sek.“, „12 Min.“, „2 Std. 13 Min.“, „3 Tg. 4 Std.“ Mit geschützten Leerzeichen (lib/umbruch.ts), also für den Schirm. */
export function dauer(ms: number): string {
	const s = Math.max(0, Math.round(ms / 1000));
	if (s < 60) return `${s}\u00a0Sek.`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}\u00a0Min.`;
	const h = Math.floor(m / 60);
	if (h < 24) return m % 60 ? `${h}\u00a0Std. ${m % 60}\u00a0Min.` : `${h}\u00a0Std.`;
	const t = Math.floor(h / 24);
	return h % 24 ? `${t}\u00a0Tg. ${h % 24}\u00a0Std.` : `${t}\u00a0Tg.`;
}

const EINHEITEN: Record<string, [eine: string, viele: string]> = { Sek: ['Sekunde', 'Sekunden'], Min: ['Minute', 'Minuten'], Std: ['Stunde', 'Stunden'], Tg: ['Tag', 'Tage'] };
const WOCHENTAGE: Record<string, string> = { Mo: 'Montag', Di: 'Dienstag', Mi: 'Mittwoch', Do: 'Donnerstag', Fr: 'Freitag', Sa: 'Samstag', So: 'Sonntag' };
const MONATE: Record<string, string> = { Jan: 'Januar', Feb: 'Februar', Apr: 'April', Aug: 'August', Sept: 'September', Okt: 'Oktober', Nov: 'November', Dez: 'Dezember' };

/**
 * Derselbe Text für die Vorlesestimme. „9 Min.“ läse sie als „neun Min“, „3 Tg.“ als „drei T G“ und
 * „Mo., 15. Dez.“ auch nicht besser. Auf dem Schirm steht weiter die kurze Fassung (components/Kurz.svelte).
 */
export function ausgeschrieben(text: string): string {
	return schlicht(text)
		.replace(/(\b(?:seit|vor|in) )?(\d+(?:,\d+)?) (Sek|Min|Std|Tg)\./gi, (_, davor: string = '', n: string, kurz: string) => {
			const [eine, viele] = EINHEITEN[kurz[0].toUpperCase() + kurz.slice(1).toLowerCase()];
			return `${davor}${n} ${n === '1' ? eine : davor && viele === 'Tage' ? 'Tagen' : viele}`;
		})
		// Safari schreibt „Mo. 15. Dez.“, Node und Chrome „Mo., 15. Dez.“.
		.replace(/\b(Mo|Di|Mi|Do|Fr|Sa|So)\.,? (?=\d)/g, (_, tag: string) => `${WOCHENTAGE[tag]}, `)
		.replace(/(\d\.) (Jan|Feb|Apr|Aug|Sept|Okt|Nov|Dez)\./g, (_, tag: string, monat: string) => `${tag} ${MONATE[monat]}`);
}

/** „vor 5 Min.“, „gerade eben“ */
export function vor(d: Date | string, jetzt = new Date()): string {
	const ms = jetzt.getTime() - als_datum(d).getTime();
	if (ms < 45_000) return 'gerade eben';
	return `vor ${dauer(ms)}`;
}

const wand = new Intl.DateTimeFormat('en-CA', {
	timeZone: ZONE,
	hourCycle: 'h23',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	second: '2-digit'
});

/** Wie weit die Zone zu diesem Zeitpunkt vor UTC liegt, in Millisekunden. */
function versatz(t: number): number {
	const w: Record<string, string> = {};
	for (const x of wand.formatToParts(new Date(t))) w[x.type] = x.value;
	return Date.UTC(+w.year, +w.month - 1, +w.day, +w.hour, +w.minute, +w.second) - Math.floor(t / 1000) * 1000;
}

/** „JJJJ-MM-TT“ und Stunde, wie die Uhr an der Wand sie zeigt, als Zeitpunkt. */
function wanduhr(tag: string, stunde: number): Date {
	const utc = Date.parse(`${tag}T${String(stunde).padStart(2, '0')}:00:00Z`);
	// Zweimal: Um die Zeitumstellung gilt am geratenen Zeitpunkt noch der andere Versatz.
	const geraten = utc - versatz(utc);
	return new Date(utc - versatz(geraten));
}

/** Nächster Zeitpunkt „Stunde:00“, frühestens in einer Stunde (für „Bis morgen früh“). */
export function naechste_stunde(stunde: number, jetzt = new Date()): Date {
	const heute = tag_schluessel(jetzt);
	for (let tage = 0; tage <= 2; tage++) {
		const d = wanduhr(tage_weiter(heute, tage), stunde);
		if (d.getTime() > jetzt.getTime() + 3600_000) return d;
	}
	return new Date(jetzt.getTime() + 12 * 3600_000);
}

/** Die volle Stunde, 0–23. */
export function stunde_jetzt(jetzt = new Date()): number {
	return Number(stunde_fmt.formatToParts(jetzt).find((t) => t.type === 'hour')?.value ?? 12);
}

/**
 * Liegt die Stunde in der Nachtruhe von `von` bis `bis` (volle Stunden)?
 * Über Mitternacht (22 bis 7) wie am Tag (13 bis 15). Gleich = aus.
 */
export function in_ruhe(von: number | null, bis: number | null, jetzt = new Date()): boolean {
	if (von === null || bis === null || von === bis) return false;
	const h = stunde_jetzt(jetzt);
	return von < bis ? h >= von && h < bis : h >= von || h < bis;
}

/** „Guten Morgen“ … „Gute Nacht“, nach der Uhrzeit. */
export function gruss(jetzt = new Date()): string {
	const h = stunde_jetzt(jetzt);
	if (h >= 5 && h < 11) return 'Guten Morgen';
	if (h >= 11 && h < 17) return 'Hallo';
	if (h >= 17 && h < 22) return 'Guten Abend';
	return 'Gute Nacht';
}

/** Ganze Tage, grob: „heute“, „gestern“, „seit 3 Tagen“ – für die Ruhe-Serie. */
export function tage_seit(d: Date | string, jetzt = new Date()): number {
	const tag = (x: Date) => new Date(`${tag_schluessel(x)}T12:00:00Z`).getTime();
	return Math.round((tag(jetzt) - tag(als_datum(d))) / 86400_000);
}
