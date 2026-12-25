/**
 * Sagt etwas an, das man sonst nur sieht. Zu sehen ist davon nichts.
 *
 * Für alles, was neu ins Bild kommt: WebKit liest einen Statusbereich nur vor, wenn er schon
 * da war, bevor sich sein Text ändert, und denselben Text kein zweites Mal. `{#if …}<p
 * role="status">` bleibt deshalb stumm, nur `role="alert"` spricht beim Erscheinen. Ändert sich
 * bloß das Wort in einem Knopf, der stehen bleibt („Entfernen“ wird „Wirklich entfernen?“),
 * genügt `aria-live="polite"` am Knopf.
 *
 * Was hinter einem offenen Blatt liegt, gibt es für die Vorlesestimme nicht (`showModal()`).
 * Deshalb spricht immer das oberste Blatt. Weiß nichts von der App darum herum.
 */

/** In Safari 27. Ohne es liest ein versteckter Statusbereich vor, den sich die Ansage dort anlegt, wo sie spricht. */
type Ansagend = HTMLElement & { ariaNotify?: (text: string, wie?: { priority: string; interrupt: string }) => void };

/** Als Funktion gefragt, sobald die Stimme dran ist: Bis dahin stimmt es vielleicht nicht mehr. Leer heißt, doch nichts zu sagen. */
type Text = string | (() => string | null | undefined | false);
type Wartend = { text: Text; dringend: boolean };

/**
 * Erst rückt der Fokus nach (lib/fokus.ts), dann die Ansage: Andersherum läse VoiceOver gleich die
 * neue Zeile und schnitte sie ab. Und erst angelegt oder geleert, dann beschrieben: Sonst hält
 * WebKit den Text für einen, der schon dastand.
 */
const PAUSE_MS = 120;
/** So oft wartet sie noch einmal, falls der Fokus gleich springt. */
const GEDULD = 10;
/** Danach ist der Platz wieder leer, sonst fände VoiceOver ihn beim Blättern als eigene Zeile. */
const STEHT_MS = 5000;

/** Ein Blatt geht gerade zu, oder die Zeile, auf der er liegt, ist noch unterwegs und geht vielleicht. */
const springt_gleich = () => document.querySelector('dialog[open] > [inert]') || document.activeElement?.closest('[aria-busy="true"]');

/** Das oberste offene Blatt, sonst die Seite. Am Element statt am Dokument, dann weiß die Stimme auch, dass es Deutsch ist. */
const wer_spricht = (): Ansagend => document.activeElement?.closest<HTMLElement>('dialog:modal') ?? [...document.querySelectorAll<HTMLElement>('dialog:modal')].at(-1) ?? document.body;

/** Der Platz im Blatt oder auf der Seite, leer. */
function geleert(wo: HTMLElement): HTMLElement {
	let p = wo.querySelector<HTMLElement>(':scope > .ansage');
	if (!p) {
		p = document.createElement('p');
		p.className = 'ansage nur-vorlesen';
		p.setAttribute('role', 'status');
		wo.append(p);
	}
	p.replaceChildren();
	return p;
}

let wartend: Wartend[] = [];
let platz: HTMLElement | undefined;
let leeren: ReturnType<typeof setTimeout> | undefined;

/** `dringend` schneidet ab, was gerade vorgelesen wird, auch mitten im Satz. */
export function ansagen(text: Text, { dringend = false } = {}): void {
	// Auf dem Server und in den Tests hört niemand zu.
	if (typeof document === 'undefined') return;
	// Zwei kurz nacheinander kommen zusammen an, sonst verschluckte die zweite die erste.
	wartend.push({ text, dringend });
	if (wartend.length > 1) return;
	clearTimeout(leeren);
	const wo = wer_spricht();
	if (!wo.ariaNotify) platz = geleert(wo);
	setTimeout(sagen, PAUSE_MS, GEDULD);
}

function sagen(geduld: number) {
	if (geduld && springt_gleich()) return void setTimeout(sagen, PAUSE_MS, geduld - 1);
	const wo = wer_spricht();
	// Inzwischen ging ein Blatt auf oder zu: Dort muss der Platz auch erst einen Augenblick dastehen.
	if (geduld && !wo.ariaNotify && platz?.parentElement !== wo) {
		platz = geleert(wo);
		return void setTimeout(sagen, PAUSE_MS, 0);
	}
	const dran = wartend.map(({ text, dringend }) => ({ text: typeof text === 'function' ? text() : text, dringend })).filter((w) => w.text);
	wartend = [];
	if (!dran.length) return;
	const dringend = dran.some((w) => w.dringend);
	// Sagen zwei dasselbe, genügt es einmal.
	const text = [...new Set([...dran.filter((w) => w.dringend), ...dran.filter((w) => !w.dringend)].map((w) => w.text))].join(' ');
	if (wo.ariaNotify) return dringend ? wo.ariaNotify(text, { priority: 'high', interrupt: 'all' }) : wo.ariaNotify(text);
	const hier = (platz ??= geleert(wo));
	hier.setAttribute('aria-live', dringend ? 'assertive' : 'polite');
	hier.replaceChildren(text);
	leeren = setTimeout(() => hier.replaceChildren(), STEHT_MS);
}
