/** Wohin der Fokus geht, wenn verschwindet, worauf er liegt (lib/fokus.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anhaengen, dokument, h, melden, type Element } from './kleines_dokument';

let m: typeof import('#lib/fokus');
let weg: () => void;
let d: ReturnType<typeof dokument>;

/** Eine Zeile wie in der App: der Verweis, dahinter die verdeckten Wischknöpfe. */
const zeile = (name: string) => h('li', h(`a[href=/${name}]`, name), h('div.flaeche', h(`button[aria-label=Erledigt: ${name}]`, 'Erledigt')));
const gruppe = (titel: string, ...namen: string[]) => h('section', h('h2', titel), h('ul', ...namen.map(zeile)));
const finde = (auswahl: string) => d.body.querySelector(auswahl)!;
const li = (name: string) => finde(`a[href="/${name}"]`).parentElement!;
const wischknopf = (name: string) => li(name).querySelector('button')!;
/** Worauf er liegt. */
const auf = () => (d.fokus() === d.body ? 'nichts' : (d.fokus().attr['aria-label'] ?? d.fokus().textContent));

async function seite(...inhalt: Element[]) {
	d = dokument(h('main', h('div.leiste', h('a[href=/zurueck]', 'Zurück')), h('h1', 'Fällig'), ...inhalt), h('nav', h('a[href=/faellig]', 'Leiste')));
	vi.resetModules();
	m = await import('#lib/fokus');
	weg = m.fokus_bewahren();
}
/** Eine App, in der ein Knopf etwas stummschaltet: Von selbst landet der Fokus dort auf keinem. */
async function strenge_seite(...inhalt: Element[]) {
	await seite(...inhalt);
	weg();
	weg = m.fokus_bewahren(m.NIE_AUF_KNOEPFE);
}
/** Svelte setzt hinausgleitende Zeilen auf `inert` und nimmt sie später heraus. */
async function hinausgleiten(e: Element) {
	d.setzen(e, 'inert', '');
	await d.ruhe();
}
async function verschwinden(e: Element) {
	d.gehen(e);
	await d.ruhe();
}

beforeEach(async () => {
	vi.stubGlobal('location', { pathname: '/faellig' });
	await seite(gruppe('Überfällig', 'a', 'b', 'c'), gruppe('Demnächst', 'd'));
});
afterEach(() => {
	weg();
	vi.unstubAllGlobals();
});

describe('Geht eine Zeile', () => {
	it('rückt die nächste nach, und zwar ihr Verweis, nicht ihr Wischknopf', async () => {
		wischknopf('a').focus();
		await hinausgleiten(li('a'));
		expect(auf()).toBe('b');
	});

	it('nach der letzten kommt die davor', async () => {
		finde('a[href="/c"]').focus();
		await hinausgleiten(li('c'));
		expect(auf()).toBe('b');
	});

	it('ohne Bewegung ist sie sofort weg, es bleibt dabei', async () => {
		finde('a[href="/a"]').focus();
		await verschwinden(li('a'));
		expect(auf()).toBe('b');
	});

	it('gehen mehrere zugleich, zählt, was stehen bleibt', async () => {
		finde('a[href="/a"]').focus();
		const b = li('b');
		d.gehen(li('a'));
		d.gehen(b);
		await d.ruhe();
		expect(auf()).toBe('c');
	});

	it('geht die ganze Gruppe, geht es in der nächsten weiter', async () => {
		finde('a[href="/a"]').focus();
		const alle = li('a').closest('section')!;
		d.setzen(li('a'), 'inert', '');
		await hinausgleiten(alle);
		expect(auf()).toBe('d');
	});

	it('auch, wenn sie als Ganzes hinausgleitet: Sie ist kein Blatt, das den Fokus selbst zurückgibt', async () => {
		finde('a[href="/a"]').focus();
		await hinausgleiten(li('a').closest('section')!);
		expect(auf()).toBe('d');
	});

	it('gibt es keine nächste, dann bei der letzten Zeile davor', async () => {
		finde('a[href="/d"]').focus();
		await verschwinden(li('d').closest('section')!);
		expect(auf()).toBe('c');
	});

	it('bleibt nichts übrig, liegt er auf der Überschrift, nicht auf „Zurück“ oder der Leiste', async () => {
		await seite(gruppe('Überfällig', 'a'));
		finde('a[href="/a"]').focus();
		await verschwinden(finde('section'));
		expect(auf()).toBe('Fällig');
	});

	it('eine Zeile mit nichts als Wischknöpfen überspringt er, sie klappte sonst auf', async () => {
		await seite(h('ul', zeile('a'), h('li', h('div', 'Küche'), h('div.flaeche', h('button', 'Gewechselt'))), h('li', h('div[tabindex=-1]', 'Keller'))));
		finde('a[href="/a"]').focus();
		await hinausgleiten(li('a'));
		expect(auf()).toBe('Keller');
	});

	it('steht an derselben Stelle etwas Neues, bekommt es ihn', async () => {
		await seite(h('ul', h('li', h('button', 'Filterset'), h('button.kapsel', 'Bestellt'))));
		const alt = finde('.kapsel');
		alt.focus();
		anhaengen(alt.parentElement!, h('button', 'Angekommen'));
		await verschwinden(alt);
		expect(auf()).toBe('Angekommen');
	});
});

describe('Er bleibt, wo er ist', () => {
	it('wenn die Liste nur neu sortiert wird', async () => {
		const a = finde('a[href="/a"]');
		a.focus();
		const [ul, eine] = [li('a').parentElement!, li('a')];
		d.gehen(eine);
		Object.assign(document, { activeElement: d.body });
		anhaengen(ul, eine);
		await d.ruhe();
		expect(auf()).toBe('a');
	});

	it('wenn der Knopf nur gesperrt war, solange es lief', async () => {
		const k = wischknopf('a');
		k.focus();
		d.setzen(k, 'disabled', '');
		await d.ruhe();
		expect(auf()).toBe('nichts');
		d.setzen(k, 'disabled', null);
		await d.ruhe();
		expect(auf()).toBe('Erledigt: a');
	});

	it('Textfelder rührt er nicht an, sonst ginge die Tastatur auf', async () => {
		await seite(h('ul', h('li', h('input[type=text]')), h('li', h('button', 'Ändern'))));
		finde('input').focus();
		await verschwinden(finde('input'));
		expect(auf()).toBe('nichts');
	});

	it('wer woandershin tippt, dem holt ihn niemand zurück', async () => {
		finde('a[href="/a"]').focus();
		Object.assign(document, { activeElement: d.body });
		melden('focusout', finde('a[href="/a"]'));
		await d.ruhe();
		await hinausgleiten(li('a'));
		expect(auf()).toBe('nichts');
	});

	it('wer neben ein Textfeld tippt, will die Tastatur los sein', async () => {
		await seite(h('ul', h('li', h('input[type=text]'))));
		finde('input').focus();
		Object.assign(document, { activeElement: d.body });
		melden('focusout', finde('input'));
		await d.ruhe();
		d.setzen(finde('ul'), 'class', 'liste');
		await d.ruhe();
		expect(auf()).toBe('nichts');
	});

	it('auf einer neuen Seite beginnt VoiceOver oben', async () => {
		finde('a[href="/a"]').focus();
		vi.stubGlobal('location', { pathname: '/geraete' });
		await verschwinden(li('a'));
		expect(auf()).toBe('nichts');
	});
});

describe('Blätter und Hinweis', () => {
	it('das Blatt gibt ihn beim Schließen selbst zurück. Ging der Knopf inzwischen, bekommt ihn die nächste Zeile', async () => {
		finde('a[href="/a"]').focus();
		const blatt = h('dialog', h('div.blatt', h('header', h('button', 'Abbrechen')), h('button', 'In einer Woche')));
		anhaengen(d.body, blatt);
		blatt.querySelector('button')!.focus();
		// Die Zeile geht, während das Blatt noch hinausfährt.
		d.setzen(blatt.children[0], 'inert', '');
		await hinausgleiten(li('a'));
		expect(auf()).toBe('nichts');
		melden('close', blatt);
		await d.ruhe();
		expect(auf()).toBe('b');
	});

	it('auch, wenn er im Blatt mit Tab einmal herumlief und dabei kurz auf nichts lag', async () => {
		finde('a[href="/a"]').focus();
		const blatt = h('dialog', h('div.blatt', h('button', 'In einer Woche'), h('button', 'Abbrechen')));
		anhaengen(d.body, blatt);
		const [woche, abbrechen] = blatt.querySelectorAll('button');
		abbrechen.focus();
		Object.assign(document, { activeElement: d.body });
		melden('focusout', abbrechen);
		await d.ruhe();
		expect(auf()).toBe('nichts');
		woche.focus();
		d.setzen(blatt.children[0], 'inert', '');
		await hinausgleiten(li('a'));
		melden('close', blatt);
		await d.ruhe();
		expect(auf()).toBe('b');
	});

	it('auch, wenn er im Blatt zuletzt auf nichts mehr lag', async () => {
		finde('a[href="/a"]').focus();
		const blatt = h('dialog[open]', h('div.blatt', h('button', 'In einer Woche')));
		anhaengen(d.body, blatt);
		blatt.querySelector('button')!.focus();
		Object.assign(document, { activeElement: d.body });
		melden('focusout', blatt.querySelector('button'));
		await d.ruhe();
		await verschwinden(li('a'));
		expect(auf()).toBe('nichts');
		d.setzen(blatt, 'open', null);
		melden('close', blatt);
		await d.ruhe();
		expect(auf()).toBe('b');
	});

	it('geht im Blatt etwas, bleibt er im Blatt, zuletzt auf dessen Titel', async () => {
		const blatt = h('dialog', h('div.blatt', h('header', h('h2', 'Personen'), h('button', 'Fertig')), h('div.inhalt', h('button', 'Entfernen'))));
		anhaengen(d.body, blatt);
		finde('.inhalt button').focus();
		await verschwinden(finde('.inhalt button'));
		expect(auf()).toBe('Personen');
	});

	it('nach „Rückgängig“ liegt er wieder auf der Zeile, die zurückkommt', async () => {
		const alt = li('b');
		wischknopf('b').focus();
		await verschwinden(alt);
		const hinweis = h('div[popover]', h('div', h('button', 'Rückgängig')));
		anhaengen(d.body, hinweis);
		hinweis.querySelector('button')!.focus();
		await hinausgleiten(hinweis.children[0]);
		expect(auf()).toBe('c');
		anhaengen(li('a').parentElement!, zeile('b'));
		m.fokus_zurueck();
		expect(auf()).toBe('b');
	});

	it('auch, wenn der Knopf unterwegs anders hieß', async () => {
		const [alt, k] = [li('b'), wischknopf('b')];
		k.focus();
		d.setzen(k, 'aria-label', 'Abgehakt: b');
		await verschwinden(alt);
		anhaengen(li('a').parentElement!, zeile('b'));
		m.fokus_zurueck();
		expect(auf()).toBe('b');
	});

	it('verschwindet ein offenes Blatt samt seinem Anlass, geht es auf der Seite weiter', async () => {
		finde('a[href="/a"]').focus();
		const blatt = h('dialog', h('button', 'Fertig'));
		anhaengen(d.body, blatt);
		blatt.querySelector('button')!.focus();
		d.gehen(li('a'));
		await verschwinden(blatt);
		expect(auf()).toBe('b');
	});

	it('verschwindet der Hinweis unter ihm und war vorher nichts gemerkt, beginnt es bei der Überschrift', async () => {
		const hinweis = h('div[popover]', h('div', h('button', 'Ansehen')));
		anhaengen(d.body, hinweis);
		hinweis.querySelector('button')!.focus();
		await hinausgleiten(hinweis.children[0]);
		expect(auf()).toBe('Fällig');
	});

	it('liest man inzwischen woanders, bleibt er dort', async () => {
		finde('a[href="/b"]').focus();
		await verschwinden(li('b'));
		finde('a[href="/d"]').focus();
		anhaengen(li('a').parentElement!, zeile('b'));
		m.fokus_zurueck();
		expect(auf()).toBe('d');
	});
});

describe('Löschen Knöpfe etwas oder schalten sie etwas um, landet er von selbst nie auf einem', () => {
	/** Links der Name, als Verweis oder als ein Satz, rechts der Knopf dazu. */
	const sache = (name: string, knopf: string | null, wie = 'div[role=text]') => h('li', h('div.zeile', h(wie, name), ...(knopf ? [h('button', knopf)] : [])));
	const knopf = (text: string) => d.body.querySelectorAll('button').find((k) => k.textContent === text)!;

	it('sondern auf der nächsten Zeile, auch wenn die nirgendwohin führt', async () => {
		await strenge_seite(h('ul', sache('Flur', 'Löschen'), sache('Küche', 'Aufheben')));
		knopf('Löschen').focus();
		await hinausgleiten(finde('li'));
		expect(auf()).toBe('Küche');
	});

	it('gibt es nur Knöpfe, auf der Überschrift', async () => {
		await strenge_seite(h('ul', h('li', h('button', 'Löschen')), h('li', h('button', 'Aufheben'))));
		knopf('Löschen').focus();
		await verschwinden(finde('li'));
		expect(auf()).toBe('Fällig');
	});

	it('geht nur der Knopf, bleibt er in der Zeile', async () => {
		await strenge_seite(h('ul', sache('Bad', 'Aufheben', 'a[href=/bad]'), sache('Küche', 'Aufheben')));
		knopf('Aufheben').focus();
		await verschwinden(knopf('Aufheben'));
		expect(auf()).toBe('Bad');
	});

	it('war der Knopf nur gesperrt, liegt er danach auf der Zeile', async () => {
		await strenge_seite(h('ul', sache('Küche', 'Aufheben')));
		const k = knopf('Aufheben');
		k.focus();
		d.setzen(k, 'disabled', '');
		await d.ruhe();
		d.setzen(k, 'disabled', null);
		await d.ruhe();
		expect(auf()).toBe('Küche');
	});

	it('nach dem Hinweis geht es zur Zeile, nicht zum Knopf, auf dem er davor lag', async () => {
		await strenge_seite(h('ul', sache('Küche', 'Aufheben')));
		knopf('Aufheben').focus();
		const hinweis = h('div[popover]', h('div', h('button', 'Rückgängig')));
		anhaengen(d.body, hinweis);
		knopf('Rückgängig').focus();
		await hinausgleiten(hinweis.children[0]);
		expect(auf()).toBe('Küche');
	});

	it('ohne Zeile zählt die Überschrift des Abschnitts', async () => {
		await strenge_seite(h('section', h('div.kopf', h('h2', 'Keller'), h('button', 'Löschen')), h('div', h('div[role=slider][tabindex=0]', 'Lautstärke'))));
		knopf('Löschen').focus();
		const hinweis = h('div[popover]', h('div', h('button', 'Rückgängig')));
		anhaengen(d.body, hinweis);
		knopf('Rückgängig').focus();
		await hinausgleiten(hinweis.children[0]);
		expect(auf()).toBe('Keller');
	});

	it('nach „Rückgängig“ findet er die Zeile über ihren Knopf, liegt aber auf ihrem Text', async () => {
		await strenge_seite(h('ul', sache('Flur', 'Löschen'), sache('Küche', 'Aufheben')));
		knopf('Löschen').focus();
		const ul = finde('ul');
		await verschwinden(finde('li'));
		anhaengen(ul, sache('Flur', 'Löschen'));
		m.fokus_zurueck();
		expect(auf()).toBe('Flur');
	});

	it('gewürfelt: egal, was wann verschwindet, sich sperrt, auf- oder zugeht', async () => {
		let a = 7;
		const zahl = () => ((a = (a * 48271) % 2147483647), a / 2147483647);
		const eins = <T>(l: T[]): T => l[Math.floor(zahl() * l.length)];
		const alle = (was: string) => d.body.querySelectorAll(was);
		let gelandet = 0;
		for (let runde = 0; runde < 60; runde++) {
			const zeilen = () => Array.from({ length: 1 + Math.floor(zahl() * 4) }, (_, i) => eins([sache(`Raum ${i}`, 'Aufheben'), sache(`Tür ${i}`, 'Löschen', 'a[href=/tuer]'), sache(`Fenster ${i}`, null), h('li', h('button', 'Löschen'))]));
			await strenge_seite(h('section', h('h2', 'Draußen'), h('ul', ...zeilen())), h('section', h('h2', 'Drinnen'), h('ul', ...zeilen())));
			for (let schritt = 0; schritt < 12; schritt++) {
				// Jemand geht selbst auf einen Knopf.
				const k = eins(alle('button').filter((x) => !x.matches(':disabled') && !x.closest('[inert]')));
				k?.focus();
				const selbst = d.fokus();
				const was = zahl();
				const eines = eins([k, k?.closest('li') ?? k, eins(alle('li'))].filter((x) => x?.isConnected));
				if (was < 0.35) await (eines && verschwinden(eines));
				else if (was < 0.5 && k) await hinausgleiten(k.closest('li') ?? k);
				else if (was < 0.65 && k) {
					d.setzen(k, 'disabled', '');
					await d.ruhe();
					d.setzen(k, 'disabled', null);
					await d.ruhe();
				} else if (was < 0.8) {
					const blatt = h(eins(['dialog', 'div[popover]']), h('div', h('button', 'Entfernen'), h('p[role=text]', 'Text')));
					anhaengen(d.body, blatt);
					blatt.querySelector('button')!.focus();
					await (zahl() < 0.5 ? hinausgleiten(blatt.children[0]) : verschwinden(blatt));
					if (blatt.isConnected) (await verschwinden(blatt), melden('close', blatt), await d.ruhe());
				} else m.fokus_zurueck();
				if (d.fokus() === selbst) continue;
				expect(d.fokus().tagName, `Runde ${runde}, Schritt ${schritt}`).not.toBe('button');
				gelandet += Number(d.fokus() !== d.body);
			}
		}
		expect(gelandet).toBeGreaterThan(120);
	});
});
