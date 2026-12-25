/**
 * Was ein Stand enthält, ohne auf die Uhr zu sehen: zwei Zähler an jeder Antwort.
 *
 * `nummer` führt der Server. Sie steigt mit jeder Änderung an Alarmen und
 * Stummschaltungen und steht an jeder Antwort und jeder Meldung über die
 * Leitung (lib/server/live.ts). So sieht die Seite, ob sie eine Meldung schon
 * zeigt, etwa weil sie nach dem eigenen Tipp gerade geladen hat. Nach einem
 * Neustart zählt der Server von vorn, deshalb gehört `lauf` dazu.
 *
 * `gefragt` führt der Browser. Er schickt die Zahl mit jedem Abruf und bekommt
 * sie zurück (lib/nachladen.ts). So sieht er, ob eine Antwort erst nach dem
 * Aufwachen angefragt wurde. Eine Uhrzeit bewiese das nicht: Was unterwegs
 * liegen blieb, kommt spät an und ist trotzdem alt.
 */
export type Stand = { lauf: string; nummer: number };
export type Frische = Stand & { gefragt: number };

/** Steckt in dieser Antwort schon, was der Server meldet? */
export const enthaelt = (da: Stand, gemeldet: Stand) => da.lauf === gemeldet.lauf && da.nummer >= gemeldet.nummer;

/** Was die Leitung gemeldet hat, und die Zahl des Browsers von da an. `stand: null`: Es kann etwas gewesen sein, gesagt hat es niemand. */
export type Meldung = { stand: Stand | null; ab: number };

/**
 * Was Daten enthalten müssen, um zu entwarnen: gefragt ab dieser Zahl, und die
 * letzte Meldung, von der die Seite weiß, steckt darin.
 */
export type Latte = { ab: number; gemeldet: Meldung | null };
export const belegt = (da: Frische, { ab, gemeldet: m }: Latte) => da.gefragt >= ab && (!m || da.gefragt >= m.ab || (m.stand !== null && enthaelt(da, m.stand)));

/** Was die Seite über das weiß, was sie zeigt (lib/nachladen.ts). */
export type Lage = {
	latte: Latte;
	/** Was schon entwarnt dastand, als etwas gemeldet wurde. Das darf stehen bleiben, bis die Antwort kommt, sonst flackerte es bei jeder Kleinigkeit. Neue Daten nicht. */
	geschont: Frische[];
	/** Vink bekommt schon zu lange nichts heraus. */
	ratlos: boolean;
	/** Bis zu welcher Zahl der Server geantwortet hat. Eine ältere Fassung nennt keine, dann genügt das. */
	beantwortet: number;
};
export const mit_zahlen = (f: Frische | undefined, { beantwortet }: Lage): Frische => f ?? { lauf: '', nummer: 0, gefragt: beantwortet };

export type Gewissheit = 'sicher' | 'prueft' | 'unbekannt';
/** Stimmt noch, was in diesen Daten steht? Nur `sicher` darf entwarnen. */
export function gewissheit(f: Frische | undefined, l: Lage): Gewissheit {
	const da = mit_zahlen(f, l);
	const geschont = l.geschont.some((g) => g.lauf === da.lauf && g.nummer === da.nummer && g.gefragt === da.gefragt);
	return geschont || belegt(da, l.latte) ? 'sicher' : l.ratlos ? 'unbekannt' : 'prueft';
}

/**
 * Hat schon jemand gesagt, dass dieser Stand noch gilt? Das HTML, mit dem die App
 * aufgeht, war vielleicht lange unterwegs, und eine Mitteilung hat es überholt. Erst
 * wenn die Leitung keine höhere Nummer nennt oder die Seite selbst gefragt hat
 * (`gefragt` ist im HTML 0), nimmt es die Zahl am Symbol weg.
 */
export function bestaetigt(f: Frische | undefined, l: Lage): boolean {
	const da = mit_zahlen(f, l);
	const m = l.latte.gemeldet?.stand;
	return da.gefragt > 0 || (!!m && enthaelt(da, m));
}

/** Kopfzeilen: hin die Zahl des Browsers, und ob er gerade zweifelt. Zurück nach einer Aktion der Stand des Servers. */
export const GEFRAGT_KOPF = 'x-vink-gefragt';
export const ZWEIFEL_KOPF = 'x-vink-zweifel';
export const STAND_KOPF = 'x-vink-stand';
/** Hin mit jedem Tipp: seine Kennung (lib/server/auftraege.ts). */
export const AUFTRAG_KOPF = 'x-vink-auftrag';

export function gefragt_lesen(roh: string | null): number {
	const n = Number(roh);
	return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export const stand_schreiben = (s: Stand) => `${s.lauf} ${s.nummer}`;

/** `null`, wenn dort keiner steht. */
export function stand_lesen(roh: unknown): Stand | null {
	if (typeof roh === 'string') {
		const [lauf, nummer] = roh.split(' ');
		return stand_lesen({ lauf, nummer: Number(nummer) });
	}
	const s = roh as Partial<Stand> | null | undefined;
	return s && typeof s.lauf === 'string' && s.lauf !== '' && Number.isSafeInteger(s.nummer) ? { lauf: s.lauf, nummer: s.nummer! } : null;
}
