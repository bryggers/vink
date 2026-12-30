/**
 * Ein nachgebautes Pleje für die Tests. Es hält sich an dessen
 * Schnittstelle (Pleje docs/api.md) und meldet sich beim Verbinden auch
 * wirklich zurück: Es prüft den Schlüssel, den Vink ihm gibt, bei Vink.
 */
import { gegenstelle, type Anfrage } from './hilfe';

export const MELDER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
export const SCHLUESSEL = 'pleje_geheim';

const batterie = (x: Record<string, unknown> = {}) => ({
	id: MELDER,
	name: 'Bewegungsmelder Flur',
	stand: 4,
	zelltyp: 'AAA',
	anzahl: 2,
	gewechselt_am: '2025-11-03',
	leer: true,
	bald: false,
	still: false,
	still_seit_tagen: null,
	vorrat: 0,
	auf_der_liste: false,
	...x
});

const aufgabe = {
	id: 9,
	titel: 'Filter tauschen',
	art: 'intervall',
	wichtig: true,
	geraet: { id: 6, name: 'Lüftung', art: 'luft' },
	stand: 'ueberfaellig',
	faellig_am: '2026-12-16',
	tage: -6,
	text: 'seit 6 Tagen',
	rhythmus: 'halbjährlich',
	letzte: '2026-06-16',
	material: null,
	anleitung: { schritte: [], teilenummer: null, url: null },
	pfad: '/geraete/6'
};

export async function falsches_pleje(o: { bereich?: 'haushalt' | 'lesen'; instanz?: string; kennt_vink?: boolean; antwort?: Record<string, unknown>; vink_pruefen?: (a: { url: string; schluessel: string }) => Promise<boolean> } = {}) {
	/** Was gerade gilt; Tests ändern es zwischendurch. */
	const welt = {
		batterien: [batterie()],
		zettel: [{ typ: 'AAA', menge: 2, vorrat: 0, fehlt: 2, auf_der_liste: false }],
		styr: true,
		aus: false,
		/** Unter welcher Adresse Pleje im Browser steht. Mit `ORIGIN` ändert sie sich. */
		link: 'https://pleje.example.net' as string | null,
		/** Steht inzwischen ein anderes Pleje unter dieser Adresse? */
		instanz: o.instanz ?? 'pleje-1',
		langsam_ms: 0,
		rueckweg_gestoert: false,
		/** Was Pleje zu `gegenseitig` sagt: ob seine eigene letzte Anmeldung bei Vink geklappt hat. */
		angemeldet: true,
		/** Mit welchem Vink Pleje verbunden ist, wenn es das sagt. */
		vink_instanz: undefined as string | undefined,
		/** Läuft einmal vor der Antwort auf die erste Prüfung. */
		bei_info: null as (() => Promise<unknown>) | null,
		vink: null as { url: string; schluessel: string; melden: boolean } | null,
		neuer_schluessel: 'pleje_eigener',
		/** Läuft einmal, nachdem Pleje zugesagt hat und bevor die Antwort in Vink ankommt. */
		unterwegs: null as (() => Promise<unknown>) | null,
		/** Läuft einmal, bevor Pleje ein Trennen ausführt. */
		vor_dem_trennen: null as (() => Promise<unknown>) | null,
		/** Was statt Pleje auf das Trennen antwortet, etwa ein Proxy davor. */
		statt_trennen: null as { status: number; json: object } | null,
		/** Unter welcher Adresse Pleje niemanden findet, wenn Vink sich anmeldet. */
		erreicht_nicht: undefined as ((url: string) => boolean) | undefined
	};
	const gueltig = new Set([SCHLUESSEL]);

	const g = await gegenstelle(async (a: Anfrage) => {
		if (welt.aus) return { status: 503, json: { fehler: 'aus' } };
		if (welt.langsam_ms) await new Promise((f) => setTimeout(f, welt.langsam_ms));
		const s = a.kopf.authorization?.replace('Bearer ', '') ?? '';
		if (!gueltig.has(s)) return { status: 401, json: { fehler: 'Dieser Schlüssel gilt nicht (mehr).' } };
		if (o.bereich === 'lesen' && a.methode !== 'GET') return { status: 403, json: { fehler: 'Dieser Schlüssel darf nur lesen.' } };
		const d = a.koerper ? JSON.parse(a.koerper) : {};
		switch (`${a.methode} ${a.pfad}`) {
			case 'GET /api/v1/info': {
				const f = welt.bei_info;
				welt.bei_info = null;
				await f?.();
				return { json: { app: 'pleje', bereich: o.bereich ?? 'haushalt', version: '0.2.0', instanz_id: welt.instanz, haushalt_name: null, link: welt.link, ha_pfad: null, funktionen: { styr: welt.styr } } };
			}
			case 'GET /api/v1/batterien':
				return { json: { bekannt: true, styr: welt.styr, zahlen: {}, batterien: welt.batterien, zettel: welt.zettel } };
			case 'POST /api/v1/batterien/gewechselt':
				if (d.id !== MELDER) return { status: 404, json: { fehler: 'Dieses Gerät kennt Home Assistant nicht.' } };
				return { json: { wechsel_id: 3, name: 'Bewegungsmelder Flur', hinweise: ['Laut Styr ist keine AAA im Vorrat.'] } };
			case 'DELETE /api/v1/batteriewechsel/3':
				return { json: { id: 3, zurueckgenommen: true } };
			case 'POST /api/v1/batterien/auf-die-liste':
				welt.zettel = welt.zettel.map((z) => ({ ...z, auf_der_liste: true }));
				return { json: { eingetragen: [{ typ: 'AAA', menge: 2 }] } };
			case 'GET /api/v1/aufgaben/9':
				return { json: { aufgabe } };
			case 'POST /api/v1/aufgaben/9/erledigen':
				return { json: { erledigt_id: 7, titel: aufgabe.titel, am: '2026-12-22', naechste: { stand: 'spaeter', faellig_am: '2027-06-22', tage: 182, text: '22. Juni 2027' }, material: null } };
			case 'DELETE /api/v1/erledigt/7':
				return { json: { id: 7, zurueckgenommen: true } };
			case 'GET /api/v1/verbund':
				return { json: { home_assistant: {}, styr: {}, vink: { stand: welt.rueckweg_gestoert ? 'fehler' : welt.vink ? 'verbunden' : 'aus', url: welt.vink?.url ?? null, gegenseitig: Boolean(welt.vink) && welt.angemeldet, instanz_id: welt.vink_instanz, melden: welt.vink?.melden ?? true } } };
			case 'POST /api/v1/verbund': {
				if (o.antwort) return { json: o.antwort };
				if (o.kennt_vink === false) return { status: 400, json: { fehler: '„app“ kennt nur home_assistant und styr.' } };
				if (welt.erreicht_nicht?.(d.url)) return { status: 422, json: { fehler: 'Unter dieser Adresse antwortet niemand.' } };
				welt.vink = { url: d.url, schluessel: d.schluessel, melden: d.melden ?? true };
				let eigener = {};
				if (d.brauche_schluessel) {
					gueltig.add(welt.neuer_schluessel);
					eigener = { schluessel: welt.neuer_schluessel };
				}
				const f = welt.unterwegs;
				welt.unterwegs = null;
				await f?.();
				return { json: { app: 'pleje', instanz_id: o.instanz ?? 'pleje-1', version: '0.2.0', link: 'https://pleje.example.net', ha_pfad: null, gegenseitig: true, ...eigener } };
			}
			case 'DELETE /api/v1/verbund/vink': {
				const f = welt.vor_dem_trennen;
				welt.vor_dem_trennen = null;
				await f?.();
				if (welt.statt_trennen) return welt.statt_trennen;
				welt.vink = null;
				return { json: { app: 'vink', getrennt: true } };
			}
		}
		return undefined;
	});
	return Object.assign(g, { welt, batterie, gueltig });
}
