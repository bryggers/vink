import { fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { SITZUNGS_COOKIE } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { benutzerBild } from '#lib/server/db/schema';
import { passwort_aendern, PasswortFehler } from '#lib/server/profil';

/** Eigenes Bild und Passwort (lib/server/profil.ts). */
export const load: PageServerLoad = async ({ locals }) => {
	const b = locals.benutzer!;
	const [bild] = await db.select({ eigen: benutzerBild.eigen }).from(benutzerBild).where(eq(benutzerBild.benutzerId, b.id));
	return {
		lokal: !!b.passwortHash,
		anbieter: b.oidcSub ? (anmeldung_konfig().oidc?.name ?? null) : null,
		eigenes_bild: bild?.eigen ?? false
	};
};

export const actions: Actions = {
	passwort: async ({ request, locals, cookies }) => {
		if (!locals.benutzer) return fail(401);
		const d = await request.formData();
		const feld = (name: string) => String(d.get(name) ?? '');
		try {
			const beendet = await passwort_aendern(locals.benutzer, feld('alt'), feld('neu'), cookies.get(SITZUNGS_COOKIE), feld('endpunkt'));
			return { beendet };
		} catch (f) {
			if (f instanceof PasswortFehler) return fail(400, { fehler: f.message, feld: f.feld });
			throw f;
		}
	}
};
