/** Was nur zu hören ist (lib/ansage.ts) und wie Zeilen in einem Zug gelesen werden (lib/vorlesen.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anhaengen, dokument, h, type Element } from './kleines_dokument';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Ansagen', () => {
	let ansagen: typeof import('#lib/ansage').ansagen;
	let d: ReturnType<typeof dokument>;
	const zeile = () => d.body.querySelector('li')!;
	const blatt = () => d.body.querySelector('dialog')!;
	beforeEach(async () => {
		d = dokument(h('main', h('ul', h('li', h('button', 'Überwiesen')))), h('dialog', h('div', h('button', 'Sichern'))));
		vi.useFakeTimers();
		vi.resetModules();
		({ ansagen } = await import('#lib/ansage'));
	});
	/** Was der Browser vorliest, und wer es sagt. „!“: Dafür schneidet er ab, was er gerade liest. */
	const mit_browser = () => {
		const gesagt: string[] = [];
		type Wie = { priority: string; interrupt: string };
		for (const e of [d.body, blatt()]) Object.assign(e, { ariaNotify: (t: string, wie?: Wie) => gesagt.push(`${wie?.priority === 'high' && wie.interrupt === 'all' ? '! ' : ''}${e === d.body ? '' : 'Blatt: '}${t}`) });
		return () => gesagt;
	};
	/** Ein Gerät ohne `ariaNotify`: Dort zählt, was im Statusbereich steht. Mehr als einen gibt es nie an einer Stelle. */
	const platz = (wo: Element) => {
		const l = wo.children.filter((k) => k.getAttribute('role') === 'status');
		expect(l.length).toBeLessThan(2);
		return l[0]?.textContent ?? null;
	};

	it('gibt sie dem Browser, auch zweimal dieselbe', () => {
		const gesagt = mit_browser();
		for (let i = 0; i < 2; i++) {
			ansagen('Keine Verbindung.');
			vi.advanceTimersByTime(200);
		}
		expect(gesagt()).toEqual(['Keine Verbindung.', 'Keine Verbindung.']);
	});

	it('kommt nach dem Fokus: Sonst schnitte VoiceOver sie mit der neuen Zeile ab', () => {
		const gesagt = mit_browser();
		ansagen('Erledigt.');
		vi.advanceTimersByTime(100);
		expect(gesagt()).toEqual([]);
		vi.advanceTimersByTime(30);
		expect(gesagt()).toEqual(['Erledigt.']);
	});

	it('wartet, bis ein Blatt zu ist, aber nicht ewig', () => {
		const gesagt = mit_browser();
		blatt().attr.open = blatt().children[0].attr.inert = '';
		ansagen('Erledigt.');
		vi.advanceTimersByTime(500);
		expect(gesagt()).toEqual([]);
		delete blatt().attr.open;
		vi.advanceTimersByTime(130);
		expect(gesagt()).toEqual(['Erledigt.']);
		blatt().attr.open = '';
		ansagen('Hängt.');
		vi.advanceTimersByTime(3000);
		expect(gesagt()).toEqual(['Erledigt.', 'Blatt: Hängt.']);
	});

	it('wartet auch auf die Zeile, auf der man steht: Geht sie gleich, rückt der Fokus weiter', () => {
		const gesagt = mit_browser();
		zeile().attr['aria-busy'] = 'true';
		zeile().querySelector('button')!.focus();
		ansagen('Überwiesen.');
		vi.advanceTimersByTime(500);
		expect(gesagt()).toEqual([]);
		delete zeile().attr['aria-busy'];
		vi.advanceTimersByTime(130);
		expect(gesagt()).toEqual(['Überwiesen.']);
	});

	it('zwei kurz nacheinander kommen beide an', () => {
		const gesagt = mit_browser();
		ansagen('Zu wenig da.');
		vi.advanceTimersByTime(50);
		ansagen('Rückgängig gemacht.');
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['Zu wenig da. Rückgängig gemacht.']);
	});

	it('ohne den Browser legt sie sich einen Platz an, erst leer, dann mit Text und am Ende wieder leer', () => {
		ansagen('Aktualisiert.');
		vi.advanceTimersByTime(100);
		expect(platz(d.body)).toBe('');
		vi.advanceTimersByTime(30);
		expect(platz(d.body)).toBe('Aktualisiert.');
		vi.advanceTimersByTime(6000);
		expect(platz(d.body)).toBe('');
	});

	it('kommt derselbe Text gleich noch einmal, steht der Platz dazwischen leer: Sonst bliebe WebKit stumm', () => {
		ansagen('Keine Verbindung.');
		vi.advanceTimersByTime(1000);
		expect(platz(d.body)).toBe('Keine Verbindung.');
		ansagen('Keine Verbindung.');
		expect(platz(d.body)).toBe('');
		vi.advanceTimersByTime(130);
		expect(platz(d.body)).toBe('Keine Verbindung.');
		// Und die Uhr der ersten räumt ihn der zweiten nicht weg.
		vi.advanceTimersByTime(4500);
		expect(platz(d.body)).toBe('Keine Verbindung.');
	});

	it('ist ein Blatt offen, spricht das Blatt: Alles dahinter gibt es für VoiceOver nicht', () => {
		const gesagt = mit_browser();
		blatt().attr.open = '';
		ansagen('Kopiert.');
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['Blatt: Kopiert.']);
	});

	it('liegen zwei übereinander, spricht das mit dem Fokus, sonst das obere', () => {
		const oben = h('dialog', h('button', 'Weiter'));
		anhaengen(d.body, oben);
		blatt().attr.open = oben.attr.open = '';
		ansagen('Das Passwort stimmt nicht.');
		vi.advanceTimersByTime(200);
		expect([platz(blatt()), platz(oben)]).toEqual([null, 'Das Passwort stimmt nicht.']);
		vi.advanceTimersByTime(6000);
		blatt().querySelector('button')!.focus();
		ansagen('Gesichert.');
		vi.advanceTimersByTime(200);
		expect([platz(blatt()), platz(oben)]).toEqual(['Gesichert.', '']);
	});

	it('geht ein Blatt erst nach der Ansage auf, zieht sie dorthin um, und der Platz steht auch dort einen Augenblick leer', () => {
		ansagen('Wieder am 1. Juni.');
		vi.advanceTimersByTime(60);
		blatt().attr.open = '';
		vi.advanceTimersByTime(70);
		expect([platz(d.body), platz(blatt())]).toEqual(['', '']);
		vi.advanceTimersByTime(130);
		expect([platz(d.body), platz(blatt())]).toEqual(['', 'Wieder am 1. Juni.']);
	});

	it('nur Dringendes unterbricht', () => {
		const gesagt = mit_browser();
		ansagen('Kritisch: Internet weg.', { dringend: true });
		vi.advanceTimersByTime(200);
		ansagen('Kopiert.');
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['! Kritisch: Internet weg.', 'Kopiert.']);
	});

	it('kommt es zugleich mit etwas anderem, steht es vorn', () => {
		const gesagt = mit_browser();
		ansagen('Kopiert.');
		ansagen('Kritisch: Internet weg.', { dringend: true });
		ansagen('Kritisch: Platte voll.', { dringend: true });
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['! Kritisch: Internet weg. Kritisch: Platte voll. Kopiert.']);
	});

	it('sagen zwei zugleich dasselbe, ist es einmal zu hören', () => {
		const gesagt = mit_browser();
		ansagen('Keine Verbindung.');
		ansagen(() => 'Keine Verbindung.');
		ansagen('Kopiert.');
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['Keine Verbindung. Kopiert.']);
	});

	it('ohne den Browser wird der Platz dafür dringend, und danach wieder höflich', () => {
		const live = () => d.body.querySelector('.ansage')!.getAttribute('aria-live');
		ansagen('Kritisch: Internet weg.', { dringend: true });
		vi.advanceTimersByTime(200);
		expect([platz(d.body), live()]).toEqual(['Kritisch: Internet weg.', 'assertive']);
		ansagen('Kopiert.');
		vi.advanceTimersByTime(200);
		expect([platz(d.body), live()]).toEqual(['Kopiert.', 'polite']);
	});

	it('was inzwischen nicht mehr stimmt, sagt sie nicht', () => {
		const gesagt = mit_browser();
		let ruhig = true;
		ansagen(() => ruhig && 'Alles ruhig.');
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['Alles ruhig.']);
		ansagen(() => ruhig && 'Alles ruhig.');
		vi.advanceTimersByTime(100);
		ruhig = false;
		vi.advanceTimersByTime(3000);
		expect(gesagt()).toHaveLength(1);
		ansagen(() => ruhig && 'Alles ruhig.');
		ansagen('Kopiert.');
		vi.advanceTimersByTime(200);
		expect(gesagt()).toEqual(['Alles ruhig.', 'Kopiert.']);
	});

	it('hört niemand zu, geschieht nichts', () => {
		vi.stubGlobal('document', undefined);
		expect(() => ansagen('Aktualisiert.')).not.toThrow();
	});
});

describe('Felder tragen ihren Namen selbst', () => {
	/** Der Bereich kommt mit seinen Zeilen, `ruhe` lässt ihn nachsehen. */
	async function bereich(...zeilen: Element[]) {
		const b = h('div', ...zeilen);
		const d = dokument(b);
		const { feldnamen } = await import('#lib/vorlesen');
		feldnamen(b as never, undefined as never);
		return { b, d };
	}
	const feld = (e: Element) => e.querySelector('input, select, textarea')!;

	it('der Text daneben ist nur noch fürs Auge', async () => {
		const { b } = await bereich(h('label', h('span', 'Name'), h('input[type=text]')));
		expect(feld(b).attr['aria-label']).toBe('Name');
		expect(b.querySelector('span')!.attr['aria-hidden']).toBe('true');
	});

	it('mehrere Texte werden einer', async () => {
		const { b } = await bereich(h('label', h('span', 'Foto wählen'), h('span', '1 von 5'), h('input[type=file]')));
		expect(feld(b).attr['aria-label']).toBe('Foto wählen, 1 von 5');
	});

	it('das Label für den spürbaren Tipp bleibt, wie es ist', async () => {
		const { b } = await bereich(h('button', 'Bestellt', h('label.spuerbar[aria-hidden=true]', h('input[type=checkbox]'))));
		expect(feld(b).attr['aria-label']).toBeUndefined();
	});

	it('ändert sich der Text, ändert sich der Name mit', async () => {
		const { b, d } = await bereich(h('label', h('span', 'Token'), h('input[type=password]')));
		b.querySelector('span')!.childNodes = ['Schlüssel'];
		d.setzen(b, 'geaendert', '');
		await d.ruhe();
		expect(feld(b).attr['aria-label']).toBe('Schlüssel');
	});

	it('wer seinen Namen selbst mitbringt, behält ihn', async () => {
		const { b, d } = await bereich(h('label', h('span', 'Mehl'), h('input[type=text][aria-label=Mehl in g]')));
		d.setzen(b, 'geaendert', '');
		await d.ruhe();
		expect(feld(b).attr['aria-label']).toBe('Mehl in g');
	});
});
