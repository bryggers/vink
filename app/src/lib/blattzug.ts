/**
 * Ein Blatt mit dem Finger schließen: nach unten (Formblatt) oder nach oben (die Einstellungen, die vom
 * Profilbild herunterkommen). Beides ist dieselbe Regel, nur gespiegelt:
 *
 * - Am Kopf zieht der Finger immer. Im Inhalt nur, wenn der dorthin nicht mehr scrollen kann, und das schon beim
 *   Aufsetzen: Wer beim Scrollen erst dort ankommt, reißt das Blatt nicht im selben Zug mit.
 * - In die andere Richtung federt es.
 * - Losgelassen entscheiden Lage und Tempo zusammen. Ein kurzer Schnipp schließt, und wer weit gezogen hat und dann
 *   zurückschnippt, behält es.
 * - Ein Finger in der laufenden Bewegung hält es an, auf und zu.
 */
import { geht_weiter, gummiband, gummiband_tempo, gummiband_weg } from './feder';
import type { Lauf } from './lauf';
import { gehoert_anderem, klick_schlucken, SCHWELLE, zug, type Richtung } from './zug';

export type Blattzug = {
	/** Hier darf er aufsetzen. Unterwegs hinaus ist das Blatt inert, dann kommt er bei dem an, was dahinter liegt. */
	knoten: HTMLElement;
	blatt: HTMLElement;
	inhalt: HTMLElement;
	lauf: Lauf;
	/** Wohin es sich schließt: 1 nach unten, -1 nach oben. */
	zu: Richtung;
	/** So weit gibt es in die andere Richtung höchstens nach. */
	platz: () => number;
	/** So weit ist es bis ganz draußen. */
	weit: () => number;
	/** Gibt es gerade nur zäh nach, weil beim Schließen etwas verloren ginge? `gefragt` heißt: Der Inhalt fragt dann nach. */
	zaeh: (am_kopf: boolean) => false | true | 'gefragt';
	/** Steht es noch auf offen, oder ist es schon auf dem Weg hinaus? */
	offen: () => boolean;
	/** Der Finger hat es zugezogen. */
	hinausziehen: (tempo: number) => void;
	/** Zurück an seinen Platz. */
	zurueck: (tempo: number) => void;
	/** War schon auf dem Weg hinaus, und dabei bleibt es. */
	weiter_hinaus: () => void;
	fragen?: () => void;
};

export function blattzug({ knoten, blatt, inhalt, lauf, zu, ...b }: Blattzug): () => void {
	let am_kopf = false;
	let gehalten = false;
	let an_kante = false;
	let ziel: Element | null = null;
	let zaeh: ReturnType<Blattzug['zaeh']> = false;
	/** Wo der Finger beim Griff wäre, hätte er von der Ruhelage aus gezogen. Ab hier zählt alles in Richtung „zu“. */
	let von = 0;
	let platz = 0;
	let weit = 1;

	/** Zieht der Finger dorthin, hat der Inhalt nichts mehr zu scrollen. */
	const am_ende = (r: Richtung) => (r > 0 ? inhalt.scrollTop <= 0 : inhalt.scrollTop + inhalt.clientHeight >= inhalt.scrollHeight - 1);

	function aufgesetzt(e: PointerEvent) {
		ziel = e.target as Element;
		// Ein Blatt über diesem gehört nicht dazu, auch wenn es darin steht.
		const dialog = ziel.closest('dialog');
		if (dialog && dialog !== knoten) return null;
		gehalten = lauf.faehrt;
		if (!blatt.contains(ziel)) {
			const r = blatt.getBoundingClientRect();
			if (!gehalten || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null;
		}
		am_kopf = !inhalt.contains(ziel);
		// Mit der Maus zieht man am Kopf. Im Inhalt markiert sie Text.
		if (e.pointerType === 'mouse' && (!am_kopf || ziel.closest('button, a'))) return null;
		if (gehalten) lauf.halt();
		else if (!am_kopf && gehoert_anderem(ziel, inhalt)) return null;
		an_kante = am_ende(zu);
		return { schwelle: am_kopf ? 4 : SCHWELLE, allein: am_kopf || gehalten };
	}

	function unserer(richtung: Richtung): boolean {
		if (am_kopf || gehalten) return true;
		if (gehoert_anderem(ziel, inhalt)) return false;
		// Jemand markiert gerade Text.
		const auswahl = getSelection();
		if (auswahl && !auswahl.isCollapsed && inhalt.contains(auswahl.anchorNode)) return false;
		if (richtung === zu) return an_kante && am_ende(zu);
		// Passt der Inhalt ganz hinein, federt das Blatt. Sonst zöge iOS an der Seite dahinter.
		return am_ende(1) && am_ende(-1);
	}

	const lage_bei = (w: number) => (w < 0 ? gummiband(w, platz) : zaeh ? gummiband(w, weit) : w);

	function greift() {
		const l = lauf.lage * zu;
		platz = b.platz();
		weit = b.weit();
		// Auch, wer ins Zurückfedern greift: Der zweite Zug würfe sonst weg, was der erste gerade noch behielt.
		zaeh = b.zaeh(am_kopf);
		von = l < 0 ? gummiband_weg(l, platz) : zaeh ? gummiband_weg(l, weit) : l;
		blatt.classList.add('zieht');
	}

	function bewegt(strecke: number) {
		const w = von + strecke * zu;
		blatt.classList.toggle('ueber', w < 0);
		lauf.setzen(lage_bei(w) * zu);
	}

	function los(strecke: number, tempo: number) {
		blatt.classList.remove('zieht');
		if (!b.offen()) return b.weiter_hinaus();
		const w = von + strecke * zu;
		const v = tempo * zu;
		// Lieber etwas zu leicht zu schließen als zu schwer.
		const schliesst = geht_weiter(w, v, Math.min(90, blatt.offsetHeight / 3));
		if (schliesst && !zaeh) return b.hinausziehen(tempo);
		b.zurueck((w < 0 ? gummiband_tempo(w, v, platz) : zaeh ? gummiband_tempo(w, v, weit) : v) * zu);
		if (schliesst && zaeh === 'gefragt') b.fragen?.();
	}

	/** Kein Zug, oder abgebrochen. Hielt ein Tipp es an, geht es dorthin weiter, wo es näher dran ist. */
	function nichts(getippt: boolean) {
		blatt.classList.remove('zieht');
		// Schließt es während des Zugs jemand anders, etwa Escape, bleibt es dabei, auch wenn es gerade genau an seinem Platz steht (`inert`).
		if (!gehalten && !lauf.lage && !blatt.inert) return;
		// Der Tipp hat das Blatt gefangen und meint nicht den Grund dahinter.
		if (blatt.inert) klick_schlucken();
		if (!b.offen()) return b.weiter_hinaus();
		if (getippt && geht_weiter(lauf.lage * zu, 0, blatt.offsetHeight / 2)) return b.hinausziehen(0);
		b.zurueck(0);
	}

	return zug(
		knoten,
		{ achse: 'y', aufgesetzt, unserer, greift, bewegt, los, nichts },
		{ knoten: inhalt, rollt: inhalt, kante: zu > 0 ? () => am_ende(1) : undefined, vorab: true }
	);
}
