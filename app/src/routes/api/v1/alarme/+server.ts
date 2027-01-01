import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { aktive, gesichert_um, verlauf, zahl_gilt } from '#lib/server/alarme';
import { absender_kennung, verlangen } from '#lib/server/api_schluessel';
import { alarm_json, antworten, ganze_zahl, koerper } from '#lib/server/api_v1';
import { stand_lesen, stand_uebernehmen } from '#lib/server/eingang';
import { EingabeFehler } from '#lib/server/fehler';

/** Was gerade feuert, auf Wunsch auch, was war (docs/api.md). */
export const GET: RequestHandler = antworten(async (e) => {
	const zustand = e.url.searchParams.get('zustand') ?? 'feuert';
	if (zustand !== 'feuert' && zustand !== 'alle') throw new EingabeFehler('„zustand“ kennt nur feuert und alle.');
	if (zustand === 'alle') verlangen(e.locals.schluessel, 'verlauf');
	// Vor den Alarmen: Ein Abgleich, der dazwischenkommt, hat sie nicht bestätigt.
	const stand = { gilt: await zahl_gilt(), stand_um: (await gesichert_um())?.toISOString() ?? null };
	const jetzt = await aktive();
	const laut = jetzt.filter((a) => !a.unterdrueckt);
	const von = (s: string) => laut.filter((a) => a.schwere === s).length;
	let liste = jetzt;
	if (zustand === 'alle') {
		const juengst = await verlauf(ganze_zahl(e.url.searchParams.get('tage') ?? 7, 'tage', 1, 365));
		// Was noch feuert, gehört dazu, auch wenn es länger her begann.
		const da = new Set(juengst.map((a) => a.id));
		liste = [...juengst, ...jetzt.filter((a) => !da.has(a.id)).sort((x, y) => y.beginn.getTime() - x.beginn.getTime())];
	}
	return {
		jetzt: new Date().toISOString(),
		zahlen: { alle: jetzt.length, laut: laut.length, kritisch: von('critical'), warnung: von('warning'), info: von('info'), stumm: jetzt.length - laut.length, ...stand },
		alarme: liste.map((a) => alarm_json(a, e))
	};
});

/** Der volle Stand eines Absenders: Was fehlt, ist behoben. */
export const PUT: RequestHandler = async (e) => {
	const s = e.locals.schluessel;
	// Eine Sitzung im Browser hat keinen eigenen Stand, den sie melden könnte.
	if (!s) return json({ fehler: 'Melden geht nur mit einem Schlüssel.' }, { status: 401 });
	return antworten(async ({ request }) => {
		verlangen(s, 'melden');
		return stand_uebernehmen(absender_kennung(s.id), stand_lesen(await koerper(request)));
	})(e);
};
