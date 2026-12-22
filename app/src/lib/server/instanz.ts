/** Kennung dieser Instanz und was eingerichtet ist, für `GET /api/v1/info`. */
import { HAUSHALT_NAME } from '$app/env/private';
import { am_verbunden } from './alertmanager';
import { anmeldung_konfig } from './anmeldung_konfig';
import { db } from './db';
import { instanz } from './db/schema';
import { messwerte_zugang } from './messwerte';
import { push_bereit } from './push';
import { regeln_verbunden } from './regeln';
import { ha_verbunden, pleje_zugang } from './verbund';
import { zugang } from './verbindungen';
import paket from '../../../package.json' with { type: 'json' };

export const VERSION: string = paket.version;
/** Wo der Quelltext dieser Fassung liegt. Wer Vink verändert, trägt in package.json seine Adresse ein (AGPL, Abschnitt 13). */
export const QUELLTEXT: string = paket.homepage;

/** Legt die eine Zeile beim ersten Aufruf an. */
export async function instanz_id(): Promise<string> {
	await db.insert(instanz).values({ id: 1 }).onConflictDoNothing();
	const [z] = await db.select({ id: instanz.instanzId }).from(instanz);
	return z.id;
}

export async function instanz_info(link: string | null) {
	const [id, alertmanager, regeln, messwerte, ersatz, pleje, home_assistant] = await Promise.all([
		instanz_id(),
		am_verbunden(),
		regeln_verbunden(),
		messwerte_zugang(),
		zugang('ersatz'),
		pleje_zugang(),
		ha_verbunden()
	]);
	return {
		app: 'vink' as const,
		version: VERSION,
		instanz_id: id,
		haushalt_name: HAUSHALT_NAME ?? null,
		link,
		ha_pfad: null,
		funktionen: {
			alertmanager,
			regeln,
			messwerte: messwerte !== null,
			web_push: push_bereit(),
			ersatzweg: ersatz !== null,
			oidc: anmeldung_konfig().oidc !== null,
			pleje: pleje !== null,
			home_assistant
		}
	};
}
