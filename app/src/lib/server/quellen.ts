/** Wie es um die Quellen steht, für die Einstellungen. */
import { abgleich_stand } from './alarme';
import { db } from './db';
import { pushAnmeldung } from './db/schema';
import { messwerte_zugang } from './messwerte';
import { quelle_name, regeln_verbunden, regelwerk } from './regeln';
import { ersatz_name, verbindung_zeigen, type Dienst } from './verbindungen';

export type Stand = { text: string; fehler: boolean };

export async function quellen_stand(): Promise<Record<Dienst, Stand>> {
	const ist = (text: string, fehler = false): Stand => ({ text, fehler });
	const [am, messwerte, ersatz, geraete] = await Promise.all([
		verbindung_zeigen('alertmanager'),
		verbindung_zeigen('messwerte'),
		verbindung_zeigen('ersatz'),
		db.$count(pushAnmeldung)
	]);
	const abgleich = abgleich_stand();
	const regeln = !(await regeln_verbunden())
		? ist('nicht verbunden')
		: await regelwerk()
				.then((w) => ist(`${quelle_name(w.art)}, ${w.regeln.length}\u00a0${w.regeln.length === 1 ? 'Regel' : 'Regeln'}`))
				.catch(() => ist('antwortet nicht', true));
	return {
		alertmanager: !am ? ist('nicht verbunden') : !abgleich ? ist('verbunden') : abgleich.ok ? ist('erreichbar') : ist('antwortet nicht', true),
		regeln,
		messwerte: messwerte ? ist('verbunden') : (await messwerte_zugang()) ? ist('wie die Regeln') : ist('nicht verbunden'),
		ersatz: !ersatz ? ist('aus') : geraete === 0 ? ist('in Benutzung') : ist('bereit')
	};
}

/** Eine Zeile für alles: Klemmt etwas, steht das da. */
export async function quellen_kurz(): Promise<Stand> {
	const s = await quellen_stand();
	if (s.alertmanager.fehler) return { text: 'Alertmanager antwortet nicht', fehler: true };
	if (s.regeln.fehler) return { text: 'Regeln antworten nicht', fehler: true };
	if (s.ersatz.text === 'in Benutzung') return { text: `${ersatz_name()} in Benutzung`, fehler: false };
	const da = [s.alertmanager, s.regeln, s.messwerte].filter((x) => x.text !== 'nicht verbunden').length;
	return { text: da ? 'verbunden' : 'nicht verbunden', fehler: false };
}
