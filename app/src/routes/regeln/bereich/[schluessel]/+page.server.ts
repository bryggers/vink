import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { bereiche_bilden } from '#lib/bereiche';
import { sortieren } from '#lib/regeln';
import { eigene_bereiche } from '#lib/server/bereiche';
import { kurz, laufende_wenn_da, regelwerk } from '#lib/server/regeln';

export const load: PageServerLoad = async ({ params, depends, locals: { frische, zweifel } }) => {
	depends('app:alarme');
	let werk;
	try {
		werk = await regelwerk(zweifel);
	} catch {
		error(503, 'Die Regeln lassen sich gerade nicht lesen.');
	}
	const laufend = await laufende_wenn_da();
	const liste = werk.regeln.map((r) => kurz(r, werk.art, laufend));
	const b = bereiche_bilden(await eigene_bereiche(), liste.map((r) => r.gruppe)).find((x) => x.schluessel === params.schluessel);
	if (!b) error(404, 'Diesen Bereich gibt es nicht mehr.');
	const drin = liste.filter((r) => b.gruppen.includes(r.gruppe));
	// Je Gruppe ein Abschnitt, Gruppen mit Auffälligem zuerst.
	const gruppen = [...new Set(drin.map((r) => r.gruppe))]
		.map((g) => ({ name: g, regeln: sortieren(drin.filter((r) => r.gruppe === g)) }))
		.sort((x, y) => {
			const laut = (g: typeof x) => g.regeln.some((r) => r.zustand !== 'ruhig' || r.fehler);
			return Number(laut(y)) - Number(laut(x)) || x.name.localeCompare(y.name, 'de');
		});
	return { frische, bereich: { schluessel: b.schluessel, name: b.name }, gruppen, jetzt: new Date().toISOString() };
};
