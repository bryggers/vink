/**
 * Der Verbund mit Pleje und Home Assistant (lib/server/verbund.ts), was am
 * Alarm steht und was sich dort erledigen lässt (lib/server/pleje.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db';
import { alarm, apiSchluessel, meldung, stummschaltung, verbindung, verbund } from '#lib/server/db/schema';
import { schluessel_anlegen, schluessel_aufloesen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { stand_uebernehmen } from '#lib/server/eingang';
import { am_alarm_erledigen, erledigtes_zuruecknehmen } from '#lib/server/erledigen';
import { EingabeFehler } from '#lib/server/fehler';
import { instanz_id } from '#lib/server/instanz';
import { auf_die_liste, aufgabe_erledigt, batterie_gewechselt, batterie_zusaetze, batterien_bereithalten, karte_zur_seite, pleje_karte, zuruecknehmen } from '#lib/server/pleje';
import { verlaengern } from '#lib/server/stummschaltungen';
import { ANLAUF_S, bei_pleje_anmelden, ha_annehmen, ha_stand, pleje_annehmen, pleje_stand, pleje_verbinden, pleje_zugang, verbund_nachholen, verbund_trennen } from '#lib/server/verbund';
import { verbinden as verbindung_verbinden, zugang } from '#lib/server/verbindungen';
import { adresse_glatt, im_browser_erreichbar, link_glatt, pleje_deuten } from '../src/lib/verbund';
import { tag_schluessel } from '../src/lib/zeit';
import { falsches_pleje, MELDER, SCHLUESSEL } from './falsches_pleje';
import { gegenstelle, leeren } from './hilfe';

const VINK = 'https://vink.example.net';
const NUR_LESEN = { status: 403, json: { fehler: 'Dieser Schlüssel darf nur lesen.' } };

let p: Awaited<ReturnType<typeof falsches_pleje>>;
const offen: { zu: () => Promise<unknown> }[] = [];
async function pleje(o?: Parameters<typeof falsches_pleje>[0]) {
	const x = await falsches_pleje(o);
	offen.push(x);
	return x;
}

beforeEach(async () => {
	await leeren();
	// Vergisst auch, was von Pleje zwischengespeichert ist.
	await verbund_trennen('pleje');
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	// Vink läuft schon eine Weile.
	vi.spyOn(process, 'uptime').mockReturnValue(3600);
	p = await pleje();
});
afterEach(async () => {
	vi.restoreAllMocks();
	await verbund_trennen('pleje');
	for (const x of offen.splice(0)) await x.zu();
});

const verbinden = (x: Partial<Parameters<typeof pleje_verbinden>[0]> = {}) => pleje_verbinden({ url: p.url, schluessel: SCHLUESSEL, melden: true, ...x }, VINK);
const fehler = async (f: Promise<unknown>) => {
	const e = await f.then(() => null).catch((x) => x);
	expect(e).toBeInstanceOf(EingabeFehler);
	return e as EingabeFehler;
};
const anfragen = (methode: string, pfad: string) => p.anfragen.filter((a) => a.methode === methode && a.pfad === pfad);

describe('Pleje in Vink eintragen', () => {
	it('verbindet beide Seiten mit einer Eingabe', async () => {
		expect(await verbinden()).toEqual({ gegenseitig: true });
		expect(p.welt.vink).toMatchObject({ url: VINK, melden: true });

		// Der Schlüssel für Pleje darf nur melden und gehört erkennbar zum Verbund.
		expect(await schluessel_aufloesen(p.welt.vink!.schluessel)).toMatchObject({ name: 'Pleje', bereich: 'melden', fuer: 'pleje' });
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', url: p.url, gegenseitig: true, melden: true, styr: true, link: 'https://pleje.example.net' });
	});

	it.each(['/app/1234_pleje', '/api/hassio_ingress/beispiel/', '/hassio/ingress/1234_pleje', '/ingress/pleje', '/58ade7f9_pleje'])('schickt keinen Pleje-Schlüssel an Home Assistant (%s)', async (pfad) => {
		expect(adresse_glatt(p.url + pfad)).toBeNull();
		expect((await fehler(verbinden({ url: p.url + pfad }))).message).toContain('freigegebenen Port');
		expect(p.anfragen).toEqual([]);
		expect(await pleje_zugang()).toBeNull();
	});

	it.each([{}, { app: 'pleje', gegenseitig: false }, { app: 'styr', gegenseitig: true }, { app: 'pleje', instanz_id: 'anderer-haushalt', gegenseitig: true }])('verlangt eine Bestätigung von Pleje (%j)', async (antwort) => {
		p = await pleje({ antwort });
		expect(await verbinden()).toEqual({ gegenseitig: false, grund: 'Pleje hat die Verbindung zu Vink nicht bestätigt.' });
		expect(await pleje_stand()).toMatchObject({ gegenseitig: false });
		expect(await db.select().from(apiSchluessel)).toEqual([]);
	});

	it('meldet den verlorenen Rückweg, auch wenn Pleje selbst noch antwortet', async () => {
		await verbinden();
		p.welt.vink = null;
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false });
		// Nach dem Reparieren kann der bestehende Zugang weiterverwendet werden.
		expect(await verbinden({ schluessel: null })).toEqual({ gegenseitig: true });
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true });
	});

	it('beachtet eine vorübergehende Störung bei Pleje, ohne die Verbindung zu löschen', async () => {
		await verbinden();
		p.welt.rueckweg_gestoert = true;
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false });
		p.welt.rueckweg_gestoert = false;
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true });
	});

	it('nennt den Rückweg nicht verloren, nur weil Pleje Vink beim Neustart nicht erreicht hat', async () => {
		// Pleje merkt sich die Antwort 30 Sekunden lang.
		await verbinden();
		p.welt.rueckweg_gestoert = true;
		vi.mocked(process.uptime).mockReturnValue(ANLAUF_S - 1);
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true });
		vi.mocked(process.uptime).mockReturnValue(ANLAUF_S);
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false });
		// Getrennt ist getrennt, auch gleich nach dem Start.
		vi.mocked(process.uptime).mockReturnValue(1);
		p.welt.rueckweg_gestoert = false;
		p.welt.vink = null;
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false });
	});

	it('hält den Rückweg nicht für verloren, nur weil Plejes eigene Anmeldung zuletzt scheiterte', async () => {
		// In Pleje hat jemand den Schlüssel von Vink neu eingetragen, und Vink kam unter der Adresse nicht zurück: Pleje erreicht Vink trotzdem.
		await verbinden();
		p.welt.angemeldet = false;
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true });
	});

	it('ist Pleje inzwischen mit einem anderen Vink verbunden, zählt dessen Rückweg nicht', async () => {
		await verbinden();
		p.welt.vink_instanz = 'vink-2';
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false });
		p.welt.vink_instanz = await instanz_id();
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true });
	});

	it('zeigt bei einer Ingress-Adresse auch ohne Schlüssel den passenden Hinweis', async () => {
		expect((await fehler(verbinden({ url: p.url + '/app/1234_pleje', schluessel: null }))).message).toContain('freigegebenen Port');
		expect(p.anfragen).toEqual([]);
	});

	it('gibt weiter, dass Pleje nicht melden soll', async () => {
		await verbinden({ melden: false });
		expect(p.welt.vink).toMatchObject({ melden: false });
		expect(await pleje_stand()).toMatchObject({ melden: false });
	});

	it('bleibt in einer Richtung bestehen, wenn Pleje Vink nicht kennt oder nicht erreicht', async () => {
		p = await pleje({ kennt_vink: false });
		expect(await verbinden()).toEqual({ gegenseitig: false, grund: 'Dieses Pleje ist dafür zu alt.' });
		expect(await pleje_karte({ labels: { instanz: MELDER }, annotationen: {} })).toMatchObject({ art: 'batterie' });

		p = await pleje();
		p.welt.erreicht_nicht = () => true;
		expect(await verbinden()).toEqual({ gegenseitig: false, grund: 'Unter dieser Adresse antwortet niemand.' });
		// Der ausgestellte, aber nie benutzte Schlüssel bleibt nicht liegen.
		expect(await db.select().from(apiSchluessel)).toEqual([]);
	});

	it('kommt auch mit einem Schlüssel aus, der nur lesen darf', async () => {
		p = await pleje({ bereich: 'lesen' });
		expect(await verbinden()).toEqual({ gegenseitig: false, grund: 'Dieser Schlüssel darf nur lesen.' });
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false, nur_lesen: true });
		expect((await fehler(batterie_gewechselt(MELDER))).message).toBe('Dieser Schlüssel darf nur lesen.');
	});

	it('sagt, woran es liegt, und sichert dann nichts', async () => {
		expect((await fehler(verbinden({ schluessel: 'pleje_falsch' }))).message).toBe('Pleje kennt diesen Schlüssel nicht.');
		expect((await fehler(verbinden({ url: 'http://127.0.0.1:1' }))).message).toBe('Unter dieser Adresse antwortet niemand.');
		expect((await fehler(verbinden({ url: 'kein ort' }))).message).toMatch(/^Bitte die Adresse von Pleje angeben/);
		expect((await fehler(verbinden({ schluessel: null }))).message).toBe('Bitte den Schlüssel aus Pleje eingeben.');
		expect(await pleje_zugang()).toBeNull();
	});

	it('zeigt den gesicherten Schlüssel keinem anderen Server', async () => {
		await verbinden();
		const fremd = await pleje();
		expect((await fehler(verbinden({ url: fremd.url, schluessel: null }))).message).toBe('Für eine neue Adresse bitte auch den Schlüssel eingeben.');
		expect(fremd.anfragen).toEqual([]);
		// Für dieselbe Adresse genügt der alte.
		expect(await verbinden({ schluessel: null })).toEqual({ gegenseitig: true });
	});

	it('trennt auf beiden Seiten und beendet, was Pleje gemeldet hat', async () => {
		await verbinden();
		const s = (await schluessel_aufloesen(p.welt.vink!.schluessel))!;
		await stand_uebernehmen(`schluessel:${s.id}`, [{ labels: { alertname: 'PflegeUeberfaellig', aufgabe_id: '9' }, annotations: {}, startsAt: null, generatorURL: null }]);
		await verbund_trennen('pleje');
		expect(p.welt.vink).toBeNull();
		expect(await db.select().from(apiSchluessel)).toEqual([]);
		expect(await db.select({ zustand: alarm.zustand }).from(alarm)).toEqual([{ zustand: 'behoben' }]);
		expect(await pleje_stand()).toMatchObject({ stand: 'aus', url: null });
	});
});

it('ist Pleje beim Trennen aus, sagt Vink, dass es dort noch steht', async () => {
	await verbinden();
	expect(await verbund_trennen('pleje')).toBe(true);
	await verbinden();
	p.welt.aus = true;
	expect(await verbund_trennen('pleje')).toBe(false);
	expect(await pleje_zugang()).toBeNull();
	// Nichts zu trennen, nichts zu sagen.
	expect(await verbund_trennen('pleje')).toBe(true);
});

describe('Pleje oder Home Assistant melden sich', () => {
	const angebot = (x: Partial<Parameters<typeof pleje_annehmen>[0]> = {}) => ({
		url: p.url,
		schluessel: SCHLUESSEL,
		link: 'https://pleje.example.net',
		deine_url: null,
		leihweise: false,
		brauche_schluessel: false,
		ersetzen: false,
		melden: null,
		...x
	});

	it('Pleje meldet sich selbst', async () => {
		const r = await pleje_annehmen(angebot(), VINK);
		expect(r).toMatchObject({ app: 'vink', link: VINK, gegenseitig: true });
		expect(r).not.toHaveProperty('schluessel');
		expect(await pleje_zugang()).toMatchObject({ url: p.url, schluessel: SCHLUESSEL });
		// Pleje ist schon da: kein Rückruf, sonst riefen sich beide im Kreis.
		expect(anfragen('POST', '/api/v1/verbund')).toEqual([]);
	});

	it('Pleje kommt mit einem geliehenen Schlüssel und bekommt einen eigenen', async () => {
		const r = await pleje_annehmen(angebot({ brauche_schluessel: true }), VINK);
		expect(await schluessel_aufloesen((r as { schluessel: string }).schluessel)).toMatchObject({ bereich: 'melden', fuer: 'pleje' });
	});

	it('Home Assistant vermittelt: Vink tauscht den geliehenen Schlüssel gegen einen eigenen', async () => {
		const r = await pleje_annehmen(angebot({ leihweise: true, deine_url: 'http://vink.intern:3000', melden: false }), VINK);
		expect(r).toMatchObject({ gegenseitig: true });
		expect(await pleje_zugang()).toMatchObject({ schluessel: 'pleje_eigener' });
		// Pleje erfährt die Adresse, unter der Home Assistant Vink erreicht.
		expect(p.welt.vink).toMatchObject({ url: 'http://vink.intern:3000', melden: false });
	});

	it.each([undefined, '', '  ', SCHLUESSEL])('verlangt beim Vermitteln einen eigenen Schlüssel statt %j', async (schluessel) => {
		p = await pleje({ antwort: { app: 'pleje', gegenseitig: true, schluessel } });
		// Home Assistant zeigt den Grund an, es selbst sieht nur Vink.
		expect(await pleje_annehmen(angebot({ leihweise: true }), VINK)).toMatchObject({ gegenseitig: false, grund: 'Pleje hat Vink keinen eigenen Schlüssel gegeben.' });
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: false });
		expect(await db.select().from(apiSchluessel)).toEqual([]);
	});

	it('scheitert das Vermitteln, bleibt der eigene Schlüssel statt des geliehenen', async () => {
		p.gueltig.add('pleje_von_ha');
		const vermitteln = () => pleje_annehmen(angebot({ schluessel: 'pleje_von_ha', leihweise: true }), VINK);
		const steht = async () => (await db.select().from(verbund))[0];
		// Erst einseitig verbunden, dann beidseitig: Beide Male kommt Pleje beim Vermitteln nicht zurück.
		p.welt.erreicht_nicht = () => true;
		await verbinden({ melden: false });
		expect(await vermitteln()).toMatchObject({ gegenseitig: false });
		expect(await steht()).toMatchObject({ schluessel: SCHLUESSEL, geliehen: false, gegenseitig: false, melden: false });
		p.welt.erreicht_nicht = undefined;
		expect(await verbinden({ schluessel: null })).toEqual({ gegenseitig: true });
		p.welt.erreicht_nicht = () => true;
		expect(await vermitteln()).toMatchObject({ gegenseitig: false });
		expect(await steht()).toMatchObject({ schluessel: SCHLUESSEL, geliehen: false, gegenseitig: true });
		// Gilt der eigene nicht mehr, ist der geliehene besser als keiner.
		p.gueltig.delete(SCHLUESSEL);
		expect(await vermitteln()).toMatchObject({ gegenseitig: false });
		expect(await steht()).toMatchObject({ schluessel: 'pleje_von_ha', geliehen: true });
	});

	it('kam beim Vermitteln ein anderer Haushalt dran, kommt der alte danach nicht zurück', async () => {
		await verbinden();
		const neu = await pleje({ instanz: 'pleje-2' });
		neu.welt.erreicht_nicht = () => true;
		expect(await pleje_annehmen(angebot({ url: neu.url, leihweise: true, ersetzen: true }), VINK)).toMatchObject({ gegenseitig: false });
		expect((await db.select().from(verbund))[0]).toMatchObject({ url: neu.url, geliehen: true });
	});

	it('stellt eine wartende Anmeldung nur dem dafür gewählten Haushalt zu', async () => {
		const neu = await pleje({ instanz: 'pleje-2' });
		let weiter = () => {};
		p.welt.unterwegs = () => new Promise<void>((fertig) => (weiter = fertig));
		const erste = verbinden();
		await vi.waitFor(() => expect(p.welt.vink).not.toBeNull());
		// Der Rückruf von Home Assistant wartet, bis die erste Anmeldung fertig ist.
		const zweite = pleje_annehmen(angebot({ leihweise: true, melden: true }), VINK);
		try {
			await vi.waitFor(async () => expect((await db.select().from(verbund))[0]?.geliehen).toBe(true));
			await pleje_annehmen(angebot({ url: neu.url, ersetzen: true }), VINK);
		} finally {
			weiter();
		}
		await erste;
		expect(await zweite).toMatchObject({ gegenseitig: false });
		expect(await pleje_zugang()).toMatchObject({ url: neu.url });
		expect(neu.anfragen.filter((a) => a.methode === 'POST')).toEqual([]);
	});

	it('nimmt beim Vermitteln die direkte Adresse statt eines Links zur Seitenleiste', async () => {
		await pleje_annehmen(angebot({ leihweise: true, deine_url: 'https://ha.example.org/app/1234_vink' }), VINK);
		expect(p.welt.vink?.url).toBe(VINK);
	});

	it('probiert die eigenen Adressen durch', async () => {
		p.welt.erreicht_nicht = (url) => url.includes('intern');
		await pleje_annehmen(angebot({ leihweise: true, deine_url: 'http://vink.intern:3000' }), VINK);
		expect(p.welt.vink).toMatchObject({ url: VINK });
		expect((await db.select().from(apiSchluessel)).length).toBe(1);
	});

	it('löst ein anderes Pleje nur auf Wunsch ab, dasselbe nach einem Umzug immer', async () => {
		await pleje_annehmen(angebot(), VINK);
		const umgezogen = await pleje();
		await pleje_annehmen(angebot({ url: umgezogen.url }), VINK);
		expect((await pleje_zugang())!.url).toBe(umgezogen.url);

		const anderes = await pleje({ instanz: 'pleje-2' });
		expect((await fehler(pleje_annehmen(angebot({ url: anderes.url }), VINK))).status).toBe(409);
		await pleje_annehmen(angebot({ url: anderes.url, ersetzen: true }), VINK);
		expect((await pleje_zugang())!.url).toBe(anderes.url);
	});
});

describe('Nachholen und ablösen', () => {
	it('merkt sich, dass Pleje nicht melden soll, bis das Anmelden gelingt', async () => {
		p.welt.erreicht_nicht = () => true;
		expect(await verbinden({ melden: false })).toMatchObject({ gegenseitig: false });
		expect(await pleje_stand()).toMatchObject({ melden: false });
		p.welt.erreicht_nicht = undefined;
		process.env.ORIGIN = VINK;
		await verbund_nachholen();
		delete process.env.ORIGIN;
		expect(p.welt.vink).toMatchObject({ melden: false });
	});

	it('erreicht Pleje Vink nach einem Umzug nicht mehr, meldet sich Vink mit der neuen Adresse an. Hat es getrennt, bleibt es dabei', async () => {
		await verbinden();
		process.env.ORIGIN = 'https://vink.neu.example.net';
		try {
			await verbund_nachholen();
			expect(p.welt.vink).toMatchObject({ url: VINK });
			p.welt.rueckweg_gestoert = true;
			await verbund_nachholen();
			expect(p.welt.vink).toMatchObject({ url: 'https://vink.neu.example.net' });
			p.welt.rueckweg_gestoert = false;
			p.welt.vink = null;
			await verbund_nachholen();
			expect(p.welt.vink).toBeNull();
		} finally {
			delete process.env.ORIGIN;
		}
	});

	it('holt keinen Zugang zurück, den jemand in Vink widerrufen hat', async () => {
		// Pleje kam mit einem Schlüssel, den jemand in Vink von Hand angelegt hat. Einen eigenen hat Vink ihm nie ausgestellt.
		await schluessel_anlegen({ name: 'Pleje', bereich: 'haushalt' });
		const [{ id }] = await db.select().from(apiSchluessel);
		await pleje_annehmen({ url: p.url, schluessel: SCHLUESSEL, link: null, deine_url: null, leihweise: false, brauche_schluessel: false, ersetzen: false, melden: null }, VINK, id);
		await schluessel_widerrufen(id);
		p.welt.rueckweg_gestoert = true;
		process.env.ORIGIN = VINK;
		try {
			await verbund_nachholen();
		} finally {
			delete process.env.ORIGIN;
		}
		expect(anfragen('POST', '/api/v1/verbund')).toEqual([]);
		expect(await db.select().from(apiSchluessel)).toEqual([]);
	});

	it('setzt jemand in Pleje einen eigenen Schlüssel ein, endet der, den Vink ihm davor gab. Sonst wäre er nach dem Widerruf noch da und Vink meldete sich neu', async () => {
		await verbinden();
		const { klartext } = await schluessel_anlegen({ name: 'Von Hand', bereich: 'haushalt' });
		const hand = (await schluessel_aufloesen(klartext))!;
		await pleje_annehmen({ url: p.url, schluessel: SCHLUESSEL, link: null, deine_url: null, leihweise: false, brauche_schluessel: false, ersetzen: false, melden: null }, VINK, hand.id);
		expect((await db.select().from(apiSchluessel)).map((s) => s.name)).toEqual(['Von Hand']);
	});

	it.each([
		['bestätigt es', null, true],
		['ist nicht da', 'zu', false],
		['steht hinter einem Proxy, der umleitet', { status: 301, json: {} }, false],
		['ist hinter dem Proxy nicht zu finden', { status: 404, json: { fehler: '404' } }, false],
		['steht hinter einer Anmeldeseite', { status: 200, json: {} }, false],
		['steht hinter einem Kennwort', { status: 401, json: {} }, false],
		// Beides sagt Pleje selbst: Dort ist schon getrennt, oder der Schlüssel durfte nur melden, und es kannte Vink nie.
		['hat selbst schon getrennt', { status: 401, json: { fehler: 'Dieser Schlüssel gilt nicht (mehr).' } }, true],
		['kannte Vink nie', NUR_LESEN, true],
		['hat Vink von Hand eingetragen, und der Schlüssel durfte nur lesen', NUR_LESEN, false]
	])('Trennen gilt drüben nur, wenn Pleje es bestätigt: Pleje %s', async (wer, statt, weiss_es) => {
		await verbinden();
		if (statt === 'zu') await p.zu();
		else p.welt.statt_trennen = statt as { status: number; json: object } | null;
		if (wer === 'kannte Vink nie') p.welt.vink = null;
		expect(await verbund_trennen('pleje')).toBe(weiss_es);
		expect(await pleje_zugang()).toBeNull();
	});

	it('eine verspätete Prüfung verändert einen inzwischen neu verbundenen Haushalt nicht', async () => {
		await verbinden();
		const neu = await pleje({ instanz: 'pleje-2' });
		let schluessel = '';
		p.welt.bei_info = async () => {
			await verbinden({ url: neu.url, melden: false });
			schluessel = neu.welt.vink!.schluessel;
		};
		expect((await fehler(verbinden({ schluessel: null }))).status).toBe(409);
		expect(await pleje_zugang()).toMatchObject({ url: neu.url });
		expect(await schluessel_aufloesen(schluessel)).toMatchObject({ fuer: 'pleje' });
		expect(neu.welt.vink?.melden).toBe(false);
	});

	it('meldet sich dasselbe Pleje währenddessen selbst, ist das kein Konflikt, und sein neuer Schlüssel bleibt', async () => {
		await verbinden();
		p.gueltig.add('pleje_neu');
		const selbst = { url: p.url, schluessel: 'pleje_neu', link: null, deine_url: null, leihweise: false, brauche_schluessel: false, ersetzen: false, melden: null };
		p.welt.bei_info = () => pleje_annehmen(selbst, VINK);
		expect(await verbinden({ schluessel: null, melden: false })).toEqual({ gegenseitig: true });
		expect(await pleje_zugang()).toMatchObject({ url: p.url, schluessel: 'pleje_neu' });
		expect(p.welt.vink).toMatchObject({ melden: false });
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true, melden: false });
	});

	it('hat währenddessen jemand getrennt, bleibt es getrennt', async () => {
		await verbinden();
		p.welt.bei_info = () => verbund_trennen('pleje');
		expect((await fehler(verbinden({ schluessel: null }))).status).toBe(409);
		expect(await pleje_zugang()).toBeNull();
	});

	it('nimmt einem abgelösten Pleje den Schlüssel, demselben nach einem Umzug nicht', async () => {
		await verbinden();
		const schluessel = p.welt.vink!.schluessel;
		const angebot = { schluessel: SCHLUESSEL, link: null, deine_url: null, leihweise: false, brauche_schluessel: false, melden: null };
		await pleje_annehmen({ ...angebot, url: (await pleje()).url, ersetzen: false }, VINK);
		expect(await schluessel_aufloesen(schluessel)).not.toBeNull();
		await pleje_annehmen({ ...angebot, url: (await pleje({ instanz: 'pleje-2' })).url, ersetzen: true }, VINK);
		expect(await schluessel_aufloesen(schluessel)).toBeNull();
	});

	it('meldet sich Pleje nach einem Neuaufsetzen mit dem alten Schlüssel, behält es ihn', async () => {
		await verbinden();
		const { id } = (await schluessel_aufloesen(p.welt.vink!.schluessel))!;
		const neu = await pleje({ instanz: 'pleje-2' });
		await pleje_annehmen({ url: neu.url, schluessel: SCHLUESSEL, link: null, deine_url: null, leihweise: false, brauche_schluessel: false, ersetzen: true, melden: null }, VINK, id);
		expect(await schluessel_aufloesen(p.welt.vink!.schluessel)).not.toBeNull();
	});
});

describe('Home Assistant', () => {
	it('fasst einen Ersatzweg nicht an, den danach jemand von Hand eingetragen hat', async () => {
		const g = await gegenstelle(() => ({ status: 200 }));
		offen.push(g);
		await ha_annehmen({ link: null, ersatz_url: `${g.url}/api/webhook/ha`, ersetzen: false }, VINK);
		expect((await ha_stand()).ersatzweg).toBe(true);
		await verbindung_verbinden('ersatz', { url: `${g.url}/eigener`, token: null, link: null });
		// Unter „Apps“ darf dann nicht stehen, es gäbe keinen.
		expect(await ha_stand()).toMatchObject({ ersatzweg: false, anderer_ersatzweg: true });
		await verbund_trennen('home_assistant');
		expect((await zugang('ersatz'))!.url).toBe(`${g.url}/eigener`);
	});

	it('meldet sich an, auch ohne Ersatzweg', async () => {
		expect(await ha_annehmen({ link: 'https://ha.example.net/lovelace', ersatz_url: null, ersetzen: false }, VINK)).toMatchObject({ app: 'vink', gegenseitig: true });
		expect(await ha_stand()).toEqual({ verbunden: true, link: 'https://ha.example.net', ersatzweg: false, anderer_ersatzweg: false });
		expect(await zugang('ersatz')).toBeNull();
	});

	it('wird Ersatzweg, sobald der Webhook antwortet, und nimmt ihn beim Trennen mit', async () => {
		const ha = await gegenstelle(() => ({ status: 200 }));
		offen.push(ha);
		const hook = `${ha.url}/api/webhook/geheim`;
		await ha_annehmen({ link: null, ersatz_url: hook, ersetzen: false }, VINK);
		expect((await zugang('ersatz'))!.url).toBe(hook);
		// Die Probe erkennt die Integration am Namen und meldet sie nicht.
		expect(JSON.parse(ha.anfragen[0].koerper).commonLabels.alertname).toBe('VinkProbe');

		// Neu eingerichtet: Der eigene alte Webhook ist kein Konflikt.
		await ha_annehmen({ link: null, ersatz_url: `${ha.url}/api/webhook/neu`, ersetzen: false }, VINK);
		await verbund_trennen('home_assistant');
		expect(await zugang('ersatz')).toBeNull();
		expect(await db.select().from(verbund)).toEqual([]);
	});

	it('überschreibt keinen fremden Ersatzweg und keinen, den Vink nicht erreicht', async () => {
		await db.insert(verbindung).values({ dienst: 'ersatz', url: 'https://anders.example.net/hook' });
		const { verbindungen_vergessen } = await import('#lib/server/verbindungen');
		verbindungen_vergessen();
		expect((await fehler(ha_annehmen({ link: null, ersatz_url: 'http://127.0.0.1:1/hook', ersetzen: false }, VINK))).status).toBe(409);
		expect((await fehler(ha_annehmen({ link: null, ersatz_url: 'http://127.0.0.1:1/hook', ersetzen: true }, VINK))).status).toBe(422);
		expect((await zugang('ersatz'))!.url).toBe('https://anders.example.net/hook');
		expect(await ha_stand()).toMatchObject({ verbunden: false });
	});

	it('steht nicht mit seiner Webhook-Adresse im Log', async () => {
		const ha = await gegenstelle(() => ({ status: 200 }));
		offen.push(ha);
		await ha_annehmen({ link: null, ersatz_url: `${ha.url}/api/webhook/streng-geheim`, ersetzen: false }, VINK);
		expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('streng-geheim');
	});
});

describe('Am Alarm', () => {
	const schwach = { labels: { alertname: 'BatterieSchwach', instanz: MELDER }, annotationen: {} };

	it('zeigt Zelle, Vorrat und letzten Wechsel', async () => {
		await verbinden();
		expect(await pleje_karte(schwach)).toEqual({
			art: 'batterie',
			link: 'https://pleje.example.net/batterien',
			id: MELDER,
			name: 'Bewegungsmelder Flur',
			zellen: 'AAA × 2',
			vorrat: { text: 'keine im Vorrat', kurz: 'keine', fehlt: true },
			gewechselt_am: '2025-11-03',
			frisch: false,
			bestellbar: true,
			styr: true
		});
	});

	it('führt zum neuen Link, wenn Pleje umgezogen ist, ohne dass jemand neu verbindet', async () => {
		await verbinden();
		p.welt.link = 'https://neues-haus.example.net:3100';
		// Danach fragt Pleje selbst, eine Minute nach seinem Neustart (GET /api/v1/verbund).
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', gegenseitig: true, link: 'https://neues-haus.example.net:3100' });
		expect(await pleje_karte(schwach)).toMatchObject({ link: 'https://neues-haus.example.net:3100/batterien' });
		// Nennt es keinen oder antwortet es nicht, bleibt der bisherige.
		p.welt.link = null;
		expect(await pleje_stand()).toMatchObject({ stand: 'verbunden', link: 'https://neues-haus.example.net:3100' });
		p.welt.aus = true;
		expect(await pleje_stand()).toMatchObject({ stand: 'fehler', link: 'https://neues-haus.example.net:3100' });
		// Steht unter der Adresse inzwischen ein anderes, zählt dessen Link nicht.
		Object.assign(p.welt, { aus: false, instanz: 'pleje-2', link: 'https://woanders.example.org' });
		expect(await pleje_stand()).toMatchObject({ link: 'https://neues-haus.example.net:3100' });
	});

	it('findet die Aufgabe nur, wenn der Alarm von Pleje kommt', async () => {
		await verbinden();
		const labels = { alertname: 'PflegeUeberfaellig', aufgabe_id: '9' };
		expect(await pleje_karte({ labels: { ...labels, quelle: 'pleje' }, annotationen: {} })).toMatchObject({ art: 'aufgabe', titel: 'Filter tauschen', text: 'seit 6 Tagen' });
		// Über Alertmanager verrät es der Link zurück.
		expect(await pleje_karte({ labels, annotationen: { pleje: 'https://pleje.example.net/faellig' } })).toMatchObject({ art: 'aufgabe' });
		expect(await pleje_karte({ labels, annotationen: {} })).toBeNull();
		expect(await pleje_karte({ labels: { ...labels, aufgabe_id: '404', quelle: 'pleje' }, annotationen: {} })).toBeNull();
	});

	it('schweigt ohne Pleje und wenn es ausfällt', async () => {
		expect(await pleje_karte(schwach)).toBeNull();
		await verbinden();
		p.welt.aus = true;
		expect(await pleje_karte(schwach)).toBeNull();
		expect(await batterie_zusaetze([schwach], 200)).toEqual([null]);
	});

	it('trägt den Wechsel ein und nimmt ihn zurück', async () => {
		await verbinden();
		const r = await batterie_gewechselt(MELDER);
		expect(r).toEqual({ text: 'Wechsel in Pleje eingetragen. Laut Styr ist keine AAA im Vorrat.', zurueck: { art: 'wechsel', id: 3 } });
		await zuruecknehmen(r.zurueck);
		expect(anfragen('DELETE', '/api/v1/batteriewechsel/3')).toHaveLength(1);
		expect((await fehler(batterie_gewechselt('fremd'))).status).toBe(404);
	});

	it('erledigt die Aufgabe und sagt, wann sie wieder dran ist', async () => {
		await verbinden();
		const r = await aufgabe_erledigt(9);
		expect(r).toEqual({ text: 'In Pleje erledigt. Wieder am 22. Juni 2027.', zurueck: { art: 'erledigt', id: 7 } });
		await zuruecknehmen(r.zurueck);
		expect(anfragen('DELETE', '/api/v1/erledigt/7')).toHaveLength(1);
	});

	it('setzt Fehlendes auf die Einkaufsliste, danach steht es dort', async () => {
		await verbinden();
		expect(await auf_die_liste()).toBe('Auf der Einkaufsliste: 2 × AAA');
		expect(await pleje_karte({ labels: { alertname: 'BatterieOhneErsatz', zelltyp: 'AAA', quelle: 'pleje' }, annotationen: {} })).toMatchObject({
			art: 'zelltyp',
			bestellbar: false,
			vorrat: { text: 'auf der Einkaufsliste', fehlt: false }
		});
	});

	it('hält eine Mitteilung nicht auf, wenn Pleje trödelt', async () => {
		await verbinden();
		const echt = globalThis.fetch;
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (...a) => {
			await new Promise((f) => setTimeout(f, 400));
			return echt(...a);
		});
		const ab = Date.now();
		expect(await batterie_zusaetze([schwach], 100)).toEqual([null]);
		expect(Date.now() - ab).toBeLessThan(300);
		// Inzwischen ist die Antwort da und wartet auf den nächsten Alarm.
		await vi.waitFor(async () => expect(await batterie_zusaetze([schwach], 0)).toEqual(['AAA × 2, keine im Vorrat']), { timeout: 2000 });
	});
});

describe('Vom Alarm bis zur Quittung', () => {
	const melden = (...alarme: Record<string, string>[]) =>
		stand_uebernehmen(
			'schluessel:ha',
			alarme.map((labels) => ({ labels, annotations: { summary: 'Batterien schwach', description: 'Bewegungsmelder Flur 4 %' }, startsAt: null, generatorURL: null }))
		);
	const schwach = { alertname: 'BatterieSchwach', device_id: MELDER };
	const zeile = async () => (await db.select().from(alarm))[0];

	it('die Mitteilung nennt gleich Zelle und Vorrat, die Entwarnung nicht mehr', async () => {
		await verbinden();
		await melden(schwach);
		await melden();
		expect((await db.select().from(meldung).orderBy(meldung.id)).map((m) => m.text)).toEqual(['Bewegungsmelder Flur 4 % · AAA × 2, keine im Vorrat', 'Bewegungsmelder Flur 4 %']);
	});

	it('nach dem Wechsel schweigt der Alarm einen Tag, und Rückgängig macht ihn wieder laut', async () => {
		await verbinden();
		await melden(schwach);
		const r = await am_alarm_erledigen(await zeile(), 'gewechselt', 'anna');
		expect(r.text).toMatch(/^Wechsel in Pleje eingetragen/);
		expect(anfragen('POST', '/api/v1/batterien/gewechselt').map((a) => JSON.parse(a.koerper))).toEqual([{ id: MELDER }]);
		const [s] = await db.select().from(stummschaltung);
		expect(s).toMatchObject({ id: r.stumm!.id, ende: r.stumm!.bis, von: 'anna', kommentar: 'Vink: Batterie gewechselt' });
		expect(s.ende.getTime() - Date.now()).toBeGreaterThan(23.9 * 3600_000);
		expect((await zeile()).unterdrueckt).toBe(true);

		await erledigtes_zuruecknehmen(r.zurueck!, r.stumm);
		expect(anfragen('DELETE', '/api/v1/batteriewechsel/3')).toHaveLength(1);
		expect((await zeile()).unterdrueckt).toBe(false);
	});

	it('hat jemand die Stummschaltung inzwischen verlängert, bleibt sie dabei', async () => {
		await verbinden();
		await melden(schwach);
		const r = await am_alarm_erledigen(await zeile(), 'gewechselt', 'anna');
		await verlaengern(r.stumm!.id, new Date(r.stumm!.bis.getTime() + 3600_000));
		await erledigtes_zuruecknehmen(r.zurueck!, r.stumm);
		expect(anfragen('DELETE', '/api/v1/batteriewechsel/3')).toHaveLength(1);
		expect((await zeile()).unterdrueckt).toBe(true);
	});

	it('ist der Alarm inzwischen behoben und feuert neu, bleibt der neue laut', async () => {
		await verbinden();
		await melden(schwach);
		const voriger = await zeile();
		await melden();
		await melden(schwach);
		expect(await am_alarm_erledigen(voriger, 'gewechselt', 'anna')).toMatchObject({ text: expect.stringMatching(/^Wechsel in Pleje eingetragen/), stumm: null });
		expect(await db.select().from(stummschaltung)).toEqual([]);
	});

	it('verschwindet er in dieser Zeit, kommt keine Entwarnung für das, was man selbst erledigt hat', async () => {
		await verbinden();
		await melden(schwach);
		await am_alarm_erledigen(await zeile(), 'gewechselt', 'anna');
		await melden();
		expect((await db.select().from(meldung)).filter((m) => m.status === 'resolved' && !m.stumm)).toEqual([]);
	});

	it('trägt dasselbe am selben Tag nicht zweimal ein', async () => {
		await verbinden();
		await melden(schwach);
		p.welt.batterien = [p.batterie({ gewechselt_am: tag_schluessel(new Date()) })];
		expect((await fehler(am_alarm_erledigen(await zeile(), 'gewechselt', 'anna'))).message).toBe('Das ist heute schon eingetragen.');
		expect(anfragen('POST', '/api/v1/batterien/gewechselt')).toEqual([]);
	});

	it('Einkaufsliste: Die Batterie bleibt schwach und der Alarm laut', async () => {
		await verbinden();
		await melden(schwach);
		expect(await am_alarm_erledigen(await zeile(), 'liste', 'anna')).toEqual({ text: 'Auf der Einkaufsliste: 2 × AAA', zurueck: null, stumm: null });
		expect((await zeile()).unterdrueckt).toBe(false);
	});

	it('scheitert Pleje, bleibt alles, wie es war', async () => {
		await verbinden();
		await melden(schwach);
		p.welt.aus = true;
		expect((await fehler(am_alarm_erledigen(await zeile(), 'gewechselt', 'anna'))).status).toBe(409);
		expect(await db.select().from(stummschaltung)).toEqual([]);
		p.welt.aus = false;
		// Nichts, was nicht zum Alarm passt.
		expect((await fehler(am_alarm_erledigen(await zeile(), 'erledigt', 'anna'))).message).toBe('Pleje weiß dazu gerade nichts.');
	});
});

describe('Kleinteile', () => {
	it('Adresse glätten', () => {
		expect(adresse_glatt('pleje.example.net/faellig?x=1')).toBe('https://pleje.example.net');
		expect(adresse_glatt(' http://pleje:3000/ ')).toBe('http://pleje:3000');
		for (const x of ['', 'kein ort', 'ftp://x', 'https://wer:was@pleje.example.net']) expect(adresse_glatt(x)).toBeNull();
	});

	it('führt nicht auf Namen, die nur das Docker-Netz kennt', () => {
		for (const x of ['http://styr:3000', 'http://58ade7f9-pleje:3000', 'http://homeassistant:8123']) expect(im_browser_erreichbar(x), x).toBe(false);
		for (const x of ['https://styr.example.net', 'http://192.168.1.20:3000', 'http://localhost:3000', 'http://[fd00::1]:3000', 'http://nas.local:3000']) expect(im_browser_erreichbar(x), x).toBe(true);
	});

	it('ein Link, der keiner ist, wird nicht gespeichert; in Home Assistant hat er einen Pfad', async () => {
		for (const x of ['javascript:alert(1)//', 'data:text/html,x', 'pleje', 'https://wer:was@pleje.example.net', '', null]) expect(link_glatt(x)).toBeNull();
		expect(link_glatt('https://ha.example.net/app/pleje/?x=1#y')).toBe('https://ha.example.net/app/pleje');
		expect(link_glatt('https://ha.example.net/api/hassio_ingress/beispiel/')).toBeNull();
		await pleje_annehmen({ url: p.url, schluessel: SCHLUESSEL, link: 'javascript:alert(1)//', deine_url: null, leihweise: false, brauche_schluessel: false, ersetzen: false, melden: null }, VINK);
		expect((await pleje_zugang())!.link).toBe('https://pleje.example.net');
	});

	it('Antworten deuten', () => {
		expect(pleje_deuten(200, { app: 'styr' })).toEqual({ stand: 'fehler', fehler: 'Unter dieser Adresse antwortet kein Pleje.' });
		expect(pleje_deuten(302, null)).toMatchObject({ fehler: expect.stringContaining('leitet weiter') });
		expect(pleje_deuten(502, null)).toMatchObject({ fehler: 'Pleje meldet einen Fehler (502).' });
	});

	it('ohne eigene Adresse kein Gegenüber', async () => {
		await verbinden();
		const vorher = process.env.ORIGIN;
		delete process.env.ORIGIN;
		expect(await bei_pleje_anmelden({ link: null })).toMatchObject({ gegenseitig: false, grund: expect.stringContaining('eigene Adresse') });
		if (vorher !== undefined) process.env.ORIGIN = vorher;
	});
});

describe('Die Karte auf der Seite des Alarms', () => {
	const aufgabe = { labels: { quelle: 'pleje', aufgabe_id: '9' }, annotationen: {} };
	const melder = { labels: { device_id: MELDER }, annotationen: {} };

	it('kommt gleich mit, wenn Pleje schnell antwortet: Dann schiebt sich nichts mehr dazwischen', async () => {
		await verbinden();
		expect(await karte_zur_seite(aufgabe)).toEqual({ karte: expect.objectContaining({ art: 'aufgabe', titel: 'Filter tauschen' }), vorerst: null, kommt: false });
		expect(await karte_zur_seite(melder)).toMatchObject({ karte: { art: 'batterie', zellen: 'AAA × 2' }, vorerst: null });
		expect(await karte_zur_seite({ labels: { host: 'nas' }, annotationen: {} })).toEqual({ karte: null, vorerst: null, kommt: false });
	});

	it('hält die Seite nicht auf, wenn Pleje trödelt, und sagt, dass eine kommt', async () => {
		await verbinden();
		p.welt.langsam_ms = 600;
		const start = Date.now();
		const r = await karte_zur_seite(aufgabe);
		expect(Date.now() - start).toBeLessThan(400);
		expect(r).toMatchObject({ karte: expect.any(Promise), vorerst: null, kommt: true });
		expect(await r.karte).toMatchObject({ titel: 'Filter tauschen' });
	});

	it('zeigt bei einer Batterie so lange, was Pleje zuletzt sagte', async () => {
		await verbinden();
		await batterien_bereithalten();
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 }); // nicht mehr frisch, aber brauchbar
		p.welt.langsam_ms = 600;
		p.welt.batterien = [p.batterie({ vorrat: 5 })];
		const r = await karte_zur_seite(melder);
		expect(r).toMatchObject({ karte: expect.any(Promise), vorerst: { vorrat: { kurz: 'keine' } }, kommt: false });
		expect(await r.karte).toMatchObject({ vorrat: { kurz: '5 Stück' } });
		vi.useRealTimers();
	});
});
