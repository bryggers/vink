import type { Actions } from '@sveltejs/kit';
import { gescheitert } from './fehler';
import { aufheben_aus, wiederherstellen_aus, zuruecknehmen } from './wartung';

/** Die Schaltung gehört zum Hinweis, auch wenn der Alarm inzwischen vorbei ist. */
export const schaltaktionen = {
	/** Mit `bis` als „Rückgängig“ nach dem Stummschalten. */
	aufheben: async ({ request }) => {
		const form = await request.formData();
		try {
			return await (form.has('bis') ? zuruecknehmen(form) : aufheben_aus(form));
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht aufgehoben.');
		}
	},
	wiederherstellen: async ({ request }) => {
		try {
			return await wiederherstellen_aus(await request.formData());
		} catch (f) {
			return gescheitert(f, 'Die Stummschaltung ließ sich nicht wiederherstellen.');
		}
	}
} satisfies Actions;
