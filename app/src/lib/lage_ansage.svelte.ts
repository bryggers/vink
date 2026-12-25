/**
 * Was Vink von selbst ansagt. Wer nur hört, kann nicht nachsehen, ob es stimmt, und nachts um halb vier
 * sieht auch sonst niemand genau hin:
 *
 * - **Kritisches** ist sofort zu hören, einmal, auf jeder Seite. Es unterbricht, was gerade vorgelesen wird.
 * - **Eine Entwarnung** nur, solange sie dasteht und belegt ist (`belegt` in lib/live.svelte.ts), und zwar in dem
 *   Augenblick, in dem die Stimme spricht. Vorher liest hier niemand auch nur nach, wie sie lautet.
 * - **Zweifel** sind zu hören, und danach, was herauskam.
 * - Alles andere, was dazukommt, unterbricht niemanden. Es steht da, und dafür gibt es die Mitteilungen.
 *
 * Aus dem Skript einer Komponente heraus aufrufen.
 */
import { ansagen } from './ansage';
import type { Frische, Gewissheit } from './frische';
import { belegt, live } from './live.svelte';
import { eben_getan } from './nachladen';
import { ausgeschrieben } from './zeit';

/** Ein kritischer Alarm: seine Überschrift und die Beschreibung, falls er eine hat. */
export type Kritischer = { id: number; mal: number; stumm: boolean; titel: string; text: string };

export const ALLES_RUHIG = 'Alles ruhig.';

const punkt = (text: string) => ausgeschrieben(text.trim()).replace(/[^.!?…]$/, '$&.');

/**
 * Das Wichtigste zuerst: „Kritisch: Anwendung nicht erreichbar. nextcloud antwortet seit 3 Minuten nicht.“
 * Fällt vieles zugleich aus, kommt nach den ersten beiden nur noch eine Zahl.
 */
export function kritisch_satz(neue: Kritischer[]): string {
	if (neue.length === 1) return `Kritisch: ${[...new Set([neue[0].titel, neue[0].text].map(punkt))].join(' ')}`.trim();
	const [eine, andere, ...rest] = new Set(neue.map((a) => a.titel));
	if (!andere) return `Kritisch: ${eine}, ${neue.length} Alarme.`;
	return `Kritisch: ${eine}${rest.length ? `, ${andere} und ${rest.length} weitere.` : ` und ${punkt(andere)}`}`;
}

/** Einmal im Rahmen. Was beim Öffnen schon brennt, liest VoiceOver von selbst. `wer`: Nach dem Anmelden auch. */
export function kritisches_ansagen(stand: () => { wer: unknown; frische: Frische | undefined; kritische: Kritischer[] }): void {
	/** Was schon zu hören war oder stumm ist, bei wem, und wie frisch die Daten waren. */
	let gehoert: { wer: unknown; gefragt: number; da: Map<string, 'laut' | 'stumm'> } | null = null;
	const kennung = (a: Kritischer) => `${a.id}/${a.mal}`;
	const wie = (a: Kritischer) => (a.stumm ? 'stumm' : 'laut');
	/** Ohne Netz steht auf einer Seite, was dort zuletzt stand (lib/seitenwechsel.ts). Neu ist davon nichts. */
	const neue = (g: NonNullable<typeof gehoert>) => {
		const { frische, kritische } = stand();
		return (frische?.gefragt ?? g.gefragt) < g.gefragt ? [] : kritische.filter((a) => !a.stumm && g.da.get(kennung(a)) !== 'laut');
	};
	$effect(() => {
		const { wer, frische, kritische } = stand();
		// Im Hintergrund hört niemand zu. Dort kommt die Mitteilung, und beim Aufwachen geht es hier weiter.
		if (!live.wach) return;
		if (!gehoert || gehoert.wer !== wer) return void (gehoert = { wer, gefragt: frische?.gefragt ?? 0, da: new Map(kritische.map((a) => [kennung(a), wie(a)])) });
		const g = gehoert;
		if ((frische?.gefragt ?? g.gefragt) < g.gefragt) return;
		g.gefragt = frische?.gefragt ?? g.gefragt;
		// Was vorbei ist, wäre das nächste Mal wieder neu.
		for (const k of g.da.keys()) if (!kritische.some((a) => kennung(a) === k)) g.da.delete(k);
		for (const a of kritische) {
			if (a.stumm) g.da.set(kennung(a), 'stumm');
			// Wieder laut, weil man es eben selbst so wollte: Das steht schon im Hinweis unten.
			else if (g.da.get(kennung(a)) === 'stumm' && eben_getan()) g.da.set(kennung(a), 'laut');
		}
		if (!neue(g).length) return;
		ansagen(
			() => {
				const l = live.wach && gehoert === g ? neue(g) : [];
				for (const a of l) g.da.set(kennung(a), 'laut');
				return l.length > 0 && kritisch_satz(l);
			},
			{ dringend: true }
		);
	});
}

/** Mit schnellem Netz ist die Antwort schon da, bevor man es ausgesprochen hätte. */
const ERST_NACH_MS = 1000;

/** `false`, sobald die Komponente weg ist: Auf der nächsten Seite gilt nichts mehr davon. */
function hier() {
	let da = false;
	$effect(() => {
		da = true;
		return () => void (da = false);
	});
	return () => da && live.wach;
}

/**
 * Für jede Seite, deren erste Zeile entwarnt („Alles ruhig“, „Nichts stumm“): Weiß Vink länger als einen
 * Augenblick nicht, ob sie noch stimmt, ist das zu hören, und danach, was gilt.
 */
export function zweifel_ansagen({
	gewiss,
	frische,
	was,
	satz
}: {
	/** Was gerade dasteht: der Satz (`sicher`) oder, was Vink stattdessen weiß. */
	gewiss: () => Gewissheit;
	/** Der Daten, aus denen der Satz kommt. */
	frische: () => Frische | undefined;
	/** Was geprüft wird, wie in components/Ungewiss.svelte. */
	was: string;
	/** Gefragt wird nur, solange er belegt ist. */
	satz: () => string;
}): void {
	const hoert_zu = hier();
	/** Zu hören war zuletzt ein Zweifel. Dann auch, was herauskam. */
	let gezweifelt = false;
	let erstes_mal = true;
	const gilt = (g: Gewissheit) => gewiss() === g && (g !== 'sicher' || belegt(frische()));
	/** Gilt nur, was in dem Augenblick noch dasteht. Erst dann zählt es als gehört. */
	const sagen = (g: Gewissheit, text: () => string) =>
		ansagen(() => {
			if (!hoert_zu() || !gilt(g) || (g === 'sicher' && !gezweifelt)) return null;
			gezweifelt = g !== 'sicher';
			return ausgeschrieben(text());
		});

	$effect(() => {
		const g = gewiss();
		const steht_schon_da = erstes_mal;
		erstes_mal = false;
		if (!live.wach || !gilt(g)) return;
		if (g === 'sicher') return void (gezweifelt && sagen(g, satz));
		if (g === 'unbekannt') return void (steht_schon_da ? (gezweifelt = true) : sagen(g, () => 'Stand unbekannt.'));
		const uhr = setTimeout(() => sagen(g, () => `Prüfe ${was} …`), ERST_NACH_MS);
		return () => clearTimeout(uhr);
	});
}

/**
 * Auf „Aktiv“: Das Letzte, was laut war, ist vorbei. Verstummte es nur, weil es jemand stummschaltete, ist
 * das keine Entwarnung, und unten steht es schon.
 */
export function ruhe_ansagen({
	frische,
	alarme,
	ruhig
}: {
	frische: () => Frische | undefined;
	alarme: () => { id: number; unterdrueckt: boolean }[];
	/** Steht dort „Alles ruhig“? */
	ruhig: () => boolean;
}): void {
	const hoert_zu = hier();
	/** Was zuletzt laut war, bis zu hören ist, dass es vorbei ist. */
	let laute: number[] = [];
	$effect(() => {
		if (!live.wach || !belegt(frische())) return;
		const da = alarme();
		const jetzt = da.filter((a) => !a.unterdrueckt).map((a) => a.id);
		const verstummt = da.some((a) => a.unterdrueckt && laute.includes(a.id));
		if (jetzt.length || verstummt) return void (laute = jetzt);
		if (!laute.length || !ruhig()) return;
		ansagen(() => {
			if (!laute.length || !hoert_zu() || !belegt(frische()) || !ruhig()) return null;
			laute = [];
			return ALLES_RUHIG;
		});
	});
}

type Stand = 'aktiv' | 'behoben' | 'unbekannt';
const STAND: Record<Stand, (titel: string) => string> = {
	aktiv: (titel) => `Wieder aktiv: ${punkt(titel)}`,
	behoben: (titel) => `Behoben: ${punkt(titel)}`,
	unbekannt: () => 'Stand unbekannt. Zuletzt war er behoben.'
};

/** Auf der Seite eines Alarms: Er endet, während man sie liest, oder es geht wieder los. */
export function alarm_ansagen(lage: () => { id: number; titel: string; feuert: boolean; gewiss: Gewissheit; frische: Frische | undefined; /** Kritisch und laut: Geht es wieder los, sagt es schon der Rahmen. */ kritisch: boolean }): void {
	const hoert_zu = hier();
	let gehoert: { id: number; stand: Stand } | null = null;
	/** `null`, während Vink nachfragt: Bis dahin gilt, was zuletzt zu hören war. */
	const stand_von = ({ feuert, gewiss, frische }: ReturnType<typeof lage>): Stand | null =>
		feuert ? 'aktiv' : gewiss === 'unbekannt' ? 'unbekannt' : gewiss === 'sicher' && belegt(frische) ? 'behoben' : null;

	$effect(() => {
		const jetzt = lage();
		const stand = stand_von(jetzt);
		if (!live.wach || !stand) return;
		if (gehoert?.id !== jetzt.id) return void (gehoert = { id: jetzt.id, stand });
		if (gehoert.stand === stand) return;
		ansagen(() => {
			const dann = lage();
			if (!hoert_zu() || dann.id !== jetzt.id || stand_von(dann) !== stand || gehoert?.stand === stand) return null;
			gehoert = { id: dann.id, stand };
			return stand === 'aktiv' && dann.kritisch ? null : STAND[stand](dann.titel);
		});
	});
}
