import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { PageServerLoad } from './$types';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { db } from '#lib/server/db';
import { apiSchluessel, benutzer, bereich, einladung, pushAnmeldung } from '#lib/server/db/schema';
import { QUELLTEXT, VERSION } from '#lib/server/instanz';
import { push_bereit } from '#lib/server/push';
import { quellen_kurz } from '#lib/server/quellen';
import { ha_verbunden, pleje_zugang } from '#lib/server/verbund';

export const load: PageServerLoad = async ({ locals }) => {
	const b = locals.benutzer!;
	const [geraete, gesamt, quellen, schluessel, bereiche, personen, einladungen, pleje, home_assistant] = await Promise.all([
		db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, b.id)).orderBy(pushAnmeldung.angelegtAm),
		db.$count(pushAnmeldung),
		quellen_kurz(),
		// Der vom Anklopfen steht auch nicht in der Liste.
		db.$count(apiSchluessel, ne(apiSchluessel.bereich, 'klopfen')),
		db.$count(bereich),
		db.$count(benutzer, isNull(benutzer.entferntAm)),
		db.$count(einladung, and(isNull(einladung.eingeloestAm), gt(einladung.laeuftAbAm, new Date()))),
		pleje_zugang(),
		ha_verbunden()
	]);
	return {
		push_bereit: push_bereit(),
		push_schluessel: VAPID_PUBLIC_KEY ?? null,
		geraete_gesamt: gesamt,
		geraete: geraete.map((g) => ({
			id: g.id,
			endpunkt: g.endpunkt,
			name: g.geraetename ?? 'Gerät',
			umfang: g.umfang,
			entwarnungen: g.entwarnungen,
			ruhe: g.ruheVon !== null && g.ruheBis !== null ? { von: g.ruheVon, bis: g.ruheBis } : null,
			angelegt: g.angelegtAm.toISOString(),
			zuletzt: g.zuletztBenutztAm?.toISOString() ?? null,
			fehler: g.letzterFehler
		})),
		quellen,
		/** Verbundene Apps, durch Komma getrennt. */
		apps: [pleje && 'Pleje', home_assistant && 'Home Assistant'].filter(Boolean).join(', '),
		zahlen: { schluessel, bereiche, personen, einladungen },
		/** Woher das Konto kommt: Name des Anbieters, oder `null` bei einem lokalen Konto. */
		anbieter: b.oidcSub ? (anmeldung_konfig().oidc?.name ?? null) : null,
		version: VERSION,
		quelltext: QUELLTEXT
	};
};
