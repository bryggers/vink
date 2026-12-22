import type { RequestHandler } from './$types';
import { WARTUNG_KOMMENTAR } from '#lib/stumm';
import { kommentar_lesen } from '#lib/wartung';
import { aktive, einzeln } from '#lib/server/alarme';
import { antworten, ganze_zahl, objekt, text_feld, wer } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { alarm_stummschalten, passt, stummschaltungen } from '#lib/server/stummschaltungen';
import { laufende_wartung, nachziehen } from '#lib/server/wartung';

const nicht_da = (f: unknown): never => {
	console.error('[stumm] Alertmanager:', (f as Error).message);
	throw new EingabeFehler('Alertmanager ist gerade nicht erreichbar.', 503);
};

export const GET: RequestHandler = antworten(async () => {
	const [alle, feuernd] = await Promise.all([stummschaltungen().catch(nicht_da), aktive()]);
	const offen = alle.filter((s) => s.status.state !== 'expired').sort((x, y) => x.endsAt.localeCompare(y.endsAt));
	return {
		wartung: laufende_wartung(offen),
		stumm: offen.map((s) => {
			const anlass = s.comment === WARTUNG_KOMMENTAR ? 'Wartung' : kommentar_lesen(s.comment)?.anlass;
			const name = s.matchers.find((m) => m.name === 'alertname' && !m.isRegex && m.isEqual !== false)?.value;
			return {
				id: s.id,
				// Wie in der Mitteilung, wenn ein feuernder Alarm die Überschrift kennt.
				titel: anlass ?? feuernd.find((a) => passt(s.matchers, a.labels))?.annotationen.summary ?? name ?? 'Mehrere Alarme',
				von: new Date(s.startsAt).toISOString(),
				bis: new Date(s.endsAt).toISOString(),
				geplant: s.status.state === 'pending',
				wartung: anlass !== undefined,
				wer: s.createdBy
			};
		})
	};
});

/** Ein Alarm, alle seiner Art, oder eine Art, die gerade gar nicht feuert. */
export const POST: RequestHandler = antworten(async (e) => {
	const d = await objekt(e.request);
	const bis = new Date(Date.now() + ganze_zahl(d.minuten, 'minuten', 1, 43_200) * 60_000);
	const name = text_feld(d.name, 'name');
	if ((d.alarm_id === undefined || d.alarm_id === null) === (name === null)) throw new EingabeFehler('Bitte entweder „alarm_id“ oder „name“ angeben.');
	if (d.umfang !== undefined && d.umfang !== 'dieser' && d.umfang !== 'alle') throw new EingabeFehler('„umfang“ kennt nur dieser und alle.');
	const a = name ? { name, labels: {}, zustand: 'feuert' } : await einzeln(ganze_zahl(d.alarm_id, 'alarm_id', 1, 2 ** 31 - 1));
	if (!a) throw new EingabeFehler('Diesen Alarm gibt es nicht (mehr).', 404);
	if (a.zustand !== 'feuert') throw new EingabeFehler('Dieser Alarm ist schon behoben.', 409);
	const id = await alarm_stummschalten(a, name || d.umfang === 'alle' ? 'alle' : 'dieser', bis, wer(e)).catch(nicht_da);
	await nachziehen();
	return { id, bis: bis.toISOString() };
});
