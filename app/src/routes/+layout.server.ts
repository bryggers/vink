import type { LayoutServerLoad } from './$types';
import { zahl_aktiv } from '#lib/server/alarme';
import { bild_adresse } from '#lib/server/benutzerbild';
import { db } from '#lib/server/db';
import { benutzerBild } from '#lib/server/db/schema';
import { eq } from 'drizzle-orm';

export const load: LayoutServerLoad = async ({ locals, depends, cookies }) => {
	depends('app:alarme');
	// Seitenleiste ab 1100 px offen oder eingeklappt (+layout.svelte), vom Gerät gemerkt.
	const seitenleiste: 'auf' | 'zu' = cookies.get('vink_seitenleiste') === 'zu' ? 'zu' : 'auf';
	if (!locals.benutzer) return { benutzer: null, aktiv: { alle: 0, laut: 0, kritisch: 0 }, seitenleiste };
	const [bild] = await db
		.select({ geholtAm: benutzerBild.geholtAm })
		.from(benutzerBild)
		.where(eq(benutzerBild.benutzerId, locals.benutzer.id));
	return {
		benutzer: {
			bild: bild_adresse(locals.benutzer.id, bild?.geholtAm),
			id: locals.benutzer.id,
			anzeigename: locals.benutzer.anzeigename,
			benutzername: locals.benutzer.benutzername
		},
		aktiv: await zahl_aktiv(),
		seitenleiste
	};
};
