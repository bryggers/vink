import { error, fail } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { benannt } from '#lib/alarm';
import { zerlegen } from '#lib/ausdruck';
import { regel_finden, regel_pfad } from '#lib/regeln';
import { bis } from '#lib/stumm';
import { aktive, ALERTMANAGER, beenden, einzeln, frueher, haeufigkeit, je_tag } from '#lib/server/alarme';
import { am_verbunden } from '#lib/server/alertmanager';
import { alarm } from '#lib/server/db/schema';
import { am_alarm_erledigen, erledigtes_zuruecknehmen, ist_was } from '#lib/server/erledigen';
import { EingabeFehler, gescheitert, inzwischen_anders } from '#lib/server/fehler';
import { kurve } from '#lib/server/kurve';
import { messwerte_zugang } from '#lib/server/messwerte';
import { anzeigenamen } from '#lib/server/personen';
import { ist_rueckweg_art, karte_zur_seite } from '#lib/server/pleje';
import { quelle_link, quelle_name, regelwerk_wenn_da } from '#lib/server/regeln';
import { alarm_stummschalten, mal_lesen, schon_behoben } from '#lib/server/alarm_stumm';
import { aufheben, passt, stummschaltungen } from '#lib/server/stummschaltungen';
import { pleje_zugang } from '#lib/server/verbund';
import { nachziehen } from '#lib/server/wartung';

/** Wo der Alarm entstand, in Worten für den Link. */
function quelle_wort(link: string | null, art: 'vmalert' | 'prometheus', regel: boolean): string {
	if (link && /\/(grafana|alerting)\//.test(link)) return 'Grafana';
	return regel ? quelle_name(art) : 'der Quelle';
}

function id_lesen(roh: string): number {
	const id = Number(roh);
	if (!Number.isInteger(id) || id <= 0) error(404, 'Diesen Alarm gibt es nicht mehr.');
	return id;
}

export const load: PageServerLoad = async ({ params, depends, locals }) => {
	depends('app:alarme');
	const a = await einzeln(id_lesen(params.id));
	if (!a) error(404, 'Diesen Alarm gibt es nicht mehr.');

	const [feuernd, vorher, mal, tage, stumm, werk, verbunden, messwerte, name_von, pleje] = await Promise.all([
		aktive(),
		frueher(a.fingerabdruck, a.id),
		haeufigkeit(a.name),
		je_tag(30, a.name),
		stummschaltungen().catch(() => null),
		regelwerk_wenn_da(),
		am_verbunden(),
		messwerte_zugang(),
		anzeigenamen(),
		pleje_zugang().then((z) => (z && a.zustand === 'feuert' ? karte_zur_seite(a) : null))
	]);
	const regel = regel_finden(werk.regeln, a);
	// Nur solange er feuert: Die Quelle kennt behobene Alarme nicht mehr.
	const link = a.zustand === 'feuert' ? await quelle_link(a.quelle, a.absender) : null;

	return {
		frische: locals.frische,
		// Nicht abwarten: kommt gestreamt nach, die Seite steht vorher und hält ihr den Platz frei. Ohne Regel oder Messwerte gibt es sicher keine.
		kurve: regel && messwerte ? kurve(a, '24h') : null,
		mit_schwelle: regel !== null && zerlegen(regel.ausdruck).schwelle !== null,
		// Karte, Versprechen oder nichts: So kennt es auch eine Seite, die vor dem letzten Update offen war. Neues steht daneben.
		pleje: pleje?.karte ?? null,
		pleje_vorerst: pleje?.vorerst ?? null,
		pleje_kommt: pleje?.kommt ?? false,
		alarm: {
			id: a.id,
			mal: a.mal,
			name: a.name,
			heisst: benannt(a, feuernd.filter((x) => x.id !== a.id)),
			schwere: a.schwere,
			zustand: a.zustand,
			unterdrueckt: a.unterdrueckt,
			beginn: a.beginn.toISOString(),
			ende: a.ende?.toISOString() ?? null,
			labels: a.labels,
			annotationen: a.annotationen,
			meldungen: a.meldungen,
			regel: regel ? regel_pfad(regel) : null,
			quelle: link ? { link, name: quelle_wort(link, werk.art, regel !== null) } : null,
			// Mit Alertmanager endet er von selbst, sobald er dort weg ist.
			von_hand: a.zustand === 'feuert' && !(verbunden && a.absender === ALERTMANAGER)
		},
		frueher: vorher.map((f) => ({
			id: f.id,
			beginn: f.beginn.toISOString(),
			ende: f.ende?.toISOString() ?? null,
			zustand: f.zustand
		})),
		haeufigkeit: mal,
		je_tag: tage,
		stumm:
			stumm === null
				? null
				: stumm
						// Eine erst geplante Wartung schaltet noch nichts stumm.
						.filter((s) => s.status.state === 'active' && passt(s.matchers, a.labels))
						.map((s) => ({ id: s.id, bis: s.endsAt, von: name_von(s.createdBy), kommentar: s.comment, alle: s.matchers.length === 1 })),
		jetzt: new Date().toISOString()
	};
};

export const actions: Actions = {
	stummschalten: async ({ params, request, locals }) => {
		const a = await einzeln(id_lesen(params.id));
		if (!a) return fail(404, { fehler: 'Diesen Alarm gibt es nicht mehr.' });
		const form = await request.formData();
		const ende = bis(String(form.get('dauer') ?? ''));
		if (!ende) return fail(400, { fehler: 'Unbekannte Dauer.' });
		try {
			const { bis: gilt_bis } = await alarm_stummschalten({ ...a, mal: mal_lesen(form) }, form.get('umfang') === 'alle' ? 'alle' : 'dieser', ende, locals.benutzer?.benutzername ?? 'vink');
			await nachziehen();
			return { erledigt: 'stumm', bis: gilt_bis.toISOString() };
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht angenommen.');
		}
	},
	aufheben: async ({ request }) => {
		try {
			if (!(await aufheben(String((await request.formData()).get('id') ?? '')))) throw inzwischen_anders();
			await nachziehen();
			return { erledigt: 'laut' };
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht aufgehoben.');
		}
	},
	/** Was Pleje zu diesem Alarm kennt, gleich hier eintragen (lib/server/erledigen.ts). */
	pleje: async ({ params, request, locals }) => {
		const a = await einzeln(id_lesen(params.id));
		if (!a) return fail(404, { fehler: 'Diesen Alarm gibt es nicht mehr.' });
		const form = await request.formData();
		const was = form.get('was');
		if (!ist_was(was)) return fail(400, { fehler: 'Das kennt Vink nicht.' });
		try {
			if (a.mal !== mal_lesen(form)) throw schon_behoben();
			return await am_alarm_erledigen(a, was, locals.benutzer?.benutzername ?? 'vink');
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	pleje_zurueck: async ({ request }) => {
		const form = await request.formData();
		const art = form.get('art');
		const id = Number(form.get('id'));
		if (!ist_rueckweg_art(art) || !Number.isInteger(id) || id <= 0) return fail(400, { fehler: 'Das lässt sich nicht zurücknehmen.' });
		try {
			const stumm = String(form.get('stumm') ?? '');
			await erledigtes_zuruecknehmen({ art, id }, stumm ? { id: stumm, bis: new Date(String(form.get('bis') ?? '')) } : null);
			return { erledigt: true };
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	/** Für Alarme, deren Absender keine Entwarnung mehr schickt. Meldet er sich wieder, feuert der Alarm neu. */
	beenden: async ({ params, request }) => {
		const a = await einzeln(id_lesen(params.id));
		if (!a || a.zustand !== 'feuert' || a.mal !== mal_lesen(await request.formData())) return fail(404, { fehler: 'Dieser Alarm ist nicht mehr aktiv.' });
		if (a.absender === ALERTMANAGER && (await am_verbunden())) return fail(409, { fehler: 'Diesen Alarm beendet Alertmanager.' });
		await beenden(and(eq(alarm.id, a.id), eq(alarm.mal, a.mal)));
		return { erledigt: 'beendet' };
	}
};
