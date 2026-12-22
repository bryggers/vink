import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ueberschrift, zeile } from '#lib/alarm';
import { aktive } from '#lib/server/alarme';
import { absender_kennung } from '#lib/server/api_schluessel';
import { antworten, koerper } from '#lib/server/api_v1';
import { stand_lesen, stand_uebernehmen } from '#lib/server/eingang';

/** Was gerade feuert, etwa für einen Sensor in Home Assistant (docs/api.md). */
export const GET: RequestHandler = antworten(async ({ url }) => {
	const alarme = await aktive();
	const laut = alarme.filter((a) => !a.unterdrueckt);
	return {
		jetzt: new Date().toISOString(),
		zahlen: { alle: alarme.length, laut: laut.length, kritisch: laut.filter((a) => a.schwere === 'critical').length },
		alarme: alarme.map((a) => ({
			id: a.id,
			name: a.name,
			titel: ueberschrift(a),
			text: zeile(a),
			schwere: a.schwere,
			stumm: a.unterdrueckt,
			beginn: a.beginn.toISOString(),
			labels: a.labels,
			link: `${url.origin}/alarm/${a.id}`
		}))
	};
});

/** Der volle Stand eines Absenders: Was fehlt, ist behoben. */
export const PUT: RequestHandler = async (e) => {
	const s = e.locals.schluessel;
	// Eine Sitzung im Browser hat keinen eigenen Stand, den sie melden könnte.
	if (!s) return json({ fehler: 'Melden geht nur mit einem Schlüssel.' }, { status: 401 });
	return antworten(async ({ request }) => stand_uebernehmen(absender_kennung(s.id), stand_lesen(await koerper(request))))(e);
};
