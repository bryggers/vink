import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { einheit, wertart, zerlegen } from '#lib/ausdruck';
import { bereiche_bilden } from '#lib/bereiche';
import { bereich_von, regel_aus_pfad, type Regelwerk } from '#lib/regeln';
import { bis, WARTUNG_KOMMENTAR } from '#lib/stumm';
import { kommentar_lesen } from '#lib/wartung';
import { abgleichen, aktive, haeufigkeit, je_tag, letzte_einer_regel } from '#lib/server/alarme';
import { eigene_bereiche } from '#lib/server/bereiche';
import { takt } from '#lib/server/eingang';
import { melden } from '#lib/server/live';
import { messwerte_zugang } from '#lib/server/messwerte';
import { laufende_wenn_da, quelle_name, regel_abgleicher, regel_link, regelwerk, stumm_fuer, stummbar, type Regel } from '#lib/server/regeln';
import { aufheben, stummschalten, wiederherstellen } from '#lib/server/stummschaltungen';

function regel_suchen(werk: Regelwerk, params: { gruppe: string; name: string }): Regel | null {
	const { name, nr } = regel_aus_pfad(params.name);
	return werk.regeln.find((x) => x.gruppe === params.gruppe && x.name === name && x.nr === nr) ?? null;
}

export const load: PageServerLoad = async ({ params, depends }) => {
	depends('app:alarme');
	depends('app:regeln');
	let werk: Regelwerk;
	try {
		werk = await regelwerk();
	} catch {
		error(503, 'Die Regeln lassen sich gerade nicht lesen.');
	}
	const r = regel_suchen(werk, params);
	if (!r) error(404, 'Diese Regel gibt es nicht (mehr).');
	const bereiche = bereiche_bilden(await eigene_bereiche(), werk.regeln.map((x) => x.gruppe));
	const schluessel = bereich_von(r.gruppe, bereiche);
	const bereich = bereiche.find((b) => b.schluessel === schluessel);

	const [feuernd, mal, tage, letzte, laufend, messwerte, link] = await Promise.all([
		aktive(),
		haeufigkeit(r.name),
		je_tag(30, r.name),
		letzte_einer_regel(r.name, r.gruppe, 8),
		laufende_wenn_da(),
		messwerte_zugang(),
		regel_link(r, werk.art)
	]);
	const z = zerlegen(r.ausdruck);
	const vorlagen = Object.values(r.annotationen);

	return {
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
						von: s.createdBy,
						art: art_der_schaltung(s.comment, r)
					})),
		stummbar: stummbar(r),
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

const regel_kommentar = (r: Pick<Regel, 'name' | 'gruppe' | 'nr'>) => `Vink: Regel ${r.gruppe}/${r.name}${r.nr ? `~${r.nr}` : ''}`;

const kennung = (v: FormDataEntryValue | null) => String(v ?? '').trim();

export const actions: Actions = {
	/** Die ganze Regel stumm, auch wenn sie gerade ruhig ist. Nicht für die Regeln über Vink selbst. */
	stummschalten: async ({ params, request, locals }) => {
		const werk = await regelwerk().catch(() => null);
		const r = werk && regel_suchen(werk, params);
		if (!werk || !r) return fail(404, { fehler: 'Diese Regel gibt es nicht (mehr).' });
		if (!stummbar(r)) return fail(400, { fehler: 'Die Regeln über Vink selbst bleiben immer laut.' });
		const ende = bis(String((await request.formData()).get('dauer') ?? ''));
		if (!ende) return fail(400, { fehler: 'Unbekannte Dauer.' });
		try {
			const id = await stummschalten({
				abgleicher: regel_abgleicher(r, werk),
				bis: ende,
				von: locals.benutzer?.benutzername ?? 'vink',
				kommentar: regel_kommentar(r)
			});
			await abgleichen();
			await takt();
			melden();
			return { id, bis: ende.toISOString() };
		} catch (f) {
			console.error('[regel] stummschalten gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht angenommen.' });
		}
	},
	aufheben: async ({ request }) => {
		const id = kennung((await request.formData()).get('id'));
		try {
			await aufheben(id);
		} catch (f) {
			console.error('[regel] aufheben gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht aufgehoben.' });
		}
		await abgleichen();
		await takt();
		melden();
		return { erledigt: true };
	},
	/** Rückgängig nach dem Aufheben: dieselbe Schaltung bis zum alten Ende. */
	wiederherstellen: async ({ request }) => {
		const form = await request.formData();
		const ende = new Date(String(form.get('bis') ?? ''));
		try {
			await wiederherstellen(kennung(form.get('id')), ende);
		} catch (f) {
			console.error('[regel] wiederherstellen gescheitert:', f);
			return fail(502, { fehler: 'Die Stummschaltung ließ sich nicht wiederherstellen.' });
		}
		await abgleichen();
		await takt();
		melden();
		return { erledigt: true };
	}
};

/** Labels eines Alarms der Quelle gegen die in Vink: alle der Quelle müssen passen (Alertmanager darf welche ergänzen). */
function gleiche_labels(db: Record<string, string>, vm: Record<string, string>): boolean {
	return Object.entries(vm).every(([k, v]) => db[k] === v);
}
