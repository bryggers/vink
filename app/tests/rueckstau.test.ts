/** Ereignisströme an jemanden, der gerade nicht liest (lib/server/live.ts): Der Speicher des Servers darf daran nicht wachsen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alle_stroeme_schliessen, ereignisstrom, melden, stand, type Ereignis } from '#lib/server/live';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
	alle_stroeme_schliessen();
	vi.useRealTimers();
});

const mitteilung = (name: string): Ereignis => ({ art: 'mitteilung', daten: { art: 'alarm', name, titel: name, text: '', schwere: 'warning', feuernd: 1, behoben: 0, alarm_ids: [1] } });
/** Wie `/live` (Seite) und `/api/v1/ereignisse` (Programm). */
function oeffnen(wer: 'seite' | 'programm') {
	const uebersetzen = (e: Ereignis) => (e.art === 'aenderung' ? (wer === 'seite' ? { name: 'aenderung', daten: stand() } : { name: 'alarme', daten: {} }) : wer === 'seite' ? null : { name: 'mitteilung', daten: e.daten.name });
	const leser = ereignisstrom(new AbortController().signal, { wem: wer === 'seite' ? 'sitzung:x' : 'schluessel:x', gilt: async () => true }, uebersetzen).body!.getReader();
	/** Ein Lesen, auf das noch nichts kam, gilt weiter: Sonst ginge das Nächste daran verloren. */
	let offen: ReturnType<typeof leser.read> | null = null;
	return {
		/** Alles, was bis jetzt da ist. */
		async lesen() {
			let text = '';
			let zu = false;
			for (;;) {
				offen ??= leser.read();
				const teil = await Promise.race([offen, vi.advanceTimersByTimeAsync(5).then(() => null)]);
				if (!teil) break;
				offen = null;
				if (teil.done) {
					zu = true;
					break;
				}
				text += new TextDecoder().decode(teil.value);
			}
			return { ereignisse: [...text.matchAll(/event: (\w+)\ndata: (.*)\n/g)].map(([, n, d]) => [n, JSON.parse(d)]), zu };
		}
	};
}

describe('Liest gerade niemand', () => {
	it('bekommt eine Seite danach nur den jüngsten Stand, nicht fünfhundert', async () => {
		const s = oeffnen('seite');
		for (let i = 0; i < 500; i++) melden();
		const { ereignisse, zu } = await s.lesen();
		expect(ereignisse.length).toBeLessThan(5);
		expect(ereignisse.at(-1)).toEqual(['aenderung', stand()]);
		expect(zu).toBe(false);
	});

	it('geht einem Programm keine Mitteilung verloren, und „neu laden“ kommt nach der letzten', async () => {
		const p = oeffnen('programm');
		for (let i = 0; i < 40; i++) {
			melden();
			melden(mitteilung(`M${i}`));
			melden();
		}
		const { ereignisse } = await p.lesen();
		expect(ereignisse.filter(([n]) => n === 'mitteilung').map(([, d]) => d)).toEqual(Array.from({ length: 40 }, (_, i) => `M${i}`));
		expect(ereignisse.filter(([n]) => n === 'alarme').length).toBeLessThan(5);
		expect(ereignisse.at(-1)![0]).toBe('alarme');
	});

	it('wird getrennt, wer zu viele liegen lässt: Beim neuen Verbinden lädt er ohnehin alles', async () => {
		const p = oeffnen('programm');
		for (let i = 0; i < 500; i++) melden(mitteilung(`M${i}`));
		expect((await p.lesen()).zu).toBe(true);
	});

	it('und wer auch am übernächsten Lebenszeichen nicht liest', async () => {
		const s = oeffnen('seite');
		for (let i = 0; i < 5; i++) melden();
		await vi.advanceTimersByTimeAsync(80_000);
		expect((await s.lesen()).zu).toBe(true);
	});
});

it('wer liest, bleibt verbunden und bekommt jede Änderung', async () => {
	const s = oeffnen('seite');
	await s.lesen();
	for (let i = 0; i < 8; i++) {
		melden();
		expect((await s.lesen()).ereignisse).toEqual([['aenderung', stand()]]);
		await vi.advanceTimersByTimeAsync(25_000);
		const { ereignisse, zu } = await s.lesen();
		expect([ereignisse, zu]).toEqual([[['puls', 1]], false]);
	}
});
