/**
 * Einen Alarm stummschalten, und zwar genau den, den jemand vor sich hatte. War
 * der Auftrag lange unterwegs, brennt es vielleicht schon ein neues Mal, und davon
 * weiß der, der getippt hat, noch nichts.
 */
import { eq } from 'drizzle-orm';
import { OHNE_KRITISCH, type Abgleicher } from '#lib/wartung';
import { abgleichen, abgleich_stand, ALERTMANAGER, dieses_mal } from './alarme';
import { aktive_alarme, am_verbunden } from './alertmanager';
import { db } from './db';
import { alarm } from './db/schema';
import { EingabeFehler } from './fehler';
import { stummschalten, type Geschaltet } from './stummschaltungen';

/** Zu welchem Mal gehört, was da abgeschickt wurde (`mal` am Alarm)? Eine Seite von vor dem Update nennt keins, dann das erste. */
export const mal_lesen = (form: FormData) => Number(form.get('mal') ?? 1);
export const schon_behoben = () => new EingabeFehler('Dieser Alarm ist schon behoben.', 409);

/**
 * Für `stummschalten(…, noch)`: Genau dieser Alarm feuert, und zum `mal`. Mit
 * Alertmanager zählt, was er gerade sagt: Die Datenbank erfährt von einem neuen
 * Mal erst mit dem nächsten Webhook oder Abgleich. Antwortet er nicht, wirft es.
 */
export const feuert_noch = (id: number, mal?: number) => async () => {
	const [a] = await db.select().from(alarm).where(eq(alarm.id, id));
	if (a?.zustand !== 'feuert' || (mal !== undefined && a.mal !== mal)) throw schon_behoben();
	if (a.absender !== ALERTMANAGER || !(await am_verbunden())) return;
	const liste = await aktive_alarme();
	if (dieses_mal(a, liste)) return;
	// Die Seite soll gleich zeigen, was jetzt gilt.
	void abgleichen().catch(() => undefined);
	throw abgleich_stand()?.anlauf ? new EingabeFehler('Alertmanager ist erst seit Kurzem da und kennt diesen Alarm noch nicht.', 409) : schon_behoben();
};

/** Nur diesen oder alle seiner Art. Mit `id` nur, solange er feuert. */
export function alarm_stummschalten(
	a: { id?: number; mal?: number; name: string; labels: Record<string, string> },
	umfang: 'dieser' | 'alle',
	bis: Date,
	von: string,
	auch_kritisches = true
): Promise<Geschaltet> {
	const abgleicher: Abgleicher[] =
		umfang === 'alle' ? [{ name: 'alertname', value: a.name, isRegex: false }] : Object.entries(a.labels).map(([name, value]) => ({ name, value, isRegex: false }));
	// Auch ein einzelner Alarm ohne severity könnte später als kritisch wiederkommen.
	if (!auch_kritisches) abgleicher.push(OHNE_KRITISCH);
	return stummschalten({ abgleicher, bis, von, kommentar: umfang === 'alle' ? `Vink: alle ${a.name}` : `Vink: ${a.name}` }, a.id === undefined ? undefined : feuert_noch(a.id, a.mal));
}
