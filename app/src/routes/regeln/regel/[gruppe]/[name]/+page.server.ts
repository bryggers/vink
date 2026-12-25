import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { einheit, wertart, zerlegen } from '#lib/ausdruck';
import { bereiche_bilden } from '#lib/bereiche';
import { bereich_von, regel_aus_pfad, type Regelwerk } from '#lib/regeln';
import { bis, WARTUNG_KOMMENTAR } from '#lib/stumm';
import { kommentar_lesen } from '#lib/wartung';
import { aktive, haeufigkeit, je_tag, letzte_einer_regel } from '#lib/server/alarme';
import { eigene_bereiche } from '#lib/server/bereiche';
import { gescheitert } from '#lib/server/fehler';
import { messwerte_zugang } from '#lib/server/messwerte';
import { anzeigenamen } from '#lib/server/personen';
import { laufende_wenn_da, quelle_name, regel_abgleicher, regel_labels, regel_link, regelwerk, stumm_fuer, stummbar, trifft_auch, type Regel } from '#lib/server/regeln';
import { stummschalten } from '#lib/server/stummschaltungen';
import { aufheben_aus, nachziehen, wiederherstellen_aus, zuruecknehmen } from '#lib/server/wartung';

function regel_suchen(werk: Regelwerk, params: { gruppe: string; name: string }): Regel | null {
	const { name, nr } = regel_aus_pfad(params.name);
	return werk.regeln.find((x) => x.gruppe === params.gruppe && x.name === name && x.nr === nr) ?? null;
}

export const load: PageServerLoad = async ({ params, depends, locals }) => {
	depends('app:alarme');
	let werk: Regelwerk;
	try {
		werk = await regelwerk(locals.zweifel);
	} catch {
		error(503, 'Die Regeln lassen sich gerade nicht lesen.');
	}
	const r = regel_suchen(werk, params);
	if (!r) error(404, 'Diese Regel gibt es nicht mehr.');
	const bereiche = bereiche_bilden(await eigene_bereiche(), werk.regeln.map((x) => x.gruppe));
	const schluessel = bereich_von(r.gruppe, bereiche);
	const bereich = bereiche.find((b) => b.schluessel === schluessel);

	const [feuernd, mal, tage, letzte, laufend, messwerte, name_von, link] = await Promise.all([
		aktive(),
		haeufigkeit(r.name),
		je_tag(30, r.name),
		letzte_einer_regel(r.name, r.gruppe, 8),
		laufende_wenn_da(),
		messwerte_zugang(),
		anzeigenamen(),
		regel_link(r, werk.art)
	]);
	const z = zerlegen(r.ausdruck);
	const vorlagen = Object.values(r.annotationen);
	const andere = trifft_auch(r, werk);

	return {
		frische: locals.frische,
		regel: {
			gruppe: r.gruppe,
			name: r.name,
			nr: r.nr,
			titel: r.titel,
			schwere: r.schwere,
			zustand: r.zustand,
			fehler: r.fehler,
			wartezeit: r.wartezeit,
			halten: r.halten,
			intervall: r.intervall,
			zuletzt: r.zuletzt,
			ungeprueft: r.ungeprueft,
			datei: r.datei.split('/').pop() ?? r.datei,
			ausdruck: r.ausdruck,
			beschreibung: r.annotationen.description ?? r.annotationen.message ?? null,
			labels: Object.fromEntries(Object.entries(r.labels).filter(([k]) => k !== 'severity' && k !== 'quelle')),
			schwelle: z.schwelle,
			vergleich: z.vergleich,
			art: wertart(vorlagen),
			einheit: einheit(vorlagen),
			link,
			quelle: quelle_name(werk.art)
		},
		messwerte: messwerte !== null,
		// Was gerade feuert, mit dem Alarm in Vink, wenn es ihn gibt.
		alarme: r.alarme.map((a) => {
			const db = a.zustand === 'feuert' ? feuernd.find((f) => f.name === r.name && gleiche_labels(f.labels, a.labels)) : undefined;
			return { zustand: a.zustand, wert: a.wert, text: a.text, seit: a.seit, id: db?.id ?? null };
		}),
		bereich: bereich ? { schluessel: bereich.schluessel, name: bereich.name } : null,
		// Stummschaltungen, die die ganze Regel treffen. `null`: Alertmanager antwortet nicht.
		stumm:
			laufend === null
				? null
				: stumm_fuer(r, werk.art, laufend).map((s) => ({
						id: s.id,
						beginn: s.startsAt,
						bis: s.endsAt,
						von: name_von(s.createdBy),
						art: art_der_schaltung(s.comment, r)
					})),
		stummbar: stummbar(r),
		// Steht vorher da: Was dieselben Abgleicher sonst noch träfen.
		trifft_auch: andere.map((x) => ({ gruppe: x.gruppe, titel: x.titel, schwere: x.schwere })),
		// Ohne feste Schwere an der Regel: Steckt darunter vielleicht Kritisches, bleibt es laut, bis es jemand ausdrücklich will.
		kritisch_moeglich: !regel_labels(r, werk.art).severity && [r, ...andere].some((x) => x.schwere === 'critical' || x.labels.severity?.includes('{{')),
		haeufigkeit: mal,
		je_tag: tage,
		letzte: letzte.map((a) => ({
			id: a.id,
			beginn: a.beginn.toISOString(),
			ende: a.ende?.toISOString() ?? null,
			zustand: a.zustand,
			text: a.annotationen.description ?? null
		})),
		jetzt: new Date().toISOString()
	};
};

/** Woher eine Stummschaltung kommt, in Worten für die Zeile. */
function art_der_schaltung(kommentar: string, r: Regel): string {
	if (kommentar === WARTUNG_KOMMENTAR) return 'Wartung';
	const geplant = kommentar_lesen(kommentar);
	if (geplant) return `Wartung „${geplant.anlass}“`;
	if (kommentar === regel_kommentar(r)) return 'Diese Regel';
	if (kommentar === `Vink: alle ${r.name}`) return 'Alle dieser Art';
	return kommentar || 'Stummschaltung';
}

const regel_kommentar = (r: Pick<Regel, 'name' | 'gruppe'>) => `Vink: Regel ${r.gruppe}/${r.name}`;

export const actions: Actions = {
	/**
	 * Die ganze Regel stumm, auch wenn sie gerade ruhig ist. Nicht für die Regeln
	 * über Vink selbst. Welche gemeint ist, sagen Gruppe, Name und Schwere: Die
	 * Nummer in der Adresse zählt nur, die wievielte sie in der Quelle ist, und
	 * das ändert sich mit jeder Zeile, die dort jemand verschiebt.
	 */
	stummschalten: async ({ params, request, locals }) => {
		const form = await request.formData();
		const ende = bis(String(form.get('dauer') ?? ''));
		if (!ende) return fail(400, { fehler: 'Unbekannte Dauer.' });
		const werk = await regelwerk().catch(() => null);
		const { name } = regel_aus_pfad(params.name);
		if (!werk) return fail(503, { fehler: 'Die Regeln lassen sich gerade nicht lesen.' });
		const r = werk.regeln.find((x) => x.gruppe === params.gruppe && x.name === name && x.schwere === form.get('schwere'));
		if (!r) return fail(404, { fehler: 'Diese Regel gibt es nicht mehr.' });
		if (!stummbar(r)) return fail(400, { fehler: 'Die Regeln über Vink selbst bleiben immer laut.' });
		try {
			const s = await stummschalten({ abgleicher: regel_abgleicher(r, werk.art, form.get('kritisch') === '1'), bis: ende, von: locals.benutzer?.benutzername ?? 'vink', kommentar: regel_kommentar(r) });
			await nachziehen();
			return { id: s.neu ? s.id : null, bis: s.bis.toISOString() };
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht angenommen.');
		}
	},
	/** Mit `bis` als „Rückgängig“ nach dem Stummschalten. */
	aufheben: async ({ request }) => {
		const form = await request.formData();
		try {
			return await (form.has('bis') ? zuruecknehmen(form) : aufheben_aus(form));
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht aufgehoben.');
		}
	},
	wiederherstellen: async ({ request }) => {
		try {
			return await wiederherstellen_aus(await request.formData());
		} catch (f) {
			return gescheitert(f, 'Die Stummschaltung ließ sich nicht wiederherstellen.');
		}
	}
};

/** Labels eines Alarms der Quelle gegen die in Vink: alle der Quelle müssen passen (Alertmanager darf welche ergänzen). */
function gleiche_labels(db: Record<string, string>, vm: Record<string, string>): boolean {
	return Object.entries(vm).every(([k, v]) => db[k] === v);
}
