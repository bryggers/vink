/** Ein Formular mit `use:enhance` wartet nicht ewig (lib/frist.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('Frist für ein Formular', () => {
	let befristen: typeof import('#lib/frist').befristen;
	let antwort: (signal: AbortSignal) => Promise<Response>;
	const abbruch = (signal: AbortSignal) => new Promise<never>((_, nein) => signal.addEventListener('abort', () => nein(new DOMException('weg', 'AbortError'))));
	/** Was SvelteKit für `use:enhance` tut: Es verschweigt nur einen Abbruch. */
	const absenden = async (controller: AbortController) => {
		try {
			const a = await window.fetch('/anmelden', { method: 'POST', signal: controller.signal });
			return { status: a.status, text: await a.text() };
		} catch (f) {
			return (f as Error).name === 'AbortError' ? 'verschwiegen' : (f as Error).constructor.name;
		}
	};

	beforeEach(async () => {
		vi.useFakeTimers();
		vi.resetModules();
		vi.stubGlobal('window', { fetch: (_: string, wie: RequestInit) => antwort(wie.signal!) });
		({ befristen } = await import('#lib/frist'));
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('hängt die Leitung, scheitert es wie ohne Netz, statt verschwiegen zu werden', async () => {
		antwort = abbruch;
		const c = new AbortController();
		befristen({ controller: c });
		const r = absenden(c);
		await vi.advanceTimersByTimeAsync(14_900);
		expect(c.signal.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(200);
		expect(await r).toBe('TypeError');
		// Unterwegs ist danach nichts mehr.
		expect(c.signal.aborted).toBe(true);
	});

	it('auch wenn nur der Inhalt ausbleibt', async () => {
		antwort = async () => new Response(new ReadableStream({ start() {} }));
		const c = new AbortController();
		befristen({ controller: c }, 3000);
		const r = absenden(c);
		await vi.advanceTimersByTimeAsync(3100);
		expect(await r).toBe('TypeError');
	});

	it('kommt die Antwort, geht sie unverändert durch, und die Frist ist vorbei', async () => {
		antwort = async () => new Response('{"type":"failure"}', { status: 400 });
		const c = new AbortController();
		befristen({ controller: c });
		expect(await absenden(c)).toEqual({ status: 400, text: '{"type":"failure"}' });
		await vi.advanceTimersByTimeAsync(60_000);
		expect(c.signal.aborted).toBe(false);
	});

	it('fällt die wahlfreie Prüfung der Antwort durch, scheitert es ebenso', async () => {
		antwort = async () => new Response('<h1>502</h1>', { status: 502 });
		const c = new AbortController();
		const gesehen: unknown[] = [];
		befristen({ controller: c }, 3000, (a, text) => {
			gesehen.push(a.status, text);
			throw new TypeError('Nicht von der App');
		});
		expect(await absenden(c)).toBe('TypeError');
		expect(gesehen).toEqual([502, '<h1>502</h1>']);
	});

	it('gilt nur für das Formular, das darum bat, und jedes hat seine eigene', async () => {
		antwort = abbruch;
		const [ohne, kurz, lang] = [new AbortController(), new AbortController(), new AbortController()];
		befristen({ controller: kurz }, 1000);
		befristen({ controller: lang }, 5000);
		const fertig: string[] = [];
		for (const [n, c] of Object.entries({ ohne, kurz, lang })) void absenden(c).then((r) => fertig.push(`${n} ${r}`));
		await vi.advanceTimersByTimeAsync(1100);
		expect(fertig).toEqual(['kurz TypeError']);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(fertig).toEqual(['kurz TypeError', 'lang TypeError']);
	});
});
