import { fail } from '@sveltejs/kit';
import { and, asc, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { db } from '#lib/server/db';
import { apiSchluessel, benutzer, benutzerBild } from '#lib/server/db/schema';
import { bild_adresse } from '#lib/server/benutzerbild';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { einladung_anlegen, einladung_widerrufen, einladungen_offen } from '#lib/server/einladung';
import { ist_uuid } from '#lib/uuid';
import { passwort_link_anlegen, person_entfernen, person_zurueckholen, PersonFehler } from '#lib/server/personen';

/**
 * Personen und Einladungen (lib/server/einladung.ts). Jede angemeldete
 * Person darf einladen, offene Einladungen zurückziehen, andere entfernen
 * und zurückholen und für ein lokales Konto einen Link zum neuen Passwort
 * erzeugen (lib/server/personen.ts).
 */
export const load: PageServerLoad = async ({ locals }) => {
	const k = anmeldung_konfig();
	const personen = await db
		.select({
			id: benutzer.id,
			anzeigename: benutzer.anzeigename,
			benutzername: benutzer.benutzername,
			lokal: benutzer.passwortHash,
			oidc: benutzer.oidcSub,
			entferntAm: benutzer.entferntAm,
			geholtAm: benutzerBild.geholtAm
		})
		.from(benutzer)
		.leftJoin(benutzerBild, eq(benutzerBild.benutzerId, benutzer.id))
		.orderBy(asc(benutzer.angelegtAm));
	const schluessel = await db.select({ name: apiSchluessel.name, von: apiSchluessel.angelegtVon }).from(apiSchluessel).where(and(isNotNull(apiSchluessel.angelegtVon), isNull(apiSchluessel.fuer), ne(apiSchluessel.bereich, 'klopfen')));
	const zeile = (p: (typeof personen)[number]) => ({
		id: p.id,
		anzeigename: p.anzeigename,
		benutzername: p.benutzername,
		bildUrl: bild_adresse(p.id, p.geholtAm),
		art: p.lokal ? 'Passwort' : p.oidc ? (k.oidc?.name ?? 'SSO') : null,
		// Ein Link zum neuen Passwort nützt nur, wenn lokale Konten an sind.
		passwort: !!p.lokal && k.lokal,
		/** Von Hand angelegt. Sie gehören der Instanz und gelten weiter, wenn die Person geht. */
		schluessel: schluessel.filter((s) => s.von === p.id).map((s) => s.name)
	});
	return {
		ich: locals.benutzer?.id ?? null,
		personen: personen.filter((p) => !p.entferntAm).map(zeile),
		entfernt: personen
			.filter((p) => p.entferntAm)
			.map((p) => ({ ...zeile(p), seit: p.entferntAm!.toISOString() })),
		einladungen: (await einladungen_offen()).map((e) => ({
			id: e.id,
			von: e.von,
			bis: e.laeuftAbAm.toISOString()
		}))
	};
};

export const actions: Actions = {
	/** Der Link kommt genau einmal zurück, gespeichert ist nur sein Hash. */
	einladen: async ({ locals, url }) => {
		if (!locals.benutzer) return fail(401);
		const { token, bis } = await einladung_anlegen(locals.benutzer.id);
		return { einladung: { adresse: `${url.origin}/einladung/${token}`, bis: bis.toISOString() } };
	},

	entfernen: async ({ request, locals }) => personen_aktion(request, locals, async (id, ich) => {
		const b = await person_entfernen(id, ich);
		return { entfernt: b.anzeigename };
	}),

	zurueckholen: async ({ request, locals }) => personen_aktion(request, locals, async (id, ich) => {
		const b = await person_zurueckholen(id, ich);
		return { zurueckgeholt: b.anzeigename };
	}),

	/** Wie bei Einladungen: Der Link kommt genau einmal zurück. */
	passwort_link: async ({ request, locals, url }) => personen_aktion(request, locals, async (id, ich) => {
		const { token, bis, anzeigename } = await passwort_link_anlegen(id, ich);
		return { passwort_link: { adresse: `${url.origin}/passwort/${token}`, bis: bis.toISOString(), fuer: anzeigename } };
	}),

	widerrufen: async ({ request, locals }) => {
		if (!locals.benutzer) return fail(401);
		const id = String((await request.formData()).get('id') ?? '');
		if (!ist_uuid(id) || !(await einladung_widerrufen(id))) return fail(404, { fehler: 'Diese Einladung gibt es nicht mehr.' });
		return { widerrufen: true };
	}
};

async function personen_aktion<T>(
	request: Request,
	locals: App.Locals,
	tun: (id: string, ich: string) => Promise<T>
) {
	if (!locals.benutzer) return fail(401);
	const id = String((await request.formData()).get('id') ?? '');
	if (!ist_uuid(id)) return fail(404, { fehler: 'Diese Person gibt es nicht mehr.' });
	try {
		return await tun(id, locals.benutzer.id);
	} catch (f) {
		if (f instanceof PersonFehler) return fail(f.status, { fehler: f.message });
		throw f;
	}
}
