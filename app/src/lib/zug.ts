/**
 * Ein Zug mit dem Finger, für Blätter, Zeilen und das Herunterziehen dieselbe Regel:
 *
 * - **Nur ein Finger.** Setzt ein zweiter auf, übernimmt das System, dreht jemand das Gerät, klappt die
 *   Tastatur auf oder kommt eine andere App nach vorn, ist der Zug vorbei, und nichts löst aus.
 * - **Die Richtung entscheidet sich einmal**, nach zehn Pixeln wie bei UIPanGestureRecognizer. Die zählen
 *   nicht mit: Das Element beginnt dort, wo der Finger dann ist, sonst spränge es beim Griff.
 * - **Escape und die rechte Maustaste brechen ab**, wo `abbrechbar` steht, wie überall am Mac. Beim Blatt nicht: Dort heißt Escape schließen.
 * - **Tempo aus den letzten 80 ms.** Wer stehen bleibt und dann loslässt, hat keins.
 * - **Danach kommt kein Klick durch.**
 *
 * Getestet mit nachgemachten Zeigern (tests/zug.test.ts).
 */

/** Ab so vielen Pixeln ist es ein Zug und kein Tipp. */
export const SCHWELLE = 10;
/** So lange zurück zählt, wie schnell der Finger war. */
const FENSTER = 80;
/** Zwischen der letzten Bewegung und dem Loslassen vergeht immer etwas. Erst länger heißt, er stand. */
const STILL = 24;
/** Ab hier sagt das Blatt Safari, dass es nicht scrollen soll. Safari entscheidet nach etwa zehn, danach ist es zu spät. */
const VORAB = 2;

export type Richtung = 1 | -1;

export type Zugregeln = {
	achse: 'x' | 'y';
	abbrechbar?: boolean;
	/**
	 * Ein Finger setzt auf. `null`: Er gehört uns nicht. Sonst, ab wie vielen Pixeln es ein Zug ist, und ob an
	 * dieser Stelle auch jemand anders ziehen darf (`allein: true`: nein, dann stört eine Schräge nicht).
	 */
	aufgesetzt: (e: PointerEvent) => { schwelle?: number; allein?: boolean } | null;
	/** Dürfen wir in diese Richtung? +1 ist nach unten oder rechts. Nur antworten, nichts tun. */
	unserer: (richtung: Richtung) => boolean;
	/** Ab jetzt folgt das Element. */
	greift: () => void;
	/** Weg seit dem Griff. */
	bewegt: (weg: number) => void;
	/** Losgelassen, mit Tempo in px/ms. */
	los: (weg: number, tempo: number) => void;
	/** Kein Zug geworden (`getippt`) oder abgebrochen. Nichts löst aus. */
	nichts: (getippt: boolean) => void;
};

/** Ein Finger gehört immer nur einem: Wischt er eine Zeile, zieht er nicht auch noch die Seite herunter. */
let vergeben: object | null = null;

const dialoge = () => document.querySelectorAll('dialog[open]').length;

/**
 * Liegt unter dem Finger etwas, das selbst gezogen wird? Ein Feld, eine Leuchte auf dem Plan
 * (`touch-action: none`) oder ein Bereich, der noch zurückscrollen kann. Gesucht wird bis `bis`.
 * Beim Griff noch einmal fragen: Ein Regler, der erst nach kurzem Halten greift, zeigt es auch erst dann.
 */
export function gehoert_anderem(ziel: EventTarget | null, bis: Element | null): boolean {
	if (!(ziel instanceof Element)) return false;
	if (ziel.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
	for (let el: Element | null = ziel; el && el !== bis && el !== document.body; el = el.parentElement) {
		const stil = getComputedStyle(el);
		if (stil.touchAction === 'none' || (el.scrollTop > 0 && /auto|scroll/.test(stil.overflowY))) return true;
	}
	return false;
}

/** Der Klick, der nach einem Zug noch kommt, meint nichts mehr. Der nächste Tipp ist wieder einer. */
export function klick_schlucken() {
	const klick = (e: Event) => {
		e.preventDefault();
		e.stopImmediatePropagation();
		vorbei();
	};
	const vorbei = () => {
		clearTimeout(uhr);
		window.removeEventListener('click', klick, true);
		window.removeEventListener('pointerdown', vorbei, true);
	};
	const uhr = setTimeout(vorbei, 400);
	window.addEventListener('click', klick, true);
	window.addEventListener('pointerdown', vorbei, true);
}

/** Mitten im Ziehen abgebrochen: Losgelassen wird erst noch, und auch der Klick danach meint nichts. */
export function loslassen_schlucken() {
	const los = () => {
		weg();
		klick_schlucken();
	};
	/** Kam es nie an, etwa weil der Browser sein Menü öffnete, gilt der nächste Klick wieder. */
	const weg = () => {
		window.removeEventListener('pointerup', los, true);
		window.removeEventListener('pointerdown', weg, true);
	};
	klick_schlucken();
	window.addEventListener('pointerup', los, true);
	window.addEventListener('pointerdown', weg, true);
}

/**
 * Hängt den Zug an `knoten` und gibt das Aufräumen zurück. Bewegung und Loslassen kommen am Fenster an: Verschwindet
 * das Element unter dem Finger, bliebe sonst alles halb gezogen stehen.
 *
 * `sperrt`: Hier würde auch Safari scrollen, und das geht nur mit einem `touchmove`, der nicht passiv ist, zu
 * verhindern. Vor dem wartet jedes Scrollen auf uns, deshalb hängt er nur da, solange `kante` stimmt (der Inhalt
 * steht oben), und verhindert nur, was wirklich uns gehört.
 */
export function zug(knoten: HTMLElement, r: Zugregeln, sperrt?: { knoten: HTMLElement; rollt?: EventTarget; kante?: () => boolean; vorab?: boolean }): () => void {
	const ich = {};
	let finger: number | null = null;
	let gegriffen = false;
	let x0 = 0;
	let y0 = 0;
	let griff = 0;
	let schwelle = SCHWELLE;
	let allein = false;
	let darueber = 0;
	let breite = 0;
	let hoehe = 0;
	let proben: { t: number; p: number }[] = [];

	const auf_achse = (e: { clientX: number; clientY: number }) => (r.achse === 'x' ? e.clientX : e.clientY);

	function merken(e: PointerEvent) {
		// Ruckelt die Seite, kommt nur jede fünfte Bewegung an. Die anderen stehen hier.
		const alle = e.getCoalescedEvents?.() ?? [];
		for (const p of alle.length ? alle : [e]) proben.push({ t: p.timeStamp, p: auf_achse(p) });
		while (proben.length > 2 && proben[1].t < e.timeStamp - FENSTER) proben.shift();
	}

	function tempo(t: number): number {
		const letzte = proben[proben.length - 1];
		if (!letzte || t - letzte.t > FENSTER) return 0;
		while (proben.length > 2 && proben[1].t <= t - FENSTER) proben.shift();
		// Ruhte er davor, begann die Bewegung nicht schon mit der letzten Probe, sondern erst im Fenster.
		const dauer = (t - letzte.t > STILL ? t : letzte.t) - Math.max(proben[0].t, t - FENSTER);
		return dauer > 0 ? (letzte.p - proben[0].p) / dauer : 0;
	}

	function runter(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0) return;
		// Das Loslassen von vorhin kam nie an, etwa weil ein Hinweis des Systems dazwischenkam. Hier nicht, und auch bei niemand anderem.
		if (finger !== null) nichts(false, true);
		vergeben = null;
		const antwort = r.aufgesetzt(e);
		if (!antwort) return;
		finger = e.pointerId;
		gegriffen = false;
		x0 = e.clientX;
		y0 = e.clientY;
		schwelle = antwort.schwelle ?? SCHWELLE;
		allein = antwort.allein ?? false;
		darueber = dialoge();
		breite = window.innerWidth;
		hoehe = sichthoehe();
		proben = [{ t: e.timeStamp, p: auf_achse(e) }];
		window.addEventListener('pointermove', weiter);
		window.addEventListener('pointerup', hoch);
		window.addEventListener('pointercancel', abgebrochen);
		window.addEventListener('pointerdown', zweiter, true);
		window.addEventListener('dragstart', kein_ziehen, true);
		if (r.abbrechbar) {
			window.addEventListener('keydown', escape, true);
			window.addEventListener('contextmenu', menue, true);
		}
		window.addEventListener('blur', weg);
		window.addEventListener('visibilitychange', weg);
		window.addEventListener('resize', gedreht);
		window.visualViewport?.addEventListener('resize', gedreht);
	}

	function weiter(e: PointerEvent) {
		if (e.pointerId !== finger) return;
		merken(e);
		if (gegriffen) return r.bewegt(auf_achse(e) - griff);
		// Er wischt schon etwas anderes, oder ein langer Druck hat ein Menü geöffnet, dann gehört er dem.
		if ((vergeben && vergeben !== ich) || dialoge() > darueber) return nichts(false);
		const [l, q] = abstand(e);
		if (!allein && q >= SCHWELLE && q > Math.abs(l)) return nichts(false);
		if (Math.abs(l) < schwelle || (!allein && Math.abs(l) <= q)) return;
		if (!r.unserer(l > 0 ? 1 : -1)) return nichts(false);
		gegriffen = true;
		vergeben = ich;
		griff = auf_achse(e);
		try {
			knoten.setPointerCapture(e.pointerId);
		} catch {
			// Nur für die Maus am Fensterrand.
		}
		r.greift();
	}

	/** Weg auf unserer Achse, mit Vorzeichen, und quer dazu. */
	function abstand(e: { clientX: number; clientY: number }): [number, number] {
		const [dx, dy] = [e.clientX - x0, e.clientY - y0];
		return r.achse === 'x' ? [dx, Math.abs(dy)] : [dy, Math.abs(dx)];
	}

	function hoch(e: PointerEvent) {
		if (e.pointerId !== finger) return;
		if (!gegriffen) return nichts(true);
		// Die Zeile gleitet gerade hinaus (Svelte setzt sie dann auf `inert`): Es gibt sie schon nicht mehr.
		if (!knoten.isConnected || knoten.parentElement?.closest('[inert]')) return nichts(false);
		const v = tempo(e.timeStamp);
		const weg = auf_achse(e) - griff;
		loesen();
		klick_schlucken();
		r.los(weg, v);
	}

	function abgebrochen(e: PointerEvent) {
		if (e.pointerId === finger) nichts(false);
	}
	/** Ein zweiter Finger. Oder der erste eines neuen Tipps, und das Loslassen von vorhin ging verloren: Dessen Klick gilt. */
	const zweiter = (e: PointerEvent) => nichts(false, e.isPrimary);
	/** Firefox trüge den Verweis unter der Maus davon und bräche den Zug dafür ab. Die anderen hält `-webkit-user-drag` davon ab (app.css). */
	const kein_ziehen = (e: Event) => e.preventDefault();
	/** Eine andere App ist vorn. Losgelassen wird dort. */
	const weg = () => nichts(false);
	function menue() {
		if (!gegriffen) return;
		nichts(false);
		loslassen_schlucken();
	}
	function escape(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !gegriffen) return;
		// Das Blatt, in dem die Zeile steht, meint es nicht.
		e.preventDefault();
		e.stopImmediatePropagation();
		menue();
	}
	const sichthoehe = () => window.visualViewport?.height ?? window.innerHeight;
	function gedreht() {
		if (window.innerWidth !== breite || Math.abs(sichthoehe() - hoehe) > 60) nichts(false);
	}

	function nichts(getippt: boolean, neuer_finger = false) {
		if (finger === null) return;
		const war = gegriffen;
		loesen();
		if (war && !neuer_finger) klick_schlucken();
		r.nichts(getippt);
	}

	function loesen() {
		finger = null;
		gegriffen = false;
		if (vergeben === ich) vergeben = null;
		window.removeEventListener('pointermove', weiter);
		window.removeEventListener('pointerup', hoch);
		window.removeEventListener('pointercancel', abgebrochen);
		window.removeEventListener('pointerdown', zweiter, true);
		window.removeEventListener('dragstart', kein_ziehen, true);
		window.removeEventListener('keydown', escape, true);
		window.removeEventListener('contextmenu', menue, true);
		window.removeEventListener('blur', weg);
		window.removeEventListener('visibilitychange', weg);
		window.removeEventListener('resize', gedreht);
		window.visualViewport?.removeEventListener('resize', gedreht);
	}

	/* --- Safari vom Scrollen abhalten ------------------------------------- */
	function sperren(e: TouchEvent) {
		if (finger === null || !e.cancelable) return;
		if (gegriffen) return e.preventDefault();
		if (!sperrt?.vorab || e.touches.length !== 1) return;
		const [l, q] = abstand(e.touches[0]);
		if (Math.abs(l) >= VORAB && Math.abs(l) > q && r.unserer(l > 0 ? 1 : -1)) e.preventDefault();
	}
	let haengt = false;
	function an_der_kante() {
		const soll = !sperrt?.kante || sperrt.kante();
		if (!sperrt || soll === haengt) return;
		haengt = soll;
		if (soll) sperrt.knoten.addEventListener('touchmove', sperren, { passive: false });
		else sperrt.knoten.removeEventListener('touchmove', sperren);
	}

	knoten.addEventListener('pointerdown', runter);
	an_der_kante();
	sperrt?.rollt?.addEventListener('scroll', an_der_kante, { passive: true });

	return () => {
		loesen();
		knoten.removeEventListener('pointerdown', runter);
		sperrt?.rollt?.removeEventListener('scroll', an_der_kante);
		sperrt?.knoten.removeEventListener('touchmove', sperren);
	};
}
