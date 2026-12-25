/** Aktionen aus Code (lib/aktion.ts): eine Frist, eine ehrliche Meldung, und nie ein zweites Mal von selbst. */
import { webcrypto } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Stand } from '#lib/frische';
import { ist_uuid } from '#lib/uuid';

vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

const getan = vi.fn<(s: Stand | null) => void>();
vi.mock('#lib/nachladen', () => ({ getan }));

let kam: { ziel: string; felder: Record<string, string> }[];
let kennungen: string[];
let antwort: (signal: AbortSignal) => Promise<Response>;
const { aktion } = await import('#lib/aktion');

beforeEach(() => {
	vi.useFakeTimers();
	kam = [];
	kennungen = [];
	getan.mockClear();
	vi.stubGlobal('fetch', (ziel: string, wie: { body: FormData; signal: AbortSignal; headers: Record<string, string> }) => {
		kennungen.push(wie.headers['x-vink-auftrag']);
		kam.push({ ziel, felder: Object.fromEntries(wie.body) as Record<string, string> });
		return antwort(wie.signal);
	});
});
afterEach(() => {
	expect(vi.getTimerCount()).toBe(0);
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Nimmt an und antwortet nie: VPN weg, oder Vink hängt. */
const stumm = (signal: AbortSignal) => new Promise<Response>((_, nein) => signal.addEventListener('abort', () => nein(new DOMException('', 'AbortError'))));

describe('Eine Aktion', () => {
	it('sagt der Seite, bei welcher Nummer Vink danach steht', async () => {
		antwort = async () => new Response('{"type":"success","data":{"stumm_id":"x"}}', { headers: { 'x-vink-stand': 'abc 41' } });
		expect(await aktion('/aktiv?/stumm', { id: '7' })).toEqual({ ok: true, daten: { stumm_id: 'x' } });
		expect(kam).toEqual([{ ziel: '/aktiv?/stumm', felder: { id: '7' } }]);
		expect(getan.mock.calls).toEqual([[{ lauf: 'abc', nummer: 41 }]]);
	});

	it('gibt jedem Tipp eine eigene Kennung mit, auch ohne HTTPS', async () => {
		// Dort gibt es kein `crypto.randomUUID`.
		vi.stubGlobal('crypto', { getRandomValues: (x: Uint8Array<ArrayBuffer>) => webcrypto.getRandomValues(x) });
		antwort = async () => new Response('{"type":"success"}', { headers: { 'x-vink-stand': 'abc 41' } });
		for (let i = 0; i < 20; i++) await aktion('/aktiv?/stumm', { id: '7' });
		expect(new Set(kennungen).size).toBe(20);
		expect(kennungen.every((k) => ist_uuid(k) && k[14] === '4')).toBe(true);
	});

	it('gibt weiter, was Vink ablehnt', async () => {
		antwort = async () => new Response('{"type":"failure","status":502,"data":{"fehler":"Alertmanager hat nicht."}}', { status: 502, headers: { 'x-vink-stand': 'abc 40' } });
		expect(await aktion('/aktiv?/stumm', {})).toEqual({ ok: false, fehler: 'Alertmanager hat nicht.' });
	});

	it('wartet nicht für immer, behauptet dann nichts, sieht nach und schickt nichts noch einmal', async () => {
		antwort = stumm;
		const p = aktion('/aktiv?/stumm', { id: '7' });
		await vi.advanceTimersByTimeAsync(8900);
		let fertig = false;
		void p.then(() => (fertig = true));
		await vi.advanceTimersByTimeAsync(0);
		expect(fertig).toBe(false);
		await vi.advanceTimersByTimeAsync(100);
		expect(await p).toMatchObject({ ok: false, unklar: true, fehler: expect.stringContaining('unklar') });
		await vi.advanceTimersByTimeAsync(120_000);
		expect(kam).toHaveLength(1);
		expect(getan.mock.calls).toEqual([[null]]);
	});

	it('wartet auch auf einen Körper nicht, der nie kommt', async () => {
		antwort = async (signal) => new Response(new ReadableStream({ start: (s) => signal.addEventListener('abort', () => s.error(new DOMException('', 'AbortError'))) }));
		const p = aktion('/aktiv?/stumm', {});
		await vi.advanceTimersByTimeAsync(9000);
		expect(await p).toMatchObject({ unklar: true });
	});

	it('ist unklar, wenn nicht Vink selbst antwortet, auch wenn es wie eine Antwort aussieht, und die Seite sieht nach', async () => {
		const proxy = (text: string, status: number, art = 'application/json') => async () => new Response(text, { status, headers: { 'content-type': art } });
		for (const a of [
			() => Promise.reject(new TypeError('Load failed')),
			proxy('<h1>502</h1>', 502, 'text/html'),
			proxy('{"message":"Bad Gateway"}', 502),
			proxy('{"message":"ok"}', 200),
			proxy('null', 200),
			// Auch wenn es genau wie eine von Vink aussieht: Den Kopf hat nur Vink.
			proxy('{"type":"failure","status":502,"message":"Bad Gateway"}', 502),
			proxy('{"type":"success","status":200,"data":{}}', 200),
			// Hier ist die Aktion selbst gestolpert, vielleicht erst nach der Hälfte.
			proxy('{"type":"error","error":{"message":"x"}}', 500)
		]) {
			antwort = a;
			getan.mockClear();
			expect(await aktion('/aktiv?/stumm', {})).toEqual({ ok: false, fehler: 'Vink antwortet nicht. Ob es ankam, ist noch unklar.', unklar: true });
			expect(getan.mock.calls).toEqual([[null]]);
		}
	});

	it('nennt ihr Ziel ganz: Geht es gerade zu einer anderen Seite, ist deren Adresse schon da, und „?/aufheben“ ginge an sie', () => {
		const dateien = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((d) => d.endsWith('.svelte'));
		const relativ = dateien.flatMap((d) => [...readFileSync(`src/${d}`, 'utf8').matchAll(/(?:action=|aktion(?:<.*?>)?\()["'`{]*\?\/\w+/g)].map((m) => `${d}: ${m[0]}`));
		expect(relativ).toEqual([]);
		expect(dateien.length).toBeGreaterThan(30);
	});
});
