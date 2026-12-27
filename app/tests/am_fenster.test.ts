/** Was einmal für die ganze App am Fenster hängt (routes/+layout.svelte): Beim nächsten Umbau soll es nicht still verschwinden. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const layout = readFileSync('src/routes/+layout.svelte', 'utf8');
const fenster = /<svelte:window([\s\S]*?)\n\/>/.exec(layout)![1];

describe('Am Fenster', () => {
	it('gilt der zweite Klick eines Doppelklicks nur dem, was der erste traf', () => {
		expect(fenster).toMatch(/onclickcapture=\{\(e\) => \{\s*doppelklick\(e\);\s*if \(!e\.defaultPrevented\) tipp_weiterreichen\(e\);\s*\}\}/);
	});

	it('merkt sich der Schutz, ob ein Finger drückt oder die Maus', () => {
		expect(fenster).toMatch(/onpointerdowncapture=\{\(e\) => \{\s*aufgesetzt\(e\);/);
	});

	it('gilt eine gehaltene Taste einmal, noch vor allem anderen', () => {
		expect(fenster).toMatch(/onkeydowncapture=\{\(e\) => \{\s*gehalten\(e\);/);
	});

	it('öffnet der Browser keine Datei, die hineinfällt', () => {
		for (const art of ['ondragover', 'ondrop']) expect(fenster).toContain(`${art}={nicht_oeffnen}`);
	});
});

describe('Zu einer Mitteilung', () => {
	it('geht es erst, wenn alle Blätter zu sind, von beiden Wegen aus', () => {
		const weg = /(?:async function hingehen|const hingehen = async)[\s\S]*?\n/.exec(layout)![0] + layout.split(/(?:async function hingehen|const hingehen = async)/)[1].slice(0, 400);
		expect(weg.indexOf('blaetter_zu()')).toBeGreaterThan(-1);
		expect(weg.indexOf('blaetter_zu()')).toBeLessThan(weg.indexOf('goto('));
		expect(layout).toMatch(/nach_tipp_sehen\(hingehen\)/);
		expect(/art === 'oeffnen'[\s\S]{0,160}/.exec(layout)![0]).toContain('hingehen(');
	});
});

describe('Der Hinweis', () => {
	const hinweis = readFileSync('src/lib/components/Hinweis.svelte', 'utf8');
	it('zieht in das oberste offene Blatt um, bevor er erscheint, und danach wieder hinaus', () => {
		expect(hinweis).toMatch(/\$effect\.pre\(\(\) => \{\s*if \(!hinweis\.aktuell \|\| !platz\) return;\s*umziehen\(\);/);
		expect(hinweis).toMatch(/&& umziehen\(\)\) nach_vorn\(\);/);
	});
	it('kehrt an seinen Platz zurück, statt ans Ende der Seite: Dort fände Tab ihn erst nach der Leiste', () => {
		expect(hinweis).toContain('else heim.after(platz);');
	});
	it('wartet, solange die Maus auf seinem Knopf oder ein Blatt über ihm liegt', () => {
		expect(hinweis).toMatch(/hinweis_halten\(!!knopf(_hier)?\?\.matches\(':hover'\) \|\| oberstes\(\) !== hier\.closest\('dialog'\)\);/);
	});
});
