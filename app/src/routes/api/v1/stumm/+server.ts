import type { RequestHandler } from './$types';
import { WARTUNG_KOMMENTAR } from '#lib/stumm';
import { kommentar_lesen } from '#lib/wartung';
import { aktive, einzeln } from '#lib/server/alarme';
import { darf, verlangen } from '#lib/server/api_schluessel';
import { antworten, ganze_zahl, objekt, text_feld, wer } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { alarm_stummschalten } from '#lib/server/alarm_stumm';
import { passt, stummschaltungen } from '#lib/server/stummschaltungen';
import { laufende_wartung, nachziehen } from '#lib/server/wartung';

const nicht_da = (f: unknown): never => {
	if (f instanceof EingabeFehler) throw f;
	console.error('[stumm] Alertmanager:', (f as Error).message);
	throw new EingabeFehler('Alertmanager ist gerade nicht erreichbar.', 503);
};

export const GET: RequestHandler = antworten(async ({ locals }) => {
	const details = darf(locals.schluessel, 'details');
	const [alle, feuernd] = await Promise.all([stummschaltungen().catch(nicht_da), details ? aktive() : []]);
	const offen = alle.filter((s) => s.status.state !== 'expired').sort((x, y) => x.endsAt.localeCompare(y.endsAt));
	const wartung = laufende_wartung(offen);
	return {
		wartung: wartung && !details ? { bis: wartung.bis, auch_kritisches: wartung.auch_kritisches } : wartung,
		stumm: offen.map((s) => {
			const anlass = s.comment === WARTUNG_KOMMENTAR ? 'Wartung' : kommentar_lesen(s.comment)?.anlass;
			const name = s.matchers.find((m) => m.name === 'alertname' && !m.isRegex && m.isEqual !== false)?.value;
			return {
				id: s.id,
				von: new Date(s.startsAt).toISOString(),
				bis: new Date(s.endsAt).toISOString(),
				geplant: s.status.state === 'pending',
				wartung: anlass !== undefined,
				...(details ? {
					titel: anlass ?? feuernd.find((a) => passt(s.matchers, a.labels))?.annotationen.summary ?? name ?? 'Mehrere Alarme',
					wer: s.createdBy
				} : {})
			};
		})
	};
});

/** Ein Alarm, alle seiner Art, oder eine Art, die gerade gar nicht feuert. */
export const POST: RequestHandler = antworten(async (e) => {
	const s = e.locals.schluessel;
	verlangen(s, 'stumm');
	const d = await objekt(e.request);
	const bis = new Date(Date.now() + ganze_zahl(d.minuten, 'minuten', 1, 43_200) * 60_000);
	const name = text_feld(d.name, 'name');
	if ((d.alarm_id === undefined || d.alarm_id === null) === (name === null)) throw new EingabeFehler('Bitte entweder „alarm_id“ oder „name“ angeben.');
	if (d.umfang !== undefined && d.umfang !== 'dieser' && d.umfang !== 'alle') throw new EingabeFehler('„umfang“ kennt nur dieser und alle.');
	const a = name ? { name, labels: {} } : await einzeln(ganze_zahl(d.alarm_id, 'alarm_id', 1, 2 ** 31 - 1));
	if (!a) throw new EingabeFehler('Diesen Alarm gibt es nicht (mehr).', 404);
	const alle = name !== null || d.umfang === 'alle';
	const kritisch = darf(s, 'kritisch');
	if (!kritisch && (alle ? (await aktive()).some((x) => x.name === a.name && x.schwere === 'critical') : 'schwere' in a && a.schwere === 'critical')) {
		throw new EingabeFehler('Dieser Schlüssel darf kritische Alarme nicht stummschalten.', 403);
	}
	const r = await alarm_stummschalten(a, alle ? 'alle' : 'dieser', bis, wer(e), kritisch).catch(nicht_da);
	await nachziehen();
	return { id: r.id, bis: r.bis.toISOString() };
});
