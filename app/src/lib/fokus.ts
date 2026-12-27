/**
 * Der Fokus geht nicht verloren, wenn verschwindet, worauf er liegt.
 *
 * Drückt VoiceOver einen Knopf, legt WebKit ihn darauf. Hakte man so eine Zeile ab und sie ging,
 * lag er auf nichts. WebKit meldet dann die ganze Seite, und VoiceOver beginnt wieder oben. Jetzt
 * bekommt ihn, was nachrückt: die nächste Zeile, sonst die vorige, sonst eine Ebene höher
 * dasselbe, zuletzt die Überschrift.
 *
 * Mit dem Finger merkt man nichts davon: Safari gibt Knöpfen und Verweisen beim Tippen keinen
 * Fokus. Von Textfeldern hält sich das hier fern, sonst ginge die Tastatur auf oder bliebe stehen.
 *
 * Einmal im Layout: `onMount(() => fokus_bewahren())`. Weiß nichts von der App darum herum.
 */

const ALLES = 'a[href], button, input[type="checkbox"], [tabindex]';
/**
 * Was ihn von selbst bekommen darf, auch wenn er dort eben schon lag. Wo der nächste Doppeltipp etwas
 * löschen, stummschalten oder bewegen könnte, lässt die App Knöpfe weg. Dann liegt er auf der Zeile oder
 * der Überschrift, und auf den Knopf kommt nur, wer selbst dorthin geht.
 */
let ziele = ALLES;
/** Eine Zeile, die sich in einem Zug liest (lib/vorlesen.ts). Beim Tabulator bleibt sie außen vor. */
export const NIE_AUF_KNOEPFE = 'a[href], [role="text"]';
/** Dorthin geht er nie von selbst: verdeckte Wischknöpfe (die Zeile klappte auf) und was gerade hinausgleitet. */
const TABU = '.flaeche, [inert], [aria-hidden="true"]';
/** Der Rahmen um den Inhalt rückt nicht nach. */
const RAHMEN = 'nav, header, .leiste';
const TEXTFELD = 'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, select';
/** Bleibt der Fokus in einem davon, geht er auch nur dort verloren. */
const WURZELN = 'dialog, [role="dialog"], [popover], main';

type Stelle = { eltern: Element; davor: Node | null; danach: Node | null };
/** `merkmal`: So sah es aus, als er darauf kam. `gesperrt`: `disabled`, solange etwas läuft. */
type Lage = { wurzel: Element; el: HTMLElement; merkmal: string; gesperrt?: boolean };

const steht = (e: Element) => e.isConnected && !e.closest('[inert]');
const taugt = (e: Element): e is HTMLElement => e.matches(ziele) && !e.closest(TABU) && !e.matches(':disabled') && e.getClientRects().length > 0;

function erstes(n: Node | undefined): HTMLElement | null {
	if (!(n instanceof Element) || n.matches(RAHMEN)) return null;
	return [n, ...n.querySelectorAll(ziele)].find(taugt) ?? null;
}

/** Was an die Stelle nachrückt. */
export function nachfolger({ eltern, davor, danach }: Stelle, wurzel: Element): HTMLElement | null {
	for (;;) {
		for (let n = danach; n; n = n.nextSibling) {
			const ziel = erstes(n);
			if (ziel) return ziel;
		}
		for (let n = davor; n; n = n.previousSibling) {
			// Ist es eine ganze Gruppe, liegt ihre letzte Zeile am nächsten.
			const ziel = erstes((n instanceof Element && [...n.querySelectorAll('li')].at(-1)) || n);
			if (ziel) return ziel;
		}
		if (eltern === wurzel || !eltern.parentElement) return null;
		[davor, danach, eltern] = [eltern.previousSibling, eltern.nextSibling, eltern.parentElement];
	}
}

const entfernt = (akte: MutationRecord[], n: Node) => akte.find((a) => [...a.removedNodes].some((r) => r.contains(n)));

/** Wo stand, was jetzt weg ist oder gerade geht? */
function stelle(el: Element, akte: MutationRecord[]): (Stelle & { weg: Element | null }) | null {
	if (el.isConnected) {
		const weg = el.closest('[inert]');
		return weg?.parentElement ? { eltern: weg.parentElement, davor: weg.previousSibling, danach: weg.nextSibling, weg } : null;
	}
	let akt = entfernt(akte, el);
	for (let i = 0; akt && !akt.target.isConnected && i < akte.length; i++) akt = entfernt(akte, akt.target);
	if (!akt?.target.isConnected) return null;
	/** Der Nachbar kann im selben Zug gegangen sein, dann gilt dessen Nachbar. */
	const nachbar = (seite: 'previousSibling' | 'nextSibling') => {
		let n = akt[seite];
		for (let i = 0; n && n.parentNode !== akt.target && i < akte.length; i++) n = entfernt(akte, n)?.[seite] ?? null;
		return n?.parentNode === akt.target ? n : null;
	};
	return { eltern: akt.target as Element, davor: nachbar('previousSibling'), danach: nachbar('nextSibling'), weg: null };
}

/** Woran man wiedererkennt, was ging und mit „Rückgängig“ neu entsteht. Unterwegs heißt ein Knopf vielleicht anders. */
const merkmal = (e: Element) => [e.tagName, e.getAttribute('href'), e.getAttribute('aria-label') ?? e.textContent?.replace(/\s+/g, ' ').trim()].join('|');

const verloren = () => !document.activeElement || document.activeElement === document.body;

/** Von unten nach oben: die Seite, ein Blatt darüber, noch eins. */
let lagen: Lage[] = [];
let ort = '';
/** Zuletzt gegangen, und wohin der Fokus dafür kam. */
let gegangen: string | null = null;
let gesetzt: HTMLElement | null = null;

function setzen(el: HTMLElement | null | undefined) {
	if (!el) return;
	gesetzt = el;
	if (!el.matches(ALLES)) el.tabIndex = -1;
	el.focus({ preventScroll: true });
}

const ueberschrift = (wurzel: Element) => [...wurzel.querySelectorAll<HTMLElement>('h1, h2')].find((e) => steht(e) && e.getClientRects().length > 0) ?? null;

/** Zurück auf `el`. Darf er dort nicht von selbst liegen, dann auf seine Zeile, sonst auf die Überschrift darüber. */
function setzen_bei(el: HTMLElement) {
	if (el.matches(ziele)) return setzen(el);
	const zeile = el.closest('li');
	setzen((zeile && erstes(zeile)) ?? ueberschrift(el.closest('section') ?? el.closest(WURZELN) ?? document.body) ?? ueberschrift(document.body));
}
/** Eine Ebene tiefer, dorthin, wo er zuletzt war. */
function hinunter() {
	const el = lagen.at(-1)?.el;
	const seite = document.querySelector('main');
	if (el) setzen_bei(el);
	else if (seite) setzen(ueberschrift(seite));
}

function nachsehen(akte: MutationRecord[]) {
	// Auf einer anderen Seite beginnt VoiceOver oben, das richtet SvelteKit.
	if (location.pathname !== ort) lagen = [];
	for (const [i, l] of lagen.entries()) {
		const oben = i === lagen.length - 1;
		const feld = l.el.matches(TEXTFELD);
		if (!l.wurzel.isConnected || (feld && !steht(l.el))) {
			lagen = lagen.slice(0, i);
			// Ein offenes Blatt, das mit seinem Anlass verschwand, schließt sich nicht mehr und gibt ihn nicht zurück.
			if (!l.wurzel.isConnected && lagen.length && verloren()) hinunter();
			return;
		}
		if (feld) continue;
		if (steht(l.el)) {
			if (l.el.matches(':disabled')) l.gesperrt = true;
			// Nur umgehängt, oder eben noch gesperrt: wieder dorthin. Sonst ging jemand mit Absicht.
			else if (l.gesperrt || entfernt(akte, l.el)) {
				l.gesperrt = false;
				if (oben && verloren()) setzen_bei(l.el);
			}
			continue;
		}
		const s = stelle(l.el, akte);
		if (!s) continue;
		// Fährt das ganze Blatt hinaus, gibt es den Fokus beim Schließen selbst zurück. Der Hinweis kann das nicht.
		if (s.weg && (s.weg.contains(l.wurzel) || (s.weg.parentElement === l.wurzel && !l.wurzel.matches('main')))) {
			if (oben && l.wurzel.matches('[popover]')) {
				lagen = lagen.slice(0, i);
				hinunter();
			}
			continue;
		}
		if (i === 0) gegangen = l.merkmal;
		const neu = nachfolger(s, l.wurzel) ?? ueberschrift(l.wurzel);
		if (!neu) continue;
		l.el = neu;
		l.merkmal = merkmal(neu);
		if (oben && (verloren() || !steht(document.activeElement!))) setzen(neu);
	}
}

/**
 * Nach „Rückgängig“: an die Zeile, die eben ging und wieder dasteht. Nicht, wenn man inzwischen
 * woanders liest.
 */
export function fokus_zurueck(): void {
	if (!gegangen || !(verloren() || document.activeElement === gesetzt)) return;
	const wieder = [...document.querySelectorAll<HTMLElement>(`main :is(${ALLES})`)].find((e) => steht(e) && merkmal(e) === gegangen);
	if (wieder) setzen(erstes(wieder.closest('li') ?? wieder));
}

/** `nur`: was ihn von selbst bekommen darf, sonst alles, etwa der Knopf der nächsten Zeile. */
export function fokus_bewahren(nur = ALLES): () => void {
	ziele = nur;
	const wache = new MutationObserver((akte) => {
		nachsehen(akte);
		wachen();
	});
	let wacht = false;
	/** Ohne Fokus gibt es nichts zu bewahren. Mit dem Finger läuft das hier deshalb fast nie. */
	const wachen = () => {
		if (wacht === lagen.length > 0) return;
		wacht = !wacht;
		if (wacht) wache.observe(document.body, { childList: true, subtree: true, attributeFilter: ['inert', 'disabled'] });
		else wache.disconnect();
	};

	const herein = (e: FocusEvent) => {
		const el = e.target as HTMLElement;
		const wurzel = el.closest(WURZELN);
		if (el !== gesetzt) gesetzt = null;
		if (location.pathname !== ort) lagen = [];
		ort = location.pathname;
		if (!wurzel) lagen = [];
		else {
			const i = lagen.findIndex((l) => l.wurzel === wurzel);
			// Aus dem Blatt oder vom Hinweis zurück auf die Seite: Was darüber lag, zählt nicht mehr.
			lagen = [...(i < 0 ? lagen.filter((l) => l.wurzel.isConnected) : lagen.slice(0, i)), { wurzel, el, merkmal: merkmal(el) }];
		}
		wachen();
	};
	/**
	 * Woandershin getippt: Dann soll er auch weg sein. Verschwand sein Element oder ist es gesperrt, bleibt es gemerkt. In einem
	 * Blatt gilt das nur für das Blatt selbst: Auch mit Tab verlässt er es am Ende kurz, und unter ihm wartet noch die Seite.
	 */
	const hinaus = (e: FocusEvent) =>
		queueMicrotask(() => {
			nachsehen(wache.takeRecords());
			const el = lagen.at(-1)?.el;
			if (el && el === e.target && verloren() && steht(el) && !el.matches(':disabled')) lagen = lagen.slice(0, -1);
			wachen();
		});
	/** Meist gibt der Browser den Fokus an den Knopf zurück, der das Blatt öffnete. Es sei denn, der ging inzwischen. */
	const zu = (e: Event) => {
		const i = lagen.findIndex((l) => l.wurzel === e.target);
		if (i >= 0) lagen = lagen.slice(0, i);
		setTimeout(() => lagen.length && verloren() && hinunter());
	};

	document.addEventListener('focusin', herein);
	document.addEventListener('focusout', hinaus);
	document.addEventListener('close', zu, true);
	return () => {
		wache.disconnect();
		lagen = [];
		document.removeEventListener('focusin', herein);
		document.removeEventListener('focusout', hinaus);
		document.removeEventListener('close', zu, true);
	};
}
