/** Eine Antwort an SvelteKit weitergeben, ohne dass es je an ihr scheitert (lib/behutsam.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { behutsam_holen, nur_noch } from '#lib/behutsam';

const text = (s: string) => new TextEncoder().encode(s);
/** Der Server: schickt, was `schreiben` bekommt. `offen`, solange die Verbindung steht. `davor`: Es antwortet nicht SvelteKit, sondern ein Proxy davor. */
function antwortet(zeilen: string[] = [], { status = 200, art = 'text/sveltekit-data', davor = false } = {}) {
	let c!: ReadableStreamDefaultController<Uint8Array>;
	const s = {
		offen: true,
		schreiben: (z: string) => c.enqueue(text(z)),
		zu: () => c.close(),
		abriss: () => c.error(new TypeError('Load failed')),
		antwort: new Response(new ReadableStream<Uint8Array>({ start: (x) => void (c = x), cancel: () => void (s.offen = false) }), { status, headers: { 'content-type': art, ...(davor ? {} : { 'x-sveltekit-version': '7' }) } })
	};
	for (const z of zeilen) s.schreiben(z);
	return s;
}
type Server = ReturnType<typeof antwortet>;

let sichtbar: EventTarget & { visibilityState: string };
beforeEach(() => {
	vi.useFakeTimers();
	sichtbar = Object.assign(new EventTarget(), { visibilityState: 'visible' });
	vi.stubGlobal('document', sichtbar);
});
afterEach(() => {
	expect(vi.getTimerCount()).toBe(0);
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
const geht = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Holt die Antwort und liest sie wie SvelteKit. `text: null`: Es bekam keine und wartet. `zu`: Sie ist zu Ende. */
async function holen(s: Server | Error, signal = new AbortController().signal, auch_fehler = false, seite?: string) {
	const da = { text: null as string | null, zu: false, gescheitert: 0, kopf: null as string | null };
	void behutsam_holen(async () => (s instanceof Error ? Promise.reject(s) : s.antwort), { signal, auch_fehler, seite, gescheitert: () => void da.gescheitert++ }).then(async (a) => {
		da.text = '';
		da.kopf = a.headers.get('x-sveltekit-version');
		for await (const teil of a.body as unknown as AsyncIterable<Uint8Array>) da.text += new TextDecoder().decode(teil);
		da.zu = true;
	});
	await geht(0);
	return da;
}
const EINS = '{"type":"data","nodes":[null,{"type":"data","data":[1]}]}\n';
const ZWEI = '{"type":"chunk","id":1,"data":[2]}\n';

describe('Eine Antwort für SvelteKit', () => {
	it('geht ganz durch, mit ihren Kopfzeilen, auch in krummen Stücken und ohne Umbruch am Ende', async () => {
		const s = antwortet(['{"a"', ':1}\n{"b":', '2}\n', '{"c":3}']);
		s.zu();
		expect(await holen(s)).toEqual({ text: '{"a":1}\n{"b":2}\n{"c":3}', zu: true, kopf: '7', gescheitert: 0 });
	});
	it('reißt sie in der ersten Zeile ab, erfährt es davon nichts', async () => {
		const s = antwortet(['{"a"', ':']);
		const da = await holen(s);
		s.abriss();
		await geht(0);
		expect(da).toMatchObject({ text: null, gescheitert: 1 });
		const leer = antwortet();
		leer.zu();
		expect(await holen(leer)).toMatchObject({ text: null, gescheitert: 1 });
	});
	it('reißt sie später ab, fehlt nur der Rest, nie eine halbe Zeile', async () => {
		const s = antwortet([`${EINS}{"b"`, ':2']);
		const da = await holen(s);
		s.abriss();
		await geht(0);
		expect(da).toMatchObject({ text: EINS, zu: true });
	});

	it('dasselbe, wenn jemand davor mittendrin sauber auflegt', async () => {
		const zu = async (...zeilen: string[]) => {
			const s = antwortet(zeilen);
			s.zu();
			return holen(s);
		};
		expect(await zu('{"type":"data","nodes":[')).toMatchObject({ text: null, gescheitert: 1 });
		expect(await zu('{"type":"data","nodes":[\n')).toMatchObject({ text: null, gescheitert: 1 });
		expect(await zu(EINS, '{"type":"chunk","id"')).toMatchObject({ text: EINS, zu: true, gescheitert: 0 });
		expect(await zu(EINS, ZWEI.trim())).toMatchObject({ text: EINS + ZWEI.trim(), zu: true });
	});

	it('was sich wieder legt, kommt nicht an: Fehler des Servers, zu viele Anfragen, eine fremde Seite, kein Netz', async () => {
		const klartext = { art: 'text/plain', davor: true };
		const fremd = [
			...[500, 502, 503, 504, 408, 425, 429].map((status) => antwortet(['{"message":"x"}'], { status, art: 'application/json' })),
			antwortet(['<h1>Anmelden</h1>'], { art: 'text/html', davor: true }),
			antwortet(['{"message":"Zugriff verweigert"}'], { status: 403, art: 'application/json', davor: true }),
			antwortet(['Willkommen im WLAN\n'], klartext),
			antwortet(['404 page not found\n'], { status: 404, ...klartext }),
			new TypeError('Load failed')
		];
		for (const s of fremd) {
			if (!(s instanceof Error)) s.zu();
			expect(await holen(s), s instanceof Error ? s.message : String(s.antwort.status)).toMatchObject({ text: null, gescheitert: 1 });
		}
	});
	it('einem 404 ohne Fassung glaubt es beim Nachladen nicht, auch wenn es aussieht wie von SvelteKit: Die Seite gibt es ja', async () => {
		const fremd = antwortet(['{"status":404,"message":"Proxy blockiert"}'], { status: 404, art: 'application/json', davor: true });
		fremd.zu();
		expect(await holen(fremd)).toMatchObject({ text: null, gescheitert: 1 });
	});

	it('fragt gar nicht erst, wenn es vorher schon abgebrochen ist', async () => {
		let gefragt = 0;
		let gescheitert = 0;
		void behutsam_holen(async () => (gefragt++, new Response()), { signal: AbortSignal.abort(), gescheitert: () => void gescheitert++ });
		await geht(1);
		expect([gefragt, gescheitert]).toEqual([0, 1]);
	});

	it('geht eine Seite auf, kommt ein Fehler der App selbst an, einer von davor auch dann nicht', async () => {
		const eigen = antwortet(['{"type":"data","nodes":[null,{"type":"error","error":{"message":"Home Assistant antwortet gerade nicht.","status":502}}]}\n']);
		eigen.zu();
		expect(await holen(eigen, undefined, true)).toMatchObject({ text: expect.stringContaining('Home Assistant'), gescheitert: 0 });
		const kaputt = antwortet(['{"message":"Internal Error"}'], { status: 500, art: 'application/json' });
		kaputt.zu();
		expect(await holen(kaputt, undefined, true)).toMatchObject({ text: '{"message":"Internal Error"}', gescheitert: 0 });
		const kein_weg = antwortet(['{"status":404,"message":"Not Found"}'], { status: 404, art: 'application/json', davor: true });
		kein_weg.zu();
		expect(await holen(kein_weg, undefined, true)).toMatchObject({ gescheitert: 0 });
		for (const status of [403, 404, 502, 503]) {
			const davor = antwortet(['{"message":"x"}'], { status, art: 'application/json', davor: true });
			davor.zu();
			expect(await holen(davor, undefined, true), String(status)).toMatchObject({ text: null, gescheitert: 1 });
		}
	});
	it('auch nicht, wenn der Fehler mit Status 200 in der ersten Zeile steckt', async () => {
		const knoten = (status: number) => `{"type":"data","nodes":[null,{"type":"error","error":{"message":"x","status":${status}}}]}\n`;
		for (const status of [500, 503, 429]) {
			const s = antwortet([knoten(status)]);
			expect(await holen(s), String(status)).toMatchObject({ text: null, gescheitert: 1 });
			expect(s.offen).toBe(false);
		}
		for (const status of [403, 404]) {
			const s = antwortet([knoten(status)]);
			s.zu();
			expect(await holen(s), String(status)).toMatchObject({ text: knoten(status), gescheitert: 0 });
		}
	});
	it('ein klares Nein und eine Weiterleitung kommen an', async () => {
		const nein = antwortet(['{"message":"weg","status":404}'], { status: 404, art: 'application/json' });
		const weiter = antwortet(['{"type":"redirect","location":"/anmelden"}'], { art: 'application/json' });
		for (const s of [nein, weiter]) {
			s.zu();
			expect(await holen(s)).toMatchObject({ zu: true, gescheitert: 0 });
		}
	});
});

describe('Was eine Seite nachreicht', () => {
	it('darf langsam sein, verloren geht davon nichts', async () => {
		const s = antwortet([EINS]);
		const da = await holen(s);
		for (let i = 0; i < 5; i++) {
			await geht(55_000);
			s.schreiben(ZWEI);
		}
		s.zu();
		await geht(0);
		expect(da).toMatchObject({ text: EINS + ZWEI.repeat(5), zu: true });
	});
	it('kommt aber eine Minute nichts, ist die Verbindung frei', async () => {
		const s = antwortet([EINS, '{"type":"chu']);
		const da = await holen(s);
		await geht(59_000);
		expect([da.zu, s.offen]).toEqual([false, true]);
		await geht(1000);
		expect([da.text, da.zu, s.offen]).toEqual([EINS, true, false]);
	});
	it('lädt daneben eine andere Seite vor, kommt der Rest trotzdem; erst wenn sie zu sehen ist, wartet niemand mehr darauf', async () => {
		const [liste, beleg] = [antwortet([EINS]), antwortet([EINS])];
		const eins = await holen(liste, undefined, false, '/liste');
		const zwei = await holen(beleg, undefined, false, '/beleg');
		liste.schreiben(ZWEI);
		await geht(1);
		expect([eins.text, eins.zu]).toEqual([EINS + ZWEI, false]);
		nur_noch('/beleg');
		await geht(1);
		expect([eins.zu, liste.offen, zwei.zu, beleg.offen]).toEqual([true, false, false, true]);
		beleg.schreiben(ZWEI);
		beleg.zu();
		await geht(1);
		expect(zwei).toMatchObject({ text: EINS + ZWEI, zu: true });
	});

	it('ist überholt, sobald die nächste Antwort steht, und nicht vorher', async () => {
		const erste = antwortet([EINS]);
		const da = await holen(erste);
		const kaputt = antwortet([], { status: 502 });
		kaputt.zu();
		await holen(kaputt);
		const haengt = antwortet(['{"type"']);
		await holen(haengt);
		expect([da.zu, erste.offen]).toEqual([false, true]);
		const naechste = antwortet([EINS]);
		await holen(naechste);
		expect([da.zu, erste.offen, naechste.offen]).toEqual([true, false, true]);
		naechste.zu();
		haengt.zu();
		await geht(0);
	});
	it('endet im Hintergrund nach kurzer Schonzeit, und wer nur kurz wegsieht, verliert nichts', async () => {
		const blick = (zustand: string) => {
			sichtbar.visibilityState = zustand;
			sichtbar.dispatchEvent(new Event('visibilitychange'));
		};
		const s = antwortet([EINS]);
		const da = await holen(s);
		blick('hidden');
		await geht(4000);
		blick('visible');
		await geht(10_000);
		expect(s.offen).toBe(true);
		blick('hidden');
		await geht(5000);
		expect([da.zu, s.offen]).toEqual([true, false]);
	});
	it('endet auch, wenn die App ihn nicht mehr will', async () => {
		const halt = new AbortController();
		const s = antwortet([EINS]);
		const da = await holen(s, halt.signal);
		halt.abort();
		await geht(0);
		expect([da.text, da.zu, s.offen]).toEqual([EINS, true, false]);
	});
});
