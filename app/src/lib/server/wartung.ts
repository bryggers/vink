/**
 * Wartung: alles stumm, außer Kritischem und den Alarmen über Vink selbst.
 * Beginnen und beenden kann sie die Stumm-Seite und, über die
 * Schnittstelle, auch ein Programm – etwa der Schalter „Wartung“ in Home
 * Assistant. Wie die Abgleicher aussehen, steht in lib/wartung.ts.
 */
import { bereiche_bilden } from '#lib/bereiche';
import { WARTUNG_KOMMENTAR } from '#lib/stumm';
import { OHNE_KRITISCH, SCHUTZ, kommentar, kommentar_lesen, neue_kennung, umfang_lesen, type Umfeld } from '#lib/wartung';
import { abgleichen, aktive } from './alarme';
import { eigene_bereiche } from './bereiche';
import { takt_anstossen } from './eingang';
import { melden } from './live';
import { regelwerk_wenn_da } from './regeln';
import { inzwischen_anders } from './fehler';
import { aufheben, bleibt_stumm, ende_pruefen, passt, stummschalten, stummschaltungen, verlaengern, wiederherstellen, type Geschaltet, type Stummschaltung } from './stummschaltungen';

/** Was die Wartung über Regeln wissen muss (lib/wartung.ts). */
export async function umfeld_holen(): Promise<Umfeld> {
	const werk = await regelwerk_wenn_da();
	return {
		bereiche: bereiche_bilden(await eigene_bereiche(), werk.regeln.map((r) => r.gruppe)),
		gruppen_label: werk.art === 'vmalert',
		regeln: werk.regeln.map((r) => ({ gruppe: r.gruppe, name: r.name }))
	};
}

/** Danach stimmt „stumm“ überall, und was wieder laut ist, meldet sich. */
export async function nachziehen() {
	await abgleichen();
	await takt_anstossen();
	melden();
}

/* ------------------------------------------------------------------ */
/* Formulare, die Schaltungen nennen                                   */
/* ------------------------------------------------------------------ */

/** Mehrere durch Komma getrennt: Eine geplante Wartung können mehrere Schaltungen sein. */
const kennungen = (form: FormData) =>
	String(form.get('id') ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
const zeit_aus = (form: FormData, feld: string) => new Date(String(form.get(feld) ?? ''));

/** Genau diese, und von einer geplanten Wartung alle Teile, auch wenn die Seite nicht jeden kannte. */
async function gemeinte(form: FormData): Promise<Stummschaltung[]> {
	const ids = kennungen(form);
	const da = (await stummschaltungen()).filter((s) => s.status.state !== 'expired');
	const planung = (s: Stummschaltung) => kommentar_lesen(s.comment)?.kennung;
	const planungen = da.filter((s) => ids.includes(s.id)).map(planung);
	return da.filter((s) => ids.includes(s.id) || (planung(s) && planungen.includes(planung(s))));
}

/** Für jeden Teil dasselbe. Scheitert einer, kommen die übrigen trotzdem dran, und gesagt wird es danach auch. */
async function jeden<S, T>(teile: S[], tun: (teil: S) => Promise<T>): Promise<T[]> {
	const r = await Promise.allSettled(teile.map(tun));
	await nachziehen();
	return r.map((x) => {
		if (x.status === 'rejected') throw x.reason;
		return x.value;
	});
}

/** Hebt auf. `ids`: was davon wegfiel, für „Rückgängig“. `noch_stumm`: Trotzdem meldet sich nicht alles wieder. */
export async function aufheben_aus(form: FormData) {
	const teile = await gemeinte(form);
	// Was inzwischen jemand verlängert hat, gehört nicht mehr zum angezeigten Stand. Die Teile einer Wartung
	// können verschieden enden, und die Seite nennt nur ein Ende: Es genügt, dass es dieses noch gibt.
	const erwartet = form.has('erwartet') ? zeit_aus(form, 'erwartet').getTime() : null;
	if (erwartet !== null && !teile.some((s) => Math.abs(Date.parse(s.endsAt) - erwartet) <= 1000)) throw inzwischen_anders();
	const weg = (await jeden(teile, async (s) => (await aufheben(s.id, erwartet === null ? undefined : new Date(s.endsAt))) && s)).filter((s) => s !== false);
	if (weg.length === 0) throw inzwischen_anders();
	const feuernd = await aktive();
	const noch_stumm = await stummschaltungen().then(
		(alle) => bleibt_stumm(weg, alle, feuernd) || feuernd.some((a) => a.unterdrueckt && weg.some((s) => passt(s.matchers, a.labels))),
		() => true
	);
	return { ids: weg.map((s) => s.id).join(','), noch_stumm };
}

/** Bis zu einem Ende, das die Seite nennt, nicht um eine Stunde: Kommt der Auftrag zweimal an, ist es trotzdem nur eine. */
export async function verlaengern_aus(form: FormData) {
	const bis = zeit_aus(form, 'bis');
	ende_pruefen(bis);
	const enden = await jeden(await gemeinte(form), (s) => verlaengern(s.id, bis));
	const spaetestens = Math.max(0, ...enden.map((e) => e?.getTime() ?? 0));
	if (!spaetestens) throw inzwischen_anders();
	return { bis: new Date(spaetestens).toISOString() };
}

/** „Rückgängig“ nach dem Aufheben: dieselben Schaltungen bis zum alten Ende. */
export async function wiederherstellen_aus(form: FormData) {
	const ab = form.get('ab') ? zeit_aus(form, 'ab') : undefined;
	await jeden(kennungen(form), (id) => wiederherstellen(id, zeit_aus(form, 'bis'), ab));
	return { erledigt: true };
}

/** „Rückgängig“ nach dem Stummschalten: Das Formular nennt die eigenen Schaltungen und ihr Ende. */
export async function zuruecknehmen(form: FormData) {
	const weg = await jeden(kennungen(form), (id) => aufheben(id, zeit_aus(form, 'bis')));
	if (!weg.includes(true)) throw inzwischen_anders();
	return { erledigt: true };
}

export const ist_wartung = (s: Stummschaltung) => s.comment === WARTUNG_KOMMENTAR || kommentar_lesen(s.comment) !== null;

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
	const neue = await stummschalten({
		abgleicher: [{ name: 'alertname', value: '.+', isRegex: true }, ...SCHUTZ, ...(o.kritisch ? [] : [OHNE_KRITISCH])],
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
