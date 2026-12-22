import type { PageServerLoad } from './$types';
import { bereiche_bilden } from '#lib/bereiche';
import { je_bereich, regel_finden, sortieren } from '#lib/regeln';
import { am_lautesten } from '#lib/server/alarme';
import { eigene_bereiche } from '#lib/server/bereiche';
import { kurz, laufende_wenn_da, quelle_name, regeln_verbunden, regelwerk } from '#lib/server/regeln';

const LAUTESTE = 5;

export const load: PageServerLoad = async ({ depends }) => {
	depends('app:alarme');
	depends('app:regeln');
	const leer = { regeln: [], bereiche: [], lautest: [], quelle: 'Die Quelle', eigene: false, jetzt: new Date().toISOString() };
	if (!(await regeln_verbunden())) return { stand: 'fehlt' as const, ...leer };
	let werk;
	try {
		werk = await regelwerk();
	} catch (f) {
		console.warn('[regeln]', f instanceof Error ? f.message : f);
		return { stand: 'stumm' as const, ...leer };
	}
	const [laufend, eigene, oft] = await Promise.all([laufende_wenn_da(), eigene_bereiche(), am_lautesten(30).catch(() => [])]);
	const liste = werk.regeln.map((r) => kurz(r, werk.art, laufend));
	/*
	 * Am lautesten: nur Alarme aus Regeln. Trägt der Alarm seine Gruppe
	 * (vmalert), darf die Regel inzwischen weg sein; ohne Gruppe weiß
	 * niemand, ob es je eine gab, dann zählt nur, was es noch gibt.
	 */
	const lautest = oft
		.map((l) => {
			const r = regel_finden(werk.regeln, { name: l.name, labels: l.gruppe ? { alertgroup: l.gruppe } : {} });
			return { name: l.name, gruppe: r?.gruppe ?? l.gruppe, titel: r?.titel ?? l.name, n: l.n, gibt_es: r !== null };
		})
		.filter((l): l is typeof l & { gruppe: string } => l.gruppe !== null)
		.slice(0, LAUTESTE);
	return {
		stand: 'da' as const,
		regeln: sortieren(liste),
		bereiche: je_bereich(liste, bereiche_bilden(eigene, liste.map((r) => r.gruppe))),
		lautest,
		quelle: quelle_name(werk.art),
		eigene: eigene.length > 0,
		jetzt: new Date().toISOString()
	};
};
