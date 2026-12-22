/**
 * Was Pleje zu einem Alarm weiß: Welche Batterie, welche Zelle, ist sie
 * da, oder welche Aufgabe ist gemeint. Reine Funktionen, getestet in
 * tests/pleje.test.ts; geholt wird das in lib/server/pleje.ts.
 *
 * Woran Vink erkennt, dass Pleje etwas dazu weiß, in dieser Reihenfolge:
 * 1. Label `aufgabe_id`: eine Aufgabe.
 * 2. Label `zelltyp`: Zellen, die für leere Batterien fehlen.
 * 3. Ein Label mit der Kennung des Geräts aus Home Assistant, egal wie es
 *    heißt. Diese Kennungen sind eindeutig, da kann nichts verwechselt werden.
 * 4. Der Name des Geräts, aber nur in Labels, die Geräte benennen.
 */

/** Eine Batterie aus `GET /api/v1/batterien` von Pleje, soweit Vink sie braucht. */
export type Batterie = {
	/** Gerätekennung in Home Assistant. */
	id: string;
	name: string;
	zelltyp: string | null;
	anzahl: number | null;
	gewechselt_am: string | null;
	leer: boolean;
	bald: boolean;
	still: boolean;
	/** Zellen dieses Typs im Vorrat; `null` oder weggelassen heißt unbekannt (kein Styr). */
	vorrat?: number | null;
	auf_der_liste?: boolean;
};

/** Eine Zeile vom Einkaufszettel: Zellen für alles, was leer oder bald leer ist. */
export type Bedarf = { typ: string; menge: number; vorrat: number | null; fehlt: number; auf_der_liste: boolean };

export type Batterien = { bekannt: boolean; styr: boolean; batterien: Batterie[]; zettel: Bedarf[] };

/** Eine Aufgabe aus `GET /api/v1/aufgaben/{id}`, soweit Vink sie braucht. */
export type Aufgabe = {
	id: number;
	titel: string;
	geraet: { id: number; name: string };
	stand: string;
	text: string;
	rhythmus: string | null;
	letzte: string | null;
	material: { name: string; menge: number; bestand: number | null; fehlt: number } | null;
	anleitung: { schritte: string[] };
	pfad: string;
};

type Labels = Record<string, string>;

/** Labels, in denen üblicherweise der Name eines Geräts steht. */
const NAMENS_LABELS = ['device', 'device_name', 'friendly_name', 'geraet', 'geraetename'];

const glatt = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de');

export function aufgabe_id_aus(labels: Labels): number | null {
	const roh = labels.aufgabe_id;
	return roh && /^[1-9]\d{0,8}$/.test(roh) ? Number(roh) : null;
}

export function batterie_finden(labels: Labels, batterien: Batterie[]): Batterie | null {
	const werte = new Set(Object.values(labels));
	const nach_kennung = batterien.find((b) => werte.has(b.id));
	if (nach_kennung) return nach_kennung;
	const namen = new Set(NAMENS_LABELS.flatMap((n) => (labels[n] ? [glatt(labels[n])] : [])));
	if (namen.size === 0) return null;
	const treffer = batterien.filter((b) => namen.has(glatt(b.name)));
	// Zwei Geräte mit demselben Namen: lieber nichts sagen als das Falsche.
	return treffer.length === 1 ? treffer[0] : null;
}

/** „AAA × 2“, so wie Pleje es schreibt. */
export const zellen = (typ: string, anzahl: number | null) => (anzahl && anzahl > 1 ? `${typ} × ${anzahl}` : typ);

export type Vorrat = {
	/** Für sich verständlich: „keine im Vorrat“. */
	text: string;
	/** Neben dem Wort „Vorrat“: „keine“. */
	kurz: string;
	/** Reicht nicht, und auf der Einkaufsliste steht auch nichts. */
	fehlt: boolean;
};

/** Ist genug da? `null`, wenn niemand den Vorrat kennt. */
export function vorrat_text(b: Pick<Batterie, 'anzahl' | 'vorrat' | 'auf_der_liste'>): Vorrat | null {
	if (b.vorrat === null || b.vorrat === undefined) return null;
	if (b.vorrat >= (b.anzahl ?? 1)) return { text: `${b.vorrat} im Vorrat`, kurz: `${b.vorrat} Stück`, fehlt: false };
	if (b.auf_der_liste) return { text: 'auf der Einkaufsliste', kurz: 'auf der Einkaufsliste', fehlt: false };
	const kurz = b.vorrat > 0 ? `nur ${b.vorrat}` : 'keine';
	return { text: `${kurz} im Vorrat`, kurz, fehlt: true };
}

/**
 * Legt der Name des Alarms die Batterie nahe? Entweder geht es um sie,
 * oder das Gerät ist verstummt, und dann ist sie der erste Verdacht. Pleje
 * kann das anders sehen: Es hat eine eigene Schwelle, und der letzte Stand
 * eines verstummten Geräts war womöglich noch gut.
 */
const batterie_im_verdacht = (labels: Labels) => /batter|akku|stumm|silent|offline|unavailable|unreachable/i.test(labels.alertname ?? '');

/**
 * Der Zusatz für Mitteilung und Liste: „AAA × 2, keine im Vorrat“. Er
 * steht nur, wo die Batterie das Thema ist, sonst wäre er Lärm.
 */
export function batterie_zusatz(labels: Labels, batterien: Batterie[]): string | null {
	const b = batterie_finden(labels, batterien);
	if (!b?.zelltyp || !(b.leer || b.bald || b.still || batterie_im_verdacht(labels))) return null;
	return [zellen(b.zelltyp, b.anzahl), vorrat_text(b)?.text].filter(Boolean).join(', ');
}

/** Was die Karte am Alarm zeigt (PlejeKarte.svelte). */
export type Karte = { link: string | null } & (
	| {
			art: 'batterie';
			id: string;
			name: string;
			zellen: string | null;
			vorrat: Vorrat | null;
			gewechselt_am: string | null;
			/** Heute gewechselt: Das Gerät hat seinen neuen Stand nur noch nicht gemeldet. */
			frisch: boolean;
			/** „Auf die Einkaufsliste“ anbieten: Zellen fehlen, und Pleje hat sie auf dem Zettel. */
			bestellbar: boolean;
			styr: boolean;
	  }
	| { art: 'zelltyp'; typ: string; fehlt: number; vorrat: Vorrat | null; bestellbar: boolean }
	| {
			art: 'aufgabe';
			id: number;
			titel: string;
			geraet: string;
			text: string;
			rhythmus: string | null;
			letzte: string | null;
			/** Heute erledigt: Der Alarm ist nur noch nicht zurückgenommen. */
			frisch: boolean;
			material: { text: string; fehlt: boolean } | null;
			schritte: string[];
	  }
);

const auf_dem_zettel = (typ: string | null, zettel: Bedarf[]) => zettel.some((z) => z.typ === typ && z.fehlt > 0 && !z.auf_der_liste);

export function batterie_karte(labels: Labels, p: Batterien, basis: string | null, heute: string): Karte | null {
	const b = batterie_finden(labels, p.batterien);
	if (!b) return null;
	return {
		art: 'batterie',
		link: basis && `${basis}/batterien`,
		id: b.id,
		name: b.name,
		zellen: b.zelltyp && zellen(b.zelltyp, b.anzahl),
		vorrat: b.zelltyp ? vorrat_text(b) : null,
		gewechselt_am: b.gewechselt_am,
		frisch: b.gewechselt_am === heute,
		bestellbar: p.styr && auf_dem_zettel(b.zelltyp, p.zettel),
		styr: p.styr
	};
}

/** `null`, wenn davon inzwischen nichts mehr fehlt. */
export function zelltyp_karte(typ: string, p: Batterien, basis: string | null): Karte | null {
	const z = p.zettel.find((x) => x.typ === typ);
	if (!z) return null;
	return {
		art: 'zelltyp',
		link: basis && `${basis}/batterien`,
		typ,
		fehlt: z.fehlt,
		vorrat: vorrat_text({ anzahl: z.menge, vorrat: z.vorrat, auf_der_liste: z.auf_der_liste }),
		bestellbar: p.styr && auf_dem_zettel(typ, p.zettel)
	};
}

export function aufgabe_karte(a: Aufgabe, basis: string | null, heute: string): Karte {
	const m = a.material;
	return {
		art: 'aufgabe',
		link: basis && `${basis}${a.pfad}`,
		id: a.id,
		titel: a.titel,
		geraet: a.geraet.name,
		text: a.text,
		rhythmus: a.rhythmus,
		letzte: a.letzte,
		frisch: a.letzte === heute,
		// Ohne gezählten Bestand weiß niemand, ob es da ist: nur der Name.
		material: m ? { text: m.bestand === null ? m.name : m.fehlt > 0 ? `${m.name} fehlt` : `${m.name}, ${m.bestand} da`, fehlt: m.bestand !== null && m.fehlt > 0 } : null,
		schritte: a.anleitung.schritte
	};
}
