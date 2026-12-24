/**
 * Am Alarm erledigen, was Pleje kennt: Batterie gewechselt, Aufgabe
 * erledigt, Zellen auf die Einkaufsliste.
 *
 * Vorbei ist der Alarm damit noch nicht, das merkt erst seine Quelle: Ein
 * Melder schickt seinen neuen Akkustand oft Stunden später. Bis dahin
 * schweigt er, aber nicht länger als `RUHE`. Feuert er danach noch, war es
 * nicht die Batterie, und er meldet sich wieder. Verschwindet er vorher,
 * kommt auch keine Entwarnung für etwas, das man selbst gerade erledigt hat.
 */
import type { Alarm } from './db/schema';
import { EingabeFehler } from './fehler';
import { auf_die_liste, aufgabe_erledigt, batterie_gewechselt, pleje_karte, zuruecknehmen, type Rueckweg } from './pleje';
import { aufheben, stummschalten } from './stummschaltungen';
import { nachziehen } from './wartung';

const STUNDE = 3600_000;
/** Aufgaben und Einkaufsliste prüft Pleje alle paar Minuten, ein Funkgerät meldet sich womöglich erst am nächsten Tag. */
const RUHE = { gewechselt: 24 * STUNDE, erledigt: 2 * STUNDE, liste: 2 * STUNDE } as const;
const KOMMENTAR = { gewechselt: 'Vink: Batterie gewechselt', erledigt: 'Vink: in Pleje erledigt', liste: 'Vink: auf der Einkaufsliste' } as const;

export type Was = keyof typeof RUHE;
export const ist_was = (w: unknown): w is Was => typeof w === 'string' && Object.hasOwn(RUHE, w);

export type Erledigt = { text: string; zurueck: Rueckweg | null; stumm_id: string | null };

async function ruhe_geben(a: Alarm, was: Was, von: string): Promise<string | null> {
	if (a.unterdrueckt) return null;
	try {
		return await stummschalten({
			abgleicher: Object.entries(a.labels).map(([name, value]) => ({ name, value, isRegex: false })),
			bis: new Date(Date.now() + RUHE[was]),
			von,
			kommentar: KOMMENTAR[was]
		});
	} catch (f) {
		// Erledigt ist es trotzdem. Dann mahnt er eben, bis die Quelle es merkt.
		console.warn('[erledigen] Alarm nicht stummgeschaltet:', (f as Error).message);
		return null;
	}
}

let zuletzt: Promise<unknown> = Promise.resolve();
/**
 * Was gemeint ist, sagt der Alarm selbst; aus dem Browser kommt nur, was getan
 * wurde. Eins nach dem anderen: Tippen zwei zugleich, sieht der zweite, dass
 * es schon eingetragen ist.
 */
export function am_alarm_erledigen(a: Alarm, was: Was, von: string): Promise<Erledigt> {
	const dran = zuletzt.then(() => erledigen(a, was, von));
	zuletzt = dran.catch(() => undefined);
	return dran;
}

async function erledigen(a: Alarm, was: Was, von: string): Promise<Erledigt> {
	if (a.zustand !== 'feuert') throw new EingabeFehler('Dieser Alarm ist schon behoben.', 409);
	const k = await pleje_karte(a, { frisch: true });
	// Auf einem zweiten Gerät steht der Knopf womöglich noch da.
	if (was !== 'liste' && k && k.art !== 'zelltyp' && k.frisch) throw new EingabeFehler('Das ist heute schon eingetragen.', 409);
	let text: string;
	let zurueck: Rueckweg | null = null;
	if (was === 'gewechselt' && k?.art === 'batterie') ({ text, zurueck } = await batterie_gewechselt(k.id));
	else if (was === 'erledigt' && k?.art === 'aufgabe') ({ text, zurueck } = await aufgabe_erledigt(k.id));
	else if (was === 'liste' && k && k.art !== 'aufgabe') text = await auf_die_liste();
	else throw new EingabeFehler('Pleje weiß dazu gerade nichts.', 409);

	// Auf der Einkaufsliste ist die Batterie noch nicht gewechselt: Nur der Alarm über fehlende Zellen hat sich erledigt.
	const stumm_id = was === 'liste' && k.art === 'batterie' ? null : await ruhe_geben(a, was, von);
	await nachziehen();
	return { text, zurueck, stumm_id };
}

export async function erledigtes_zuruecknehmen(z: Rueckweg, stumm_id: string | null) {
	await zuruecknehmen(z);
	if (stumm_id) await aufheben(stumm_id).catch((f) => console.warn('[erledigen] Alarm bleibt stumm:', (f as Error).message));
	await nachziehen();
}
