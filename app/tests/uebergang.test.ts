/**
 * Der Seitenwechsel und der Weg zurück: wohin es schiebt, was ein Tipp mittendrin tut, und
 * was gilt, wenn jemand schneller ist als die Bewegung.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigating: { complete: unknown } = { complete: null };
const page = { state: {} as Record<string, unknown>, url: { href: 'https://app.example.org/hier' } };
vi.mock('$app/state', () => ({ navigating, page }));
vi.stubGlobal('$state', <T>(w: T) => w);

type Uebergang = typeof import('#lib/uebergang');
const url = (p: string) => new URL(p, 'https://app.example.org');
const wechsel = (von: string, nach: string, mehr = {}) => {
	const complete = new Promise<void>(() => {});
	navigating.complete = complete;
	return { from: { url: url(von) }, to: { url: url(nach) }, type: 'link', complete, ...mehr } as unknown as Parameters<Uebergang['uebergang']>[0];
};

/** Hat die Seite eine Leiste unten? */
let rahmen = true;
let einstellungen = false;
const liegt = (y: number) => (y < 50 ? 'button' : y < 100 ? '.zurueck' : y < 700 ? '.zeile' : '.navigation a');
/** Eine Seite, die nur kann, was der Übergang braucht. `bild()` ist der Augenblick, in dem der Browser die neue Seite haben will. */
function buehne() {
	const html = { dataset: {} as Record<string, string>, classList: { contains: (k: string) => k === 'einstellungen-offen' && einstellungen } };
	const laeufe: { bild: () => Promise<void>; ende: () => void; uebersprungen: number }[] = [];
	const unten: Record<string, () => void> = {};
	vi.stubGlobal('window', { addEventListener: vi.fn() });
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
	vi.stubGlobal('document', {
		documentElement: html,
		/** Oben links liegt „‹ …“, rechts daneben ein Knopf der Seite, unten die Leiste, dazwischen Inhalt. */
		querySelector: () => (rahmen ? {} : null),
		elementFromPoint: (_x: number, y: number) => ({ closest: (s: string) => (s.split(', ').includes(liegt(y)) ? { click: () => unten[y < 100 ? 'oben' : 'leiste']?.() } : null) }),
		startViewTransition: (f: () => Promise<void>) => {
			let ende!: () => void;
			const l = { bild: f, uebersprungen: 0, ende: () => ende() };
			laeufe.push(l);
			return { ready: Promise.reject(new Error('Transition was skipped')), finished: new Promise<void>((r) => (ende = r)), skipTransition: () => (l.uebersprungen++, ende()) };
		}
	});
	return { html, laeufe, unten };
}

let b: ReturnType<typeof buehne>;
let u: Uebergang;
beforeEach(async () => {
	b = buehne();
	vi.resetModules();
	u = await import('#lib/uebergang');
});
afterEach(() => {
	page.state = {};
	rahmen = true;
	einstellungen = false;
});
const ruhe = () => new Promise((r) => setTimeout(r));
/** Wohin es schiebt, `null`: gar nicht. */
const wohin = (von: string, nach: string, mehr = {}) => (void u.uebergang(wechsel(von, nach, mehr)), b.html.dataset.richtung ?? null);

describe('Wohin es schiebt', () => {
	it.each([['/aktiv', '/alarm/1', 'vor'], ['/alarm/1', '/alarm/2', 'vor'], ['/einstellungen', '/einstellungen/profil', 'vor'], ['/regeln/regel/netz/langsam', '/alarm/3', 'vor'], ['/regeln', '/regeln/bereich/netz', 'vor'], ['/aktiv', '/verlauf', null]] as [string, string, string | null][])('%s → %s: %s', (von, nach, soll) => expect(wohin(von, nach)).toBe(soll));

	it('„‹ …“ führt immer zurück, auch als gewöhnlicher Verweis', () => {
		u.zurueck_per_knopf('/aktiv');
		expect(wohin('/alarm/1', '/aktiv')).toBe('zurueck');
	});
	it('kommt es nach dem Tipp anders, gilt er nicht', () => {
		u.zurueck_per_knopf('/verlauf');
		expect(wohin('/aktiv', '/alarm/1')).toBe('vor');
	});
	it('ein anderer Bereich bewegt nichts, der eigene geht an seinen Anfang', () => {
		u.bereich_getippt('/verlauf', false);
		expect(wohin('/alarm/1', '/verlauf')).toBeNull();
		u.bereich_getippt('/aktiv', true);
		expect(wohin('/alarm/1', '/aktiv')).toBe('zurueck');
	});
	it('die Wischgeste zeigt Safari selbst', () => {
		expect(wohin('/alarm/1', '/aktiv', { type: 'popstate', delta: -1 })).toBeNull();
	});
	it('bei „Bewegung reduzieren“ bewegt sich nichts', () => {
		vi.stubGlobal('matchMedia', () => ({ matches: true }));
		expect(wohin('/aktiv', '/alarm/1')).toBeNull();
	});
});

describe('Etwas anderes statt des Schiebens', () => {
	const lauf: string[] = [];
	const eine = (name = '') => (_: unknown, wohin: string) => (lauf.push(`${name}${wohin}`), { ankommen: async () => void lauf.push(`${name}da`), ende: () => void lauf.push(`${name}weg`) });
	/** Ein Wechsel, dessen Daten schon da sind. */
	const fertig = () => {
		const complete = Promise.resolve();
		const nav = wechsel('/aktiv', '/alarm/1', { complete });
		navigating.complete = complete;
		return nav;
	};
	beforeEach(() => void lauf.splice(0));
	it('wird vor dem ersten Bild gefragt, sieht die neue Seite und räumt am Ende auf', async () => {
		void u.uebergang(fertig(), eine());
		expect(lauf).toEqual(['vor']);
		await b.laeufe[0].bild();
		expect(lauf).toEqual(['vor', 'da']);
		b.laeufe[0].ende();
		await ruhe();
		expect(lauf).toEqual(['vor', 'da', 'weg']);
	});
	it('räumt auf, bevor die nächste Bewegung aufnimmt, und nur einmal', async () => {
		void u.uebergang(fertig(), eine('a '));
		void u.uebergang(fertig(), eine('b '));
		b.laeufe[0].ende();
		await ruhe();
		expect(lauf).toEqual(['a vor', 'a weg', 'b vor']);
	});
	it('scheitert es, schiebt es trotzdem', async () => {
		const gemeldet = vi.spyOn(console, 'error').mockImplementation(() => {});
		void u.uebergang(fertig(), () => {
			throw new Error('kaputt');
		});
		await b.laeufe[0].bild();
		expect([b.html.dataset.richtung, gemeldet.mock.calls.length]).toEqual(['vor', 1]);
		gemeldet.mockRestore();
	});
});

describe('Mitten in der Bewegung', () => {
	it('gilt der nächste Wechsel, wenn er schneller war als das Bild', async () => {
		let losgelassen = false;
		void u.uebergang(wechsel('/aktiv', '/alarm/1'))!.then(() => (losgelassen = true));
		// Schon wieder zurück, bevor der Browser die neue Seite haben wollte.
		navigating.complete = null;
		await b.laeufe[0].bild();
		await ruhe();
		expect([losgelassen, b.laeufe[0].uebersprungen]).toEqual([false, 1]);
	});
	it('sonst kommt die neue Seite, und danach ist die Marke wieder weg', async () => {
		let losgelassen = false;
		void u.uebergang(wechsel('/aktiv', '/alarm/1'))!.then(() => (losgelassen = true));
		void b.laeufe[0].bild();
		await ruhe();
		expect([losgelassen, u.laeuft(), b.html.dataset.richtung]).toEqual([true, true, 'vor']);
		b.laeufe[0].ende();
		await u.bewegung_zu_ende();
		await ruhe();
		expect([u.laeuft(), b.html.dataset.richtung]).toEqual([false, undefined]);
	});
	it.each([['aus den Einstellungen', true, true], ['von einer Seite ohne Leiste', false, false]])('sagt app.css %s, dass der Rahmen erst dazukommt, und wann die neue Seite dasteht', async (_, darueber, leiste) => {
		einstellungen = darueber;
		rahmen = leiste;
		const da = Promise.resolve();
		const nav = wechsel('/aktiv', '/alarm/1', { complete: da });
		navigating.complete = da;
		void u.uebergang(nav);
		expect(b.html.dataset).toEqual({ richtung: 'vor', rahmenNeu: '' });
		await b.laeufe[0].bild();
		expect(b.html.dataset).toEqual({ richtung: 'vor', rahmenNeu: '', steht: '' });
		b.laeufe[0].ende();
		await u.bewegung_zu_ende();
		await ruhe();
		expect(b.html.dataset).toEqual({});
	});
	it('ist ein Abbruch kein Fehler: Der nächste Tipp kam nur früher', async () => {
		const w = wechsel('/aktiv', '/alarm/1');
		const abgebrochen = Promise.reject(new Error('navigation aborted'));
		(w as { complete: Promise<void> }).complete = navigating.complete = abgebrochen;
		void u.uebergang(w);
		await expect(b.laeufe[0].bild()).resolves.toBeUndefined();
	});
	it('nimmt eine überholte Bewegung der nächsten nicht die Richtung weg', async () => {
		void u.uebergang(wechsel('/aktiv', '/alarm/1'));
		u.zurueck_per_knopf('/aktiv');
		void u.uebergang(wechsel('/alarm/1', '/aktiv'));
		b.laeufe[0].ende();
		await ruhe();
		expect(b.html.dataset.richtung).toBe('zurueck');
	});

	const tipp = (y: number, wann: number) => ({ clientX: 40, clientY: y, timeStamp: wann, target: document.documentElement, preventDefault: () => {} }) as unknown as MouseEvent;
	it('kommt ein Tipp auf „‹ …“ an, einer im Inhalt nicht', async () => {
		const getippt: string[] = [];
		b.unten.oben = () => getippt.push('oben');
		void u.uebergang(wechsel('/aktiv', '/alarm/1'));
		u.tipp_weiterreichen(tipp(400, 1000));
		// Ein Knopf im Kopf der neuen Seite, wo auf der alten ein anderer stand: vielleicht ein Schalter.
		u.tipp_weiterreichen(tipp(40, 1500));
		await ruhe();
		expect(getippt).toEqual([]);
		void u.uebergang(wechsel('/aktiv', '/alarm/1'));
		u.tipp_weiterreichen(tipp(60, 2000));
		await ruhe();
		expect(getippt).toEqual(['oben']);
	});
	it('zählt zweimal schnell an derselben Stelle nur einmal', async () => {
		const getippt: string[] = [];
		b.unten.oben = () => getippt.push('oben');
		// Der erste traf noch „‹ …“ selbst und löste den Wechsel aus.
		u.tipp_weiterreichen({ ...tipp(60, 1000), target: {} } as unknown as MouseEvent);
		void u.uebergang(wechsel('/aktiv', '/alarm/1'));
		u.tipp_weiterreichen(tipp(62, 1180));
		await ruhe();
		expect([getippt, b.laeufe[0].uebersprungen]).toEqual([[], 0]);
	});
});

describe('Zurück bei offenem Blatt', () => {
	const mit_blatt = (blatt: unknown) => (vi.stubGlobal('document', { elementFromPoint: () => ({ closest: () => blatt }) }), import('#lib/zurueck'));
	it('schließt nur das Blatt, die Seite bleibt', async () => {
		const blatt = { requestClose: vi.fn(), hasAttribute: () => false };
		const { blatt_zuerst } = await mit_blatt(blatt);
		const cancel = vi.fn();
		blatt_zuerst({ type: 'popstate', cancel } as never);
		expect([cancel.mock.calls.length, blatt.requestClose.mock.calls.length]).toEqual([1, 1]);
	});
	it('lässt Zurück aus einem Dialog mit data-seite die ganze Seite verlassen', async () => {
		const blatt = { requestClose: vi.fn(), hasAttribute: (name: string) => name === 'data-seite' };
		const { blatt_zuerst } = await mit_blatt(blatt);
		const cancel = vi.fn();
		blatt_zuerst({ type: 'popstate', cancel } as never);
		expect([cancel.mock.calls.length, blatt.requestClose.mock.calls.length]).toEqual([0, 0]);
	});
	it('mischt sich sonst nicht ein', async () => {
		const cancel = vi.fn();
		(await mit_blatt(null)).blatt_zuerst({ type: 'popstate', cancel } as never);
		(await mit_blatt({ requestClose: vi.fn() })).blatt_zuerst({ type: 'link', cancel } as never);
		expect(cancel).not.toHaveBeenCalled();
	});
	it('über den Einstellungen geht erst das obere zu, die Einstellungen bleiben', async () => {
		const blatt = { requestClose: vi.fn() };
		const forward = vi.fn();
		vi.stubGlobal('history', { forward });
		const ort = { href: 'https://app.example.org/dort' };
		vi.stubGlobal('location', ort);
		const { ueber_den_einstellungen } = await mit_blatt(blatt);
		const e = { stopImmediatePropagation: vi.fn() } as unknown as PopStateEvent;
		ueber_den_einstellungen(e);
		expect(forward).not.toHaveBeenCalled();
		page.state = { einstellungen: true };
		// Vorwärts auf eine andere Seite: Darum kümmert sich `blatt_zuerst`.
		ueber_den_einstellungen(e);
		expect(forward).not.toHaveBeenCalled();
		ort.href = page.url.href;
		ueber_den_einstellungen(e);
		// Das Vorgehen meldet sich selbst noch einmal.
		ueber_den_einstellungen(e);
		expect([forward.mock.calls.length, blatt.requestClose.mock.calls.length, vi.mocked(e.stopImmediatePropagation).mock.calls.length]).toEqual([1, 1, 1]);
	});
});

describe('Was im Verlauf davor liegt', () => {
	const gehen = async () => {
		const { merken, verlassen, verlauf } = await import('#lib/verlauf.svelte');
		return {
			verlauf,
			verlassen,
			zu: (von: string | null, nach: string, delta?: number) => merken({ type: delta === undefined ? 'link' : 'popstate', from: von === null ? null : { url: url(von) }, to: { url: url(nach) }, delta })
		};
	};
	it('nach einem Abstecher zu einem anderen Bereich und zurück ist es wieder die Liste', async () => {
		const { verlauf, zu } = await gehen();
		zu(null, '/aktiv');
		zu('/aktiv', '/alarm/1');
		zu('/alarm/1', '/verlauf');
		zu('/verlauf', '/alarm/1', -1);
		expect(verlauf.davor).toBe('/aktiv');
	});
	it('liegt dort das Einstellungsblatt, führt „‹ Einstellungen“ dorthin', async () => {
		const { verlauf, verlassen, zu } = await gehen();
		zu(null, '/aktiv');
		verlassen(true);
		zu('/aktiv', '/einstellungen/profil');
		expect(verlauf.davor).toBe('/einstellungen');
		zu('/einstellungen/profil', '/aktiv', -1);
		verlassen(false);
		zu('/aktiv', '/alarm/1');
		expect(verlauf.davor).toBe('/aktiv');
	});
	it('direkt aus einer Mitteilung geöffnet weiß es niemand', async () => {
		const { verlauf, zu } = await gehen();
		zu(null, '/alarm/1');
		expect(verlauf.davor).toBeNull();
	});
});
