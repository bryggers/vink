import { error, fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { regel_finden, regel_pfad } from '#lib/regeln';
import { bis } from '#lib/stumm';
import { ALERTMANAGER, abgleichen, beenden, einzeln, frueher, haeufigkeit, je_tag } from '#lib/server/alarme';
import { am_verbunden } from '#lib/server/alertmanager';
import { alarm } from '#lib/server/db/schema';
import { takt } from '#lib/server/eingang';
import { am_alarm_erledigen, erledigtes_zuruecknehmen, ist_was } from '#lib/server/erledigen';
import { EingabeFehler } from '#lib/server/fehler';
import { kurve } from '#lib/server/kurve';
import { melden } from '#lib/server/live';
import { ist_rueckweg_art, pleje_karte } from '#lib/server/pleje';
import { quelle_link, quelle_name, regelwerk_wenn_da } from '#lib/server/regeln';
import { alarm_stummschalten, aufheben, passt, stummschaltungen } from '#lib/server/stummschaltungen';
import { pleje_zugang } from '#lib/server/verbund';

/** Wo der Alarm entstand, in Worten für den Link. */
function quelle_wort(link: string | null, art: 'vmalert' | 'prometheus', regel: boolean): string {
	if (link && /\/(grafana|alerting)\//.test(link)) return 'Grafana';
	return regel ? quelle_name(art) : 'der Quelle';
}

function id_lesen(roh: string): number {
	const id = Number(roh);
	if (!Number.isInteger(id) || id <= 0) error(404, 'Diesen Alarm gibt es nicht.');
	return id;
}

export const load: PageServerLoad = async ({ params, depends }) => {
	depends('app:alarme');
	const a = await einzeln(id_lesen(params.id));
	if (!a) error(404, 'Diesen Alarm gibt es nicht (mehr).');

	const [vorher, mal, tage, stumm, werk, verbunden, pleje] = await Promise.all([
		frueher(a.fingerabdruck, a.id),
		haeufigkeit(a.name),
		je_tag(30, a.name),
		stummschaltungen().catch(() => null),
		regelwerk_wenn_da(),
		am_verbunden(),
		pleje_zugang()
	]);
	const regel = regel_finden(werk.regeln, a);
	// Nur solange er feuert: Die Quelle kennt behobene Alarme nicht mehr.
	const link = a.zustand === 'feuert' ? await quelle_link(a.quelle, a.absender) : null;

	return {
		// Nicht abwarten: kommt gestreamt nach, die Seite steht vorher.
		kurve: kurve(a, '24h'),
		pleje: pleje && a.zustand === 'feuert' ? pleje_karte(a) : null,
		alarm: {
			id: a.id,
			name: a.name,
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
						.map((s) => ({ id: s.id, bis: s.endsAt, von: s.createdBy, kommentar: s.comment, alle: s.matchers.length === 1 })),
		jetzt: new Date().toISOString()
	};
};

export const actions: Actions = {
	stummschalten: async ({ params, request, locals }) => {
		const a = await einzeln(id_lesen(params.id));
		if (!a) return fail(404, { fehler: 'Diesen Alarm gibt es nicht (mehr).' });
		const form = await request.formData();
		const ende = bis(String(form.get('dauer') ?? ''));
		if (!ende) return fail(400, { fehler: 'Unbekannte Dauer.' });
		const umfang = form.get('umfang') === 'alle' ? 'alle' : 'dieser';
		try {
			await alarm_stummschalten(a, umfang, ende, locals.benutzer?.benutzername ?? 'vink');
		} catch (f) {
			console.error('[stumm] anlegen gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht angenommen.' });
		}
		await abgleichen();
		await takt();
		melden();
		return { erledigt: 'stumm' };
	},
	aufheben: async ({ request }) => {
		const id = String((await request.formData()).get('id') ?? '');
		try {
			await aufheben(id);
		} catch (f) {
			console.error('[stumm] aufheben gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht aufgehoben.' });
		}
		await abgleichen();
		await takt();
		melden();
		return { erledigt: 'laut' };
	},
	/** Was Pleje zu diesem Alarm kennt, gleich hier eintragen (lib/server/erledigen.ts). */
	pleje: async ({ params, request, locals }) => {
		const a = await einzeln(id_lesen(params.id));
		if (!a) return fail(404, { fehler: 'Diesen Alarm gibt es nicht (mehr).' });
		const was = (await request.formData()).get('was');
		if (!ist_was(was)) return fail(400, { fehler: 'Das kennt Vink nicht.' });
		try {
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
			await erledigtes_zuruecknehmen({ art, id }, String(form.get('stumm_id') ?? '') || null);
			return { erledigt: true };
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	/** Für Alarme, deren Absender keine Entwarnung mehr schickt. Meldet er sich wieder, feuert der Alarm neu. */
	beenden: async ({ params }) => {
		const a = await einzeln(id_lesen(params.id));
		if (!a || a.zustand !== 'feuert') return fail(404, { fehler: 'Dieser Alarm feuert nicht mehr.' });
		if (a.absender === ALERTMANAGER && (await am_verbunden())) return fail(409, { fehler: 'Diesen Alarm beendet Alertmanager.' });
		await beenden(eq(alarm.id, a.id));
		return { erledigt: 'beendet' };
	}
};
