/**
 * Eine Seite öffnen, wenn das Netz weg ist (`lib/seitenwechsel.ts`): Es steht da, was dort zuletzt
 * stand, oder die App bleibt, wo sie ist. SvelteKit und der Server sind nachgebaut, die Uhr gestellt.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type Wechsel = { to: { url: URL } | null; type?: string; delta?: number; complete?: Promise<void> | null };
const kit = vi.hoisted(() => ({ navigating: { to: null } as Wechsel, goto: [] as unknown[][], page: { state: { einstellungen: true }, url: new URL('https://app.example.org/liste') } }));
vi.mock('$app/navigation', () => ({ goto: async (...a: unknown[]) => void kit.goto.push(a) }));
vi.mock('$app/state', () => ({ navigating: kit.navigating, page: kit.page }));

const daten = (wort: string) => `{"type":"data","nodes":[{"type":"data","data":["Rahmen ${wort}"]},{"type":"data","data":["${wort}"]}]}\n`;
const NACHGEREICHT = '{"type":"chunk","id":1,"data":["Kurve"]}\n';
const eigene = (text: string, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/sveltekit-data', 'x-sveltekit-version': '7' } });
const proxy = () => new Response('<h1>502 Bad Gateway</h1>', { status: 502, headers: { 'content-type': 'text/html' } });
const haengt = () => new Promise<Response>(() => {});

/** Was der Server gerade antwortet, und wonach gefragt wurde. */
let server: (weg: string) => Promise<Response>;
let gefragt: string[];
let speicher: (RequestCache | undefined)[];
let da: boolean;
const von_vorhin = vi.fn<(um: Date) => void>();
const geblieben = vi.fn<() => void>();
const zweifel = vi.fn<() => void>();
const zurueck = vi.fn<(n: number) => void>();
/** In Vink steckt beides in lib/nachladen.ts. */
let still: { begleiten: () => typeof fetch; still: (neu: () => Promise<unknown>) => Promise<boolean> };
let wechsel: typeof import('#lib/seitenwechsel');
const vor = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
	vi.useFakeTimers({ now: new Date('2026-12-24T09:12:00Z') });
	vi.resetModules();
	vi.clearAllMocks();
	Object.assign(kit, { goto: [] });
	Object.assign(kit.navigating, { to: null, type: undefined, delta: undefined, complete: null });
	[gefragt, speicher, da] = [[], [], true];
	server = async (weg) => eigene(daten(weg));
	vi.stubGlobal('location', new URL('https://app.example.org/liste'));
	vi.stubGlobal('history', { go: zurueck });
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
	vi.stubGlobal('window', Object.assign(new EventTarget(), {
		fetch: (was: string | URL, wie?: RequestInit) => {
			const url = new URL(was);
			gefragt.push(`${wie?.method ?? 'GET'} ${url.pathname}`);
			speicher.push(wie?.cache);
			return server(url.pathname.replace('/__data.json', ''));
		}
	}));
	const { abrufe_begleiten, still_laden } = await import('#lib/nachladen');
	still = { begleiten: abrufe_begleiten, still: (neu) => still_laden(location.pathname, new AbortController().signal, neu) };
	wechsel = await import('#lib/seitenwechsel');
	wechsel.wechsel_absichern({ erreichbar: async () => da, zweifel, von_vorhin, geblieben });
	still.begleiten();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Wie SvelteKit Daten holt. `bekam`: was es zu sehen bekam, `null`: nichts, es wartet. */
function holen(weg: string, maske = '01') {
	const x = { bekam: null as string | null };
	const url = new URL(`https://app.example.org${weg.replace(/(\?|$)/, '/__data.json$1')}`);
	url.searchParams.append('x-sveltekit-invalidated', maske);
	void window.fetch(url.href, {}).then(async (a) => (x.bekam = `${a.status} ${await a.text()}`), (f: Error) => (x.bekam = f.name));
	return x;
}
/** Ein Tipp auf einen Verweis, `delta` für einen Schritt im Verlauf. */
function oeffnen(weg: string, delta?: number) {
	const url = new URL(weg, location.href);
	Object.assign(kit.navigating, { to: { url }, type: delta ? 'popstate' : 'link', delta, complete: Promise.resolve() });
	wechsel.geht_los(url);
	return holen(weg);
}
const angekommen = () => Object.assign(kit.navigating, { to: null, complete: null });
/** Einmal mit Netz dort gewesen. */
async function war_dort(weg: string) {
	const x = oeffnen(weg);
	await vor(1);
	angekommen();
	return x;
}
const kein_netz = async () => Promise.reject(new TypeError('Load failed'));

test('Jede Frage geht am Zwischenspeicher vorbei, auch die zweite: Chrome hielte sie sonst hinter der ersten zurück, die in einer toten Leitung hängt', async () => {
	const antworten = [haengt, async () => eigene(daten('da'))];
	server = () => antworten.shift()!();
	const x = oeffnen('/langsam');
	await vor(1501);
	expect(x.bekam).toBe(`200 ${daten('da')}`);
	expect(speicher).toEqual(['no-store', 'no-store']);
});

test('mit Netz ändert sich nichts', async () => {
	expect(await war_dort('/offen')).toEqual({ bekam: `200 ${daten('/offen')}` });
	expect([gefragt, kit.goto, geblieben.mock.calls.length, von_vorhin.mock.calls.length]).toEqual([['GET /offen/__data.json'], [], 0, 0]);
});

describe('Ohne Netz', () => {
	test('zweifelt die App an dem, was gleich dasteht, noch ehe es zu sehen ist, und mit Netz nie', async () => {
		await war_dort('/offen');
		expect(zweifel).not.toHaveBeenCalled();
		server = kein_netz;
		let bekam_schon: string | null | undefined;
		const x = oeffnen('/offen');
		zweifel.mockImplementationOnce(() => (bekam_schon = x.bekam));
		await vor(1);
		expect([zweifel.mock.calls.length, bekam_schon, x.bekam?.slice(0, 3)]).toEqual([1, null, '200']);
		// Auch, wenn sie bleibt, wo sie ist: Was dort steht, ist ja auch von vorhin.
		angekommen();
		oeffnen('/unbekannt');
		await vor(4000);
		expect([zweifel.mock.calls.length, geblieben.mock.calls.length]).toEqual([2, 1]);
	});

	test('fürs Vorladen zweifelt niemand', async () => {
		server = kein_netz;
		holen('/offen');
		await vor(4000);
		expect(zweifel).not.toHaveBeenCalled();
	});

	test.each([['kein Netz', kein_netz], ['ein Proxy antwortet statt der App', async () => proxy()]])('steht da, was dort zuletzt stand (%s), und der Rahmen bleibt der frischere', async (_was, antwort) => {
		server = async (weg) => eigene(daten(weg) + NACHGEREICHT);
		await war_dort('/offen');
		await vor(60_000);
		server = antwort;
		const x = oeffnen('/offen');
		await vor(1);
		expect(x.bekam).toBe(`200 {"type":"data","nodes":[{"type":"skip"},{"type":"data","data":["/offen"]}]}\n${NACHGEREICHT}`);
		expect(von_vorhin.mock.calls).toEqual([[new Date('2026-12-24T09:12:00Z')]]);
		expect([kit.goto, geblieben.mock.calls.length]).toEqual([[], 0]);
	});

	test('war man dort noch nicht, bleibt die App, wo sie ist, samt offenem Blatt', async () => {
		server = kein_netz;
		const x = oeffnen('/offen');
		await vor(2400);
		expect([x.bekam, kit.goto]).toEqual([null, []]);
		await vor(60_000);
		// Den Wechsel gibt es dann nicht mehr. Beim nächsten Tipp setzt SvelteKit neu an.
		expect(x.bekam).toBe('200 {"type":"redirect","status":303,"location":"/offen"}');
		expect(kit.goto).toEqual([['https://app.example.org/liste', { shallow: true, replace: true, reset: false, state: { einstellungen: true } }]]);
		expect([geblieben.mock.calls.length, zurueck.mock.calls.length]).toEqual([1, 0]);
	});

	test('auch nach einem Schritt zurück, der noch unterwegs war: Oben steht schon die andere Adresse, zu sehen ist die alte Seite', async () => {
		server = kein_netz;
		vi.stubGlobal('location', new URL('https://app.example.org/davor'));
		oeffnen('/offen');
		await vor(3000);
		expect(kit.goto[0][0]).toBe('https://app.example.org/liste');
	});

	test('ist es gleich wieder da, etwa weil das iPhone eben aufwachte, gilt der Tipp', async () => {
		server = kein_netz;
		const x = oeffnen('/offen');
		await vor(1500);
		expect([x.bekam, geblieben.mock.calls.length]).toEqual([null, 0]);
		server = async (weg) => eigene(daten(weg));
		await vor(500);
		expect([x.bekam, geblieben.mock.calls.length]).toEqual([`200 ${daten('/offen')}`, 0]);
	});

	test('bei einem Schritt im Verlauf steht die Adresse schon da, dann geht es den Schritt wieder zurück', async () => {
		server = kein_netz;
		const x = oeffnen('/offen', -1);
		await vor(3000);
		expect([zurueck.mock.calls, kit.goto, geblieben.mock.calls.length]).toEqual([[[1]], [], 1]);
		// Erst wenn SvelteKit den Schritt zurück gesehen hat, sonst finge es gleich noch einmal an.
		expect(x.bekam).toBeNull();
		window.dispatchEvent(new Event('popstate'));
		await vor(1);
		expect(x.bekam).toContain('"redirect"');
	});

	test('scheitert nur das Vorladen, sagt niemand etwas', async () => {
		await war_dort('/offen');
		server = kein_netz;
		const x = holen('/offen');
		await vor(1);
		expect([x.bekam, geblieben.mock.calls.length, von_vorhin.mock.calls.length, kit.goto]).toEqual(['TypeError', 0, 0, []]);
	});

	test('hat inzwischen jemand woanders getippt, lädt der alte Abruf nicht noch die ganze Seite neu', async () => {
		const reisst_ab: Record<string, (f: Error) => void> = {};
		server = (weg) => new Promise((_ja, nein) => (reisst_ab[weg] = nein));
		const alt = oeffnen('/ablage?q=Strom');
		const neu = oeffnen('/offen');
		reisst_ab['/ablage'](new TypeError('Load failed'));
		await vor(1);
		expect([alt.bekam, neu.bekam, geblieben.mock.calls.length]).toEqual(['200 {"type":"redirect","status":303,"location":"/ablage?q=Strom"}', null, 0]);
	});

	test('dieselbe Seite mit anderer Ansicht ist eine andere', async () => {
		await war_dort('/offen?ansicht=erledigt');
		server = kein_netz;
		oeffnen('/offen');
		await vor(3000);
		expect(geblieben).toHaveBeenCalledOnce();
	});
});

describe('Die Antwort hängt', () => {
	test('und der Server ist nicht zu erreichen, etwa weil das VPN aus ist: Nach zwei Sekunden geht es weiter', async () => {
		await war_dort('/offen');
		[server, da] = [haengt, false];
		const x = oeffnen('/offen');
		await vor(1400);
		expect(x.bekam).toBeNull();
		await vor(200);
		expect([x.bekam?.slice(0, 3), von_vorhin.mock.calls.length]).toEqual(['200', 1]);
	});

	test('begann es als Vorladen, gilt es ab dem Tipp für die Seite', async () => {
		[server, da] = [haengt, false];
		const x = holen('/offen');
		await vor(100);
		// SvelteKit übernimmt den Abruf und fragt kein zweites Mal.
		Object.assign(kit.navigating, { to: { url: new URL('/offen', location.href) }, type: 'link', complete: Promise.resolve() });
		await vor(2000);
		expect([geblieben.mock.calls.length, kit.goto.length]).toEqual([1, 1]);
	});

	test('begann es als Vorladen und tippte jemand dann doch woandershin, lädt es nicht die ganze Seite neu', async () => {
		[server, da] = [haengt, false];
		const x = holen('/offen');
		wechsel.geht_los(new URL('/offen', location.href));
		oeffnen('/ablage');
		await vor(2000);
		expect(x.bekam).toBe('200 {"type":"redirect","status":303,"location":"/offen"}');
	});

	test('und der Server ist da, nur langsam: Dann darf es dauern', async () => {
		server = () => new Promise((fertig) => setTimeout(() => fertig(eigene(daten('spät'))), 9000));
		const x = oeffnen('/ablage');
		await vor(8900);
		expect(x.bekam).toBeNull();
		await vor(200);
		expect([x.bekam, geblieben.mock.calls.length, gefragt.length]).toEqual([`200 ${daten('spät')}`, 0, 2]);
		await vor(60_000);
		expect(geblieben).not.toHaveBeenCalled();
	});

	test('in einer Leitung, die es seit dem Aufwachen nicht mehr gibt: Es fragt noch einmal und nimmt, was zuerst kommt', async () => {
		server = haengt;
		const x = oeffnen('/offen');
		await vor(1000);
		server = async (weg) => eigene(daten(weg));
		await vor(600);
		expect([x.bekam, gefragt.length, geblieben.mock.calls.length]).toEqual([`200 ${daten('/offen')}`, 2, 0]);
	});

	test('reißt der eine Versuch ab, zählt noch der andere', async () => {
		let reisst_ab!: (f: Error) => void;
		server = () => new Promise((_ja, nein) => (reisst_ab = nein));
		const x = oeffnen('/ablage');
		await vor(1000);
		server = () => new Promise((fertig) => setTimeout(() => fertig(eigene(daten('zweiter'))), 5000));
		await vor(2200);
		reisst_ab(new TypeError('Load failed'));
		await vor(6000);
		expect([x.bekam, geblieben.mock.calls.length]).toEqual([`200 ${daten('zweiter')}`, 0]);
	});

	test('aber nicht ewig', async () => {
		server = haengt;
		oeffnen('/ablage');
		await vor(33_000);
		expect(geblieben).toHaveBeenCalledOnce();
	});
});

describe('Gemerkt bleibt nur, was noch stimmt', () => {
	const ohne_netz = async () => {
		server = kein_netz;
		oeffnen('/offen');
		await vor(3000);
		return von_vorhin.mock.calls.length ? 'von vorhin' : 'geblieben';
	};
	test('hat man selbst etwas geändert, gilt nichts davon mehr', async () => {
		await war_dort('/offen');
		await window.fetch('https://app.example.org/liste?/erledigen', { method: 'POST' });
		expect(await ohne_netz()).toBe('geblieben');
	});

	test('auch nicht, was währenddessen unterwegs war: Vielleicht las der Server es noch davor', async () => {
		let antworten!: (a: Response) => void;
		server = (weg) => (weg === '/offen' ? new Promise((ja) => (antworten = ja)) : Promise.resolve(eigene('{}')));
		oeffnen('/offen');
		await window.fetch('https://app.example.org/liste?/erledigen', { method: 'POST' });
		antworten(eigene(daten('/offen')));
		await vor(1);
		angekommen();
		expect(await ohne_netz()).toBe('geblieben');
	});

	test('auch nicht, was geladen wurde, ehe die Antwort auf die Änderung da war', async () => {
		let geaendert!: (a: Response) => void;
		server = (weg) => (weg === '/liste' ? new Promise((ja) => (geaendert = ja)) : Promise.resolve(eigene(daten(weg))));
		const auftrag = window.fetch('https://app.example.org/liste?/erledigen', { method: 'POST' });
		await war_dort('/offen');
		geaendert(eigene('{}'));
		await auftrag;
		expect(await ohne_netz()).toBe('geblieben');
	});

	test('kam sie dazwischen, liest es noch einmal: Eben abgehakt, stünde es dort sonst wieder offen', async () => {
		let antworten!: (a: Response) => void;
		server = (weg) => (weg === '/offen' ? new Promise((ja) => (antworten = ja)) : Promise.resolve(eigene('{}')));
		const x = oeffnen('/offen');
		await window.fetch('https://app.example.org/liste?/erledigen', { method: 'POST' });
		server = async () => eigene(daten('danach'));
		antworten(eigene(daten('davor')));
		await vor(1);
		expect(x.bekam).toContain('"danach"');
	});

	test('das aber höchstens zweimal, auch wenn sich ständig etwas ändert', async () => {
		server = async () => (wechsel.vergessen(), eigene(daten('nie frisch')));
		const x = oeffnen('/offen');
		await vor(1);
		expect([gefragt.length, x.bekam?.slice(0, 3)]).toEqual([3, '200']);
	});

	test('meldet der Server eine Änderung von jemand anderem, auch nicht', async () => {
		await war_dort('/offen');
		wechsel.vergessen();
		expect(await ohne_netz()).toBe('geblieben');
	});

	test('was still nachgeladen wird, ist das Neueste', async () => {
		vi.stubGlobal('location', new URL('https://app.example.org/offen'));
		await war_dort('/offen');
		server = async () => eigene(daten('frisch'));
		const x: string[] = [];
		await still.still(async () => x.push(await (await window.fetch('https://app.example.org/offen/__data.json?x-sveltekit-invalidated=11', {})).text()));
		await vor(1);
		server = kein_netz;
		const danach = oeffnen('/offen');
		await vor(1);
		expect(danach.bekam).toContain('"frisch"');
	});

	test('eine Umleitung zur Anmeldung ist nichts zum Merken', async () => {
		server = async () => eigene('{"type":"redirect","status":303,"location":"/anmelden"}');
		await war_dort('/offen');
		expect(await ohne_netz()).toBe('geblieben');
	});

	describe('Die Seite, mit der die App aufging, kommt ohne Abruf und wird deshalb nachgeholt.', () => {
		beforeEach(() => vi.stubGlobal('location', new URL('https://app.example.org/offen')));
		test('Auch, wenn man dann schon woanders ist: Gerade dann will man zurück', async () => {
			wechsel.start_merken(still.begleiten());
			await vor(1000);
			vi.stubGlobal('location', new URL('https://app.example.org/dokument/3'));
			await vor(2100);
			expect(gefragt).toEqual(['GET /offen/__data.json']);
			expect(await ohne_netz()).toBe('von vorhin');
		});

		test('Kommt das spät, ersetzt es nichts Neueres', async () => {
			let start!: (a: Response) => void;
			server = () => new Promise((ja) => (start = ja));
			wechsel.start_merken(still.begleiten());
			await vor(3100);
			server = async () => eigene(daten('neuer'));
			await war_dort('/offen');
			start(eigene(daten('vom Start')));
			await vor(1);
			server = kein_netz;
			const x = oeffnen('/offen');
			await vor(1);
			expect(x.bekam).toContain('"neuer"');
		});

		test('Scheitert es, stört das niemanden, der gerade dieselbe Seite öffnet', async () => {
			let scheitern!: (f: Error) => void;
			server = () => new Promise((_ja, nein) => (scheitern = nein));
			wechsel.start_merken(still.begleiten());
			await vor(3100);
			let antworten!: (a: Response) => void;
			server = () => new Promise((ja) => (antworten = ja));
			const x = oeffnen('/offen');
			scheitern(new TypeError('Load failed'));
			await vor(10);
			expect(geblieben).not.toHaveBeenCalled();
			antworten(eigene(daten('/offen')));
			await vor(1);
			expect(x.bekam).toBe(`200 ${daten('/offen')}`);
		});

		test('Kommt es nicht ganz, belegt es nach zehn Sekunden keine Verbindung mehr', async () => {
			let halt: AbortSignal | null | undefined;
			wechsel.start_merken(((_was, wie) => {
				halt = wie?.signal;
				return Promise.resolve(new Response(new ReadableStream({ start: (s) => halt!.addEventListener('abort', () => s.error(halt!.reason)) }), { headers: { 'x-sveltekit-version': '7' } }));
			}) as typeof fetch);
			await vor(12_900);
			expect(halt?.aborted).toBe(false);
			await vor(200);
			expect([halt?.aborted, vi.getTimerCount()]).toEqual([true, 0]);
		});
	});

	test('höchstens dreißig Seiten', async () => {
		await war_dort('/offen');
		for (let i = 0; i < 30; i++) await war_dort(`/dokument/${i}`);
		expect(await ohne_netz()).toBe('geblieben');
	});
});

test('einen Fehler der App selbst soll man lesen können', async () => {
	server = async () => eigene('{"type":"data","nodes":[null,{"type":"error","error":{"message":"Home Assistant antwortet gerade nicht.","status":502}}]}\n');
	const x = oeffnen('/dokument/3');
	await vor(1);
	expect([x.bekam?.includes('Home Assistant'), geblieben.mock.calls.length]).toEqual([true, 0]);
});
