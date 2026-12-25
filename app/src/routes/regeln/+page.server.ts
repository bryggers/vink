import type { PageServerLoad } from './$types';
import { bereiche_bilden } from '#lib/bereiche';
import { je_bereich, regel_finden, sortieren } from '#lib/regeln';
import { am_lautesten } from '#lib/server/alarme';
import { eigene_bereiche } from '#lib/server/bereiche';
import { kurz, laufende_wenn_da, quelle_name, regeln_verbunden, regelwerk } from '#lib/server/regeln';

const LAUTESTE = 5;

export const load: PageServerLoad = async ({ depends, locals: { frische, zweifel } }) => {
	depends('app:alarme');
	const leer = { frische, regeln: [], bereiche: [], lautest: [], quelle: 'Die Quelle', eigene: false, jetzt: new Date().toISOString() };
	if (!(await regeln_verbunden())) return { stand: 'fehlt' as const, ...leer };
	let werk;
	try {
		werk = await regelwerk(zweifel);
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
	const je_regel = new Map<string, { name: string; gruppe: string; titel: string; n: number; gibt_es: boolean }>();
	for (const { name, gruppe: am_alarm, n } of oft) {
		const r = regel_finden(werk.regeln, { name, labels: am_alarm ? { alertgroup: am_alarm } : {} });
		const gruppe = r?.gruppe ?? am_alarm;
		if (gruppe === null) continue;
		// Kam er mal mit und mal ohne Gruppe, etwa aus zwei Quellen, ist es trotzdem eine Regel. Zweimal dieselbe bräche die Seite ab.
		const da = je_regel.get(`${gruppe}/${name}`);
		if (da) da.n += n;
		else je_regel.set(`${gruppe}/${name}`, { name, gruppe, titel: r?.titel ?? name, n, gibt_es: r !== null });
	}
	const lautest = [...je_regel.values()].sort((a, b) => b.n - a.n).slice(0, LAUTESTE);
	return {
		frische,
		stand: 'da' as const,
		regeln: sortieren(liste),
		bereiche: je_bereich(liste, bereiche_bilden(eigene, liste.map((r) => r.gruppe))),
		lautest,
		quelle: quelle_name(werk.art),
		eigene: eigene.length > 0,
		jetzt: new Date().toISOString()
	};
};
