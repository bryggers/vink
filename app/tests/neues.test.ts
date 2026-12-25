/** Was dazukommt, während jemand liest (lib/neues.svelte.ts). Wann etwas zu hören ist, regelt lib/ansage.ts. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const gesagt = vi.hoisted(() => [] as string[]);
vi.mock('#lib/ansage', () => ({ ansagen: (t: string) => gesagt.push(t) }));
const { neues_ansagen } = await import('#lib/neues.svelte');

/** Svelte ruft den Effekt nach jeder Änderung wieder auf, hier geschieht das von Hand. */
let effekt: () => void;
/** Das Band auf der Seite, und bei welcher Sache sie gerade steht. */
let band: string | null;
let sache: number;
let hinweis: string | null;
beforeEach(() => {
	gesagt.length = 0;
	[band, sache, hinweis] = [null, 97, null];
	vi.stubGlobal('$effect', (f: () => void) => (effekt = f)());
	neues_ansagen(() => band, { zu: () => sache, schon: () => hinweis });
});
afterEach(() => vi.unstubAllGlobals());
const steht = (text: string | null) => ((band = text), effekt());

it('kommt ein Band dazu, ist es einmal zu hören, auch wenn die Seite danach neu lädt', () => {
	steht('Bo ist gerade dran.');
	steht('Bo ist gerade dran.');
	expect(gesagt).toEqual(['Bo ist gerade dran.']);
	steht(null);
	steht('Bo ist gerade dran.');
	expect(gesagt).toHaveLength(2);
});

it('steht es beim Öffnen schon da, liest VoiceOver es von selbst', () => {
	band = 'Bo ist gerade dran.';
	neues_ansagen(() => band);
	steht('Bo ist gerade dran.');
	expect(gesagt).toEqual([]);
});

it('geht es um etwas anderes, ist es nicht neu', () => {
	sache = 98;
	steht('Bo hat überwiesen: 14:32');
	expect(gesagt).toEqual([]);
});

it('sagt es schon der Hinweis, bleibt es dabei, auch wenn er wieder geht', () => {
	hinweis = 'Überwiesen';
	steht('Du hast überwiesen: 14:32');
	hinweis = null;
	steht('Du hast überwiesen: 14:32');
	expect(gesagt).toEqual([]);
});
