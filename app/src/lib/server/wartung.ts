/**
 * Wartung: alles stumm, außer Kritischem und den Alarmen über Vink selbst.
 * Beginnen und beenden kann sie die Stumm-Seite und, über die
 * Schnittstelle, auch ein Programm – etwa der Schalter „Wartung“ in Home
 * Assistant. Wie die Abgleicher aussehen, steht in lib/wartung.ts.
 */
import { bereiche_bilden } from '#lib/bereiche';
import { kritische_werte } from '#lib/schwere';
import { WARTUNG_KOMMENTAR } from '#lib/stumm';
import { SCHUTZ, kommentar, kommentar_lesen, neue_kennung, ohne_kritisch, umfang_lesen, type Umfeld } from '#lib/wartung';
import { abgleichen, aktive } from './alarme';
import { eigene_bereiche } from './bereiche';
import { takt } from './eingang';
import { melden } from './live';
import { regelwerk_wenn_da } from './regeln';
import { inzwischen_anders } from './fehler';
import { aufheben, stummschalten, stummschaltungen, type Geschaltet, type Stummschaltung } from './stummschaltungen';

/** Was die Wartung über Regeln und Alarme wissen muss (lib/wartung.ts). */
export async function umfeld_holen(schweren: string[]): Promise<Umfeld> {
	const werk = await regelwerk_wenn_da();
	return {
		bereiche: bereiche_bilden(await eigene_bereiche(), werk.regeln.map((r) => r.gruppe)),
		gruppen_label: werk.art === 'vmalert',
		regeln: werk.regeln.map((r) => ({ gruppe: r.gruppe, name: r.name })),
		kritisch: kritische_werte([...werk.regeln.map((r) => r.labels.severity), ...schweren])
	};
}

export const schweren_von = (alarme: { labels: Record<string, string> }[]) => alarme.map((a) => a.labels.severity ?? '');

/** Danach stimmt „stumm“ überall, und was wieder laut ist, meldet sich. */
export async function nachziehen() {
	await abgleichen();
	await takt();
	melden();
}

/** „Rückgängig“ nach dem Stummschalten: Das Formular nennt die eigenen Schaltungen und ihr Ende. */
export async function zuruecknehmen(form: FormData) {
	const bis = new Date(String(form.get('bis') ?? ''));
	let geaendert = false;
	for (const id of String(form.get('id') ?? '').split(',')) geaendert = (await aufheben(id, bis)) || geaendert;
	if (!geaendert) throw inzwischen_anders();
	await nachziehen();
	return { erledigt: true };
}

const ist_wartung = (s: Stummschaltung) => s.comment === WARTUNG_KOMMENTAR || kommentar_lesen(s.comment) !== null;

export type LaufendeWartung = { bis: string; anlass: string; auch_kritisches: boolean };

/** Die Wartung, die am längsten noch läuft. Eine Planung können mehrere Schaltungen sein. */
export function laufende_wartung(liste: Stummschaltung[]): LaufendeWartung | null {
	const laufend = liste.filter((s) => s.status.state === 'active' && ist_wartung(s)).sort((x, y) => y.endsAt.localeCompare(x.endsAt));
	if (laufend.length === 0) return null;
	const s = laufend[0];
	const auch_kritisches = laufend.some((x) => umfang_lesen([x.matchers], { bereiche: [], regeln: [] }).kritisch);
	return { bis: new Date(s.endsAt).toISOString(), anlass: kommentar_lesen(s.comment)?.anlass ?? 'Wartung', auch_kritisches };
}

/**
 * Beginnt jetzt. Läuft schon eine Wartung, gilt danach die neue; die alte
 * endet erst, wenn die neue steht, damit dazwischen nichts laut wird. Mit
 * `dazu` bleibt sie: Auf der Stumm-Seite sieht man beide.
 */
export async function wartung_beginnen(o: { bis: Date; von: string; anlass?: string | null; kritisch?: boolean; dazu?: boolean }): Promise<Geschaltet> {
	const alte = o.dazu ? [] : (await stummschaltungen()).filter((s) => s.status.state === 'active' && ist_wartung(s));
	const { kritisch } = await umfeld_holen(schweren_von(await aktive()));
	const neue = await stummschalten({
		abgleicher: [{ name: 'alertname', value: '.+', isRegex: true }, ...SCHUTZ, ...(o.kritisch ? [] : [ohne_kritisch(kritisch)])],
		bis: o.bis,
		von: o.von,
		genau: !o.dazu,
		// Mit Anlass heißt sie überall so, wie eine geplante.
		kommentar: o.anlass ? kommentar(o.anlass, neue_kennung()) : WARTUNG_KOMMENTAR
	});
	// Lief genau diese schon, ist sie zugleich die neue (stummschalten).
	for (const s of alte) if (s.id !== neue.id) await aufheben(s.id);
	await nachziehen();
	return neue;
}

/** Beendet, was gerade an Wartung läuft; Geplantes bleibt. `false`, wenn keine lief. */
export async function wartung_beenden(): Promise<boolean> {
	const laufend = (await stummschaltungen()).filter((s) => s.status.state === 'active' && ist_wartung(s));
	if (laufend.length === 0) return false;
	for (const s of laufend) await aufheben(s.id);
	await nachziehen();
	return true;
}
