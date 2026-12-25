/**
 * Was Vink von selbst ansagt (lib/lage_ansage.svelte.ts). Das Schlimmste wäre, jemandem zu sagen, es sei
 * ruhig, der nicht nachsehen kann. Deshalb fliegt hier schon auf, wer etwas Entwarnendes auch nur liest,
 * solange es nicht belegt ist.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { belegt as belegt_von, gewissheit as gewissheit_von, type Frische, type Gewissheit, type Lage, type Stand } from '#lib/frische';
import { getan, nachlader, weiterzaehlen, type Nachlader } from '#lib/nachladen';
import { zeile_aktiv } from '#lib/aktiv';
import { schlicht } from '#lib/umbruch';
import type { Kritischer } from '#lib/lage_ansage.svelte';

type Text = string | (() => string | null | undefined | false);
/** Was gleich gesagt wird, und was gesagt ist. „! “: Dafür unterbricht die Stimme. */
const { reihe, live } = vi.hoisted(() => ({ reihe: [] as { text: Text; dringend: boolean }[], live: { wach: true, belegt: (_: unknown) => true as boolean } }));
vi.mock('#lib/ansage', () => ({ ansagen: (text: Text, { dringend = false } = {}) => reihe.push({ text, dringend }) }));
vi.mock('#lib/live.svelte', () => ({ live, belegt: (f: unknown) => live.belegt(f) }));
vi.mock('$app/navigation', () => ({ goto: async () => undefined }));
vi.mock('$app/state', () => ({ navigating: { to: null }, page: { state: {}, url: new URL('https://vink.example.org/aktiv') } }));
const { alarm_ansagen, kritisch_satz, kritisches_ansagen, ruhe_ansagen, zweifel_ansagen } = await import('#lib/lage_ansage.svelte');

const gesagt: string[] = [];
/** Wie in lib/ansage.ts: Erst wenn die Stimme dran ist, wird gefragt, was sie sagen soll. */
function sprechen(): string[] {
	const jetzt = reihe.splice(0).map(({ text, dringend }) => ({ dringend, text: typeof text === 'function' ? text() : text }));
	const neu = [...new Set(jetzt.filter((w) => w.text).map((w) => (w.dringend ? '! ' : '') + w.text))];
	gesagt.push(...neu);
	return neu;
}

/** Svelte ruft einen Effekt nach jeder Änderung wieder auf und räumt davor auf. Hier geschieht beides von Hand. */
let effekte: { f: () => void | (() => void); weg: void | (() => void) }[];
const dann = () => effekte.forEach((e) => (e.weg?.(), (e.weg = e.f())));
const seite_weg = () => effekte.splice(0).forEach((e) => e.weg?.());

beforeEach(() => {
	vi.useFakeTimers();
	reihe.length = gesagt.length = 0;
	Object.assign(live, { wach: true, belegt: () => true });
	effekte = [];
	vi.stubGlobal('$effect', (f: () => void | (() => void)) => void effekte.push({ f, weg: f() }));
});
afterEach(() => {
	seite_weg();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
const frische = (gefragt: number): Frische => ({ lauf: 'a', nummer: 40, gefragt });

describe('Kritisches', () => {
	const a = (id: number, titel: string, text = '', mal = 1, stumm = false): Kritischer => ({ id, mal, stumm, titel, text });
	const internet = a(1, 'Internet weg');
	let stand: { wer: unknown; frische: Frische | undefined; kritische: Kritischer[] };
	const zeigt = (kritische: Kritischer[], gefragt = stand.frische!.gefragt + 1) => ((stand = { ...stand, kritische, frische: frische(gefragt) }), dann(), sprechen());
	beforeEach(() => {
		stand = { wer: 'anna', frische: frische(0), kritische: [] };
		kritisches_ansagen(() => stand);
	});

	it('ist einmal zu hören, sofort, auch wenn die Seite danach neu lädt oder wechselt', () => {
		expect(zeigt([internet])).toEqual(['! Kritisch: Internet weg.']);
		expect(zeigt([internet])).toEqual([]);
		expect(zeigt([a(2, 'Platte voll'), internet])).toEqual(['! Kritisch: Platte voll.']);
	});

	it('beginnt es von vorn, noch einmal', () => {
		zeigt([internet]);
		expect(zeigt([a(1, 'Internet weg', '', 2)])).toEqual(['! Kritisch: Internet weg.']);
		zeigt([]);
		expect(zeigt([a(1, 'Internet weg', '', 2)])).toEqual(['! Kritisch: Internet weg.']);
	});

	it('stumm nicht. Ist die Zeit um, doch', () => {
		const stumm = { ...internet, stumm: true };
		expect([zeigt([stumm]), zeigt([internet]), zeigt([stumm]), zeigt([internet])]).toEqual([[], ['! Kritisch: Internet weg.'], [], ['! Kritisch: Internet weg.']]);
	});

	it('hat man es eben selbst wieder laut gemacht, steht das schon im Hinweis. Was dabei neu ist, hört man trotzdem', () => {
		zeigt([{ ...internet, stumm: true }]);
		getan(null);
		vi.advanceTimersByTime(800);
		expect(zeigt([internet, a(2, 'Platte voll')])).toEqual(['! Kritisch: Platte voll.']);
		zeigt([{ ...internet, stumm: true }, a(2, 'Platte voll')]);
		vi.advanceTimersByTime(3600_000);
		expect(zeigt([internet, a(2, 'Platte voll')])).toEqual(['! Kritisch: Internet weg.']);
	});

	it('was beim Öffnen schon brennt, liest VoiceOver von selbst, nach dem Anmelden auch', () => {
		stand = { ...stand, kritische: [internet] };
		kritisches_ansagen(() => stand);
		expect(sprechen()).toEqual([]);
		stand = { wer: null, frische: frische(1), kritische: [] };
		dann();
		stand = { wer: 'ben', frische: frische(2), kritische: [internet] };
		dann();
		expect(sprechen()).toEqual([]);
	});

	it('zeigt eine Seite ohne Netz, was dort zuletzt stand, ist nichts davon neu', () => {
		zeigt([internet], 5);
		zeigt([], 6);
		expect(zeigt([internet], 5)).toEqual([]);
		expect(zeigt([], 7)).toEqual([]);
		expect(zeigt([internet], 8)).toEqual(['! Kritisch: Internet weg.']);
		// Auch die Stimme, die gerade erst ansetzt, fällt nicht darauf herein.
		stand = { ...stand, kritische: [internet, a(2, 'Platte voll')], frische: frische(9) };
		dann();
		stand = { ...stand, kritische: [a(3, 'Uralt')], frische: frische(2) };
		dann();
		expect(sprechen()).toEqual([]);
	});

	it('im Hintergrund schweigt es, beim Aufwachen holt es das nach', () => {
		live.wach = false;
		expect(zeigt([internet])).toEqual([]);
		live.wach = true;
		dann();
		expect(sprechen()).toEqual(['! Kritisch: Internet weg.']);
	});

	it('nennt eine Fassung des Servers keine Zahlen, geht es trotzdem', () => {
		stand = { ...stand, frische: undefined, kritische: [internet] };
		dann();
		expect(sprechen()).toEqual(['! Kritisch: Internet weg.']);
	});

	it('beginnt mit dem Wichtigsten', () => {
		const satz = (...l: Kritischer[]) => kritisch_satz(l);
		expect(satz(a(1, 'Anwendung nicht erreichbar', 'nextcloud antwortet seit 3 Min. nicht'))).toBe('Kritisch: Anwendung nicht erreichbar. nextcloud antwortet seit 3 Minuten nicht.');
		expect(satz(a(1, 'Internet weg', 'Internet weg'))).toBe('Kritisch: Internet weg.');
		expect(satz(a(1, 'Rauch im Keller!', ' '))).toBe('Kritisch: Rauch im Keller!');
		expect(satz(a(1, 'Internet weg', 'x'), a(2, 'Platte voll', 'y'))).toBe('Kritisch: Internet weg und Platte voll.');
		expect(satz(...['A', 'B', 'C', 'D'].map((t, i) => a(i, t)))).toBe('Kritisch: A, B und 2 weitere.');
		expect(satz(...[1, 2, 3].map((i) => a(i, 'Anwendung nicht erreichbar', `Nummer ${i}`)))).toBe('Kritisch: Anwendung nicht erreichbar, 3 Alarme.');
	});
});

describe('Zweifel', () => {
	let gewiss: Gewissheit;
	const steht = (g: Gewissheit) => ((gewiss = g), dann());
	const beginnen = (g: Gewissheit) => {
		gewiss = g;
		live.belegt = () => gewiss === 'sicher';
		zweifel_ansagen({
			gewiss: () => gewiss,
			frische: () => frische(1),
			was: 'Alarme',
			satz: () => {
				if (!live.belegt(null)) throw new Error('Hier läse jemand eine Entwarnung, die gerade niemand belegt.');
				return 'Alles ruhig.';
			}
		});
	};

	it('dauert es nur einen Augenblick, ist nichts zu hören', () => {
		beginnen('sicher');
		steht('prueft');
		vi.advanceTimersByTime(900);
		steht('sicher');
		vi.advanceTimersByTime(5000);
		expect([sprechen(), gesagt]).toEqual([[], []]);
	});

	it('beginnt er von vorn, zählt auch die Zeit von vorn', () => {
		beginnen('sicher');
		steht('prueft');
		vi.advanceTimersByTime(900);
		steht('sicher');
		steht('prueft');
		vi.advanceTimersByTime(900);
		expect(sprechen()).toEqual([]);
		vi.advanceTimersByTime(200);
		expect(sprechen()).toEqual(['Prüfe Alarme …']);
	});

	it('sonst einmal, dann, dass Vink es nicht weiß, und am Ende, was herauskam', () => {
		beginnen('sicher');
		steht('prueft');
		vi.advanceTimersByTime(1100);
		expect(sprechen()).toEqual(['Prüfe Alarme …']);
		vi.advanceTimersByTime(10_000);
		expect(sprechen()).toEqual([]);
		steht('unbekannt');
		expect(sprechen()).toEqual(['Stand unbekannt.']);
		steht('sicher');
		expect(sprechen()).toEqual(['Alles ruhig.']);
		steht('prueft');
		steht('sicher');
		expect(sprechen()).toEqual([]);
	});

	it('weiß Vink es schon wieder nicht, bis die Stimme dran ist, schweigt sie, und holt es nach', () => {
		beginnen('sicher');
		steht('unbekannt');
		sprechen();
		steht('sicher');
		steht('prueft');
		expect(sprechen()).toEqual([]);
		steht('sicher');
		expect(sprechen()).toEqual(['Alles ruhig.']);
		steht('unbekannt');
		steht('sicher');
		expect(sprechen()).toEqual([]);
	});

	it('steht „Alles ruhig“ nur noch da, bis die Antwort kommt, ist es nicht mehr zu hören', () => {
		beginnen('sicher');
		steht('unbekannt');
		sprechen();
		gewiss = 'sicher';
		live.belegt = () => false; // Eben hat sich etwas gemeldet.
		dann();
		expect(sprechen()).toEqual([]);
		live.belegt = () => true;
		dann();
		expect(sprechen()).toEqual(['Alles ruhig.']);
	});

	it('steht beim Öffnen schon „Stand unbekannt“ da, liest VoiceOver es von selbst. Was herauskommt, ist zu hören', () => {
		beginnen('unbekannt');
		expect(sprechen()).toEqual([]);
		steht('sicher');
		expect(sprechen()).toEqual(['Alles ruhig.']);
	});

	it('im Hintergrund schweigt es, auch wenn die Uhr schon lief. Beim Aufwachen beginnt sie neu', () => {
		beginnen('sicher');
		steht('prueft');
		vi.advanceTimersByTime(800);
		live.wach = false;
		dann();
		vi.advanceTimersByTime(3600_000);
		expect(sprechen()).toEqual([]);
		live.wach = true;
		dann();
		vi.advanceTimersByTime(900);
		expect(sprechen()).toEqual([]);
		vi.advanceTimersByTime(200);
		expect(sprechen()).toEqual(['Prüfe Alarme …']);
	});

	it('auf der nächsten Seite gilt nichts mehr davon', () => {
		beginnen('sicher');
		steht('unbekannt');
		seite_weg();
		expect(sprechen()).toEqual([]);
	});
});

describe('„Alles ruhig“, während man liest', () => {
	let alarme: { id: number; unterdrueckt: boolean }[];
	let kritisch_stumm: boolean;
	const zeigt = (...l: [id: number, stumm?: boolean][]) => ((alarme = l.map(([id, unterdrueckt = false]) => ({ id, unterdrueckt }))), dann(), sprechen());
	const ruhig = () => !kritisch_stumm && alarme.every((a) => a.unterdrueckt);
	beforeEach(() => {
		alarme = [{ id: 1, unterdrueckt: false }, { id: 2, unterdrueckt: false }];
		kritisch_stumm = false;
		ruhe_ansagen({
			frische: () => frische(1),
			ruhig,
			alarme: () => {
				if (!live.belegt(null)) throw new Error('Ob das noch alles ist, weiß gerade niemand.');
				return alarme;
			}
		});
	});

	it('ist zu hören, wenn das Letzte vorbei ist, nicht vorher und nicht noch einmal', () => {
		expect([zeigt([1]), zeigt(), zeigt()]).toEqual([[], ['Alles ruhig.'], []]);
	});

	it('daneben darf Stummes weiterlaufen', () => {
		expect(zeigt([1], [7, true])).toEqual([]);
		expect(zeigt([7, true])).toEqual(['Alles ruhig.']);
	});

	it('schaltet jemand das Letzte stumm, ist das keine Entwarnung, auch nicht, wenn zugleich etwas endet', () => {
		zeigt([1]);
		expect(zeigt([1, true])).toEqual([]);
		expect(zeigt()).toEqual([]);
		zeigt([3], [4]);
		expect(zeigt([3, true])).toEqual([]);
	});

	it('bleibt ein stummer kritischer übrig, erst nach ihm', () => {
		kritisch_stumm = true;
		expect(zeigt([9, true])).toEqual([]);
		kritisch_stumm = false;
		expect(zeigt()).toEqual(['Alles ruhig.']);
	});

	it('ist es nicht belegt, liest hier niemand auch nur die Liste, und es kommt nach', () => {
		alarme = [];
		live.belegt = () => false;
		dann();
		expect(sprechen()).toEqual([]);
		live.belegt = () => true;
		dann();
		live.belegt = () => false; // Ehe die Stimme dran ist, meldet sich etwas.
		expect(sprechen()).toEqual([]);
		live.belegt = () => true;
		dann();
		expect(sprechen()).toEqual(['Alles ruhig.']);
	});
});

describe('Auf der Seite eines Alarms', () => {
	let l: { id: number; titel: string; feuert: boolean; gewiss: Gewissheit; kritisch: boolean };
	const jetzt = (neu: Partial<typeof l>) => ((l = { ...l, ...neu }), dann(), sprechen());
	beforeEach(() => {
		l = { id: 5, titel: 'Platte fast voll', feuert: true, gewiss: 'sicher', kritisch: false };
		live.belegt = () => l.gewiss === 'sicher';
		alarm_ansagen(() => ({ ...l, frische: frische(1) }));
	});

	it('hört man, dass er endet und dass es wieder losgeht', () => {
		expect(jetzt({ feuert: false })).toEqual(['Behoben: Platte fast voll.']);
		expect(jetzt({ gewiss: 'prueft' })).toEqual([]);
		expect(jetzt({ gewiss: 'sicher' })).toEqual([]);
		expect(jetzt({ feuert: true })).toEqual(['Wieder aktiv: Platte fast voll.']);
	});

	it('„Behoben“ erst, wenn es belegt ist', () => {
		expect(jetzt({ feuert: false, gewiss: 'prueft' })).toEqual([]);
		expect(jetzt({ gewiss: 'sicher' })).toEqual(['Behoben: Platte fast voll.']);
		expect(jetzt({ gewiss: 'unbekannt' })).toEqual(['Stand unbekannt. Zuletzt war er behoben.']);
		expect(jetzt({ gewiss: 'sicher' })).toEqual(['Behoben: Platte fast voll.']);
	});

	it('ist er kritisch, sagt es schon der Rahmen, und danach geht es normal weiter', () => {
		jetzt({ feuert: false });
		expect(jetzt({ feuert: true, kritisch: true })).toEqual([]);
		expect(jetzt({ feuert: false, kritisch: false })).toEqual(['Behoben: Platte fast voll.']);
	});

	it('führt eine Mitteilung zu einem anderen, ist dessen Stand nicht neu', () => {
		expect(jetzt({ id: 6, titel: 'Internet weg', feuert: false })).toEqual([]);
		expect(jetzt({ feuert: true })).toEqual(['Wieder aktiv: Internet weg.']);
	});

	it('ändert es sich noch einmal, bevor die Stimme dran ist, gilt das Letzte', () => {
		l = { ...l, feuert: false };
		dann();
		l = { ...l, feuert: true };
		dann();
		expect(sprechen()).toEqual([]);
	});
});

/**
 * Alles zusammen, mit dem echten Nachladen (lib/nachladen.ts) und einem gespielten Server. Gewürfelt wird, was
 * geschieht, und die Stimme ist mal schneller, mal langsamer dran.
 */
describe('Gewürfelt', () => {
	type Alarm = { id: number; mal: number; schwere: 'critical' | 'warning'; unterdrueckt: boolean };
	type Antwort = { frische: Frische; alarme: Alarm[] };
	const oben = (alarme: Alarm[]) => {
		const satz = zeile_aktiv(alarme);
		return satz ? schlicht(satz.map((t) => t.text).join('')) : 'Alles ruhig.';
	};

	async function lauf(saat: number, schritte: number) {
		let w = saat;
		const zahl = () => ((w = (w * 48271) % 2147483647), w / 2147483647);
		const server = { nummer: 0, ms: 100, weg: false, alarme: [] as Alarm[] };
		let leitung = true;
		let gezeigt: Antwort = { frische: { lauf: 'a', nummer: 0, gefragt: weiterzaehlen() }, alarme: [] };
		let lage!: Lage;
		let nr = 0;
		const gewiss = () => gewissheit_von(gezeigt.frische, lage);
		live.belegt = (f) => belegt_von(f as Frische, lage.latte);
		const l: Nachlader = nachlader({
			gezeigt: () => [gezeigt.frische],
			sagen: (x) => ((lage = x), dann()),
			async laden(signal) {
				const ich = ++nr;
				const gefragt = weiterzaehlen() - 1;
				const { weg, ms } = server;
				const antwort: Antwort = { frische: { lauf: 'a', nummer: server.nummer, gefragt }, alarme: server.alarme.map((a) => ({ ...a })) };
				await new Promise<void>((ja, nein) => {
					const uhr = setTimeout(() => (weg ? nein(new Error('weg')) : ja()), ms);
					signal.addEventListener('abort', () => (clearTimeout(uhr), nein(new Error('abgebrochen'))));
				});
				if (ich !== nr) return true;
				gezeigt = antwort;
				for (const k of live.wach ? gehoert : []) if (!laut_kritisch().includes(k)) gehoert.delete(k);
				dann();
				return true;
			}
		});
		const stand = (): Stand => ({ lauf: 'a', nummer: server.nummer });
		const laut_kritisch = () => gezeigt.alarme.filter((a) => a.schwere === 'critical' && !a.unterdrueckt).map((a) => `K${a.id}`);
		/** Kritisches, das zu hören war und seither ununterbrochen dasteht. */
		const gehoert = new Set<string>();
		kritisches_ansagen(() => ({ wer: 'anna', frische: gezeigt.frische, kritische: gezeigt.alarme.filter((a) => a.schwere === 'critical').map((a) => ({ ...a, stumm: a.unterdrueckt, titel: `K${a.id}`, text: '' })) }));
		const ruhig = () => gewiss() === 'sicher' && zeile_aktiv(gezeigt.alarme) === null;
		zweifel_ansagen({ gewiss, frische: () => gezeigt.frische, was: 'Alarme', satz: () => oben(gezeigt.alarme) });
		ruhe_ansagen({ frische: () => gezeigt.frische, alarme: () => gezeigt.alarme, ruhig });

		/** Ist die Leitung da, erfährt die Seite von jeder Änderung im selben Augenblick. */
		const aendern = (tun: () => void) => {
			tun();
			server.nummer++;
			if (leitung && live.wach) l.gemeldet(stand());
		};
		const zaehler = { entwarnt: 0, kritisch: 0, zweifel: 0, brennt: 0 };
		let naechste = 1;
		for (let i = 0; i < schritte; i++) {
			const x = zahl();
			const einer = server.alarme[Math.floor(zahl() * server.alarme.length)];
			if (x < 0.14) aendern(() => server.alarme.push({ id: naechste++, mal: 1, schwere: zahl() < 0.5 ? 'critical' : 'warning', unterdrueckt: zahl() < 0.15 }));
			else if (x < 0.38 && einer) aendern(() => (server.alarme = server.alarme.filter((a) => a !== einer)));
			else if (x < 0.44 && einer) aendern(() => (einer.unterdrueckt = !einer.unterdrueckt));
			else if (x < 0.5) server.weg = !server.weg;
			else if (x < 0.56) ((leitung = !leitung), l.leitung(leitung), leitung && l.gemeldet(stand(), true));
			else if (x < 0.6 && live.wach) ((live.wach = false), l.ruhen(), dann());
			else if (x < 0.66 && !live.wach) ((live.wach = true), l.aufwachen(), dann(), leitung && l.gemeldet(stand(), true));
			else if (x < 0.68 && live.wach) l.ungewiss();
			else if (x < 0.72) server.ms = [20, 150, 900, 3000][Math.floor(zahl() * 4)];
			await vi.advanceTimersByTimeAsync([0, 60, 200, 1200, 7000][Math.floor(zahl() * 5)]);
			if (zahl() < 0.3) continue; // Die Stimme ist noch nicht dran.
			for (const satz of sprechen()) {
				const wann = `Saat ${saat}, Schritt ${i}: ${satz}`;
				expect(live.wach, wann).toBe(true);
				if (satz.startsWith('! ')) {
					for (const [k] of satz.matchAll(/K\d+/g)) expect(gehoert.has(k), `${wann}, zum zweiten Mal`).toBe(false);
					for (const k of laut_kritisch()) gehoert.add(k);
					zaehler.kritisch++;
					continue;
				}
				if (/^Prüfe|^Stand/.test(satz)) {
					zaehler.zweifel++;
					expect(gewiss(), wann).toBe(satz.startsWith('Prüfe') ? 'prueft' : 'unbekannt');
					continue;
				}
				// Eine Zahl oder „Alles ruhig“: Es steht da, es ist belegt, und solange die Leitung steht, ist es auch wahr.
				expect([gewiss(), live.belegt(gezeigt.frische), satz], wann).toEqual(['sicher', true, oben(gezeigt.alarme)]);
				if (leitung) expect(oben(server.alarme), wann).toBe(satz);
				if (satz === 'Alles ruhig.') zaehler.entwarnt++;
				else zaehler.brennt++;
			}
		}
		// Zuletzt kommt alles an: Was kritisch ist und laut, war dann auch zu hören.
		server.weg = false;
		live.wach = true;
		l.aufwachen();
		dann();
		await vi.advanceTimersByTimeAsync(20_000);
		if (sprechen().some((x) => x.startsWith('! '))) for (const k of laut_kritisch()) gehoert.add(k);
		expect(laut_kritisch().filter((k) => !gehoert.has(k)), `Saat ${saat}`).toEqual([]);
		expect(laut_kritisch()).toEqual(server.alarme.filter((a) => a.schwere === 'critical' && !a.unterdrueckt).map((a) => `K${a.id}`));
		l.ruhen();
		return zaehler;
	}

	it.each([1, 2, 3, 4, 5])('nie ist etwas zu hören, das nicht dasteht und belegt ist, und nichts Kritisches bleibt aus oder kommt zweimal (%i)', async (runde) => {
		const summe = { entwarnt: 0, kritisch: 0, zweifel: 0, brennt: 0 };
		for (let saat = 1; saat <= 6; saat++) {
			seite_weg();
			reihe.length = gesagt.length = 0;
			live.wach = true;
			const z = await lauf(runde * 100 + saat, 200);
			for (const k of Object.keys(summe) as (keyof typeof summe)[]) summe[k] += z[k];
		}
		// Sonst prüfte das hier nichts.
		expect(summe.entwarnt).toBeGreaterThan(10);
		expect(summe.kritisch).toBeGreaterThan(20);
		expect(summe.zweifel).toBeGreaterThan(20);
		expect(summe.brennt).toBeGreaterThan(5);
	});
});

/** Was sich leicht wieder einschleicht, wenn jemand eine Seite ändert. */
describe('Im Quelltext', () => {
	type Knoten = { type: string; name?: string; [k: string]: unknown };
	const quellen = (readdirSync('src', { recursive: true }) as string[])
		.filter((x) => x.endsWith('.svelte'))
		.map((x) => {
			const text = readFileSync(`src/${x}`, 'utf8');
			return { x, text, baum: parse(text, { modern: true }).fragment as unknown as Knoten };
		});
	/** Alles unter `k`, mit den Vorfahren. */
	function* alle(k: unknown, ueber: Knoten[] = []): Generator<{ k: Knoten; ueber: Knoten[] }> {
		if (!k || typeof k !== 'object') return;
		if (Array.isArray(k)) return void (yield* k.flatMap((e) => [...alle(e, ueber)]));
		const n = k as Knoten;
		if (n.type) yield { k: n, ueber };
		for (const [schluessel, w] of Object.entries(n)) if (schluessel !== 'parent') yield* alle(w, n.type ? [...ueber, n] : ueber);
	}
	const ein_satz = (k: Knoten) => k.type === 'RegularElement' && (k.attributes as Knoten[]).some((a) => a.type === 'SpreadAttribute' && (a.expression as Knoten).name === 'EIN_SATZ');
	const stellen = (passt: (k: Knoten, ueber: Knoten[]) => unknown) => quellen.flatMap(({ x, baum, text }) => [...alle(baum)].filter(({ k, ueber }) => passt(k, ueber)).map(({ k }) => `${x}: ${text.slice(k.start as number, (k.start as number) + 60).split('\n')[0]}`));

	it('landet der Fokus von selbst nie auf einem Knopf: So will es der Rahmen, und niemand sonst sagt etwas anderes', () => {
		const wer = quellen.filter(({ text }) => /fokus_bewahren\(/.test(text));
		expect(wer.map(({ x }) => x)).toEqual(['routes/+layout.svelte']);
		expect(wer[0].text).toContain('fokus_bewahren(NIE_AUF_KNOEPFE)');
	});

	it('ist, was sich in einem Zug liest, nichts zum Drücken, und es steckt auch nichts darin', () => {
		const ZUM_DRUECKEN = ['a', 'button', 'input', 'select', 'textarea', 'label', 'summary'];
		expect(stellen(ein_satz).length).toBeGreaterThan(25);
		expect(stellen((k, ueber) => k.type === 'RegularElement' && ZUM_DRUECKEN.includes(k.name!) && [k, ...ueber].some(ein_satz))).toEqual([]);
	});

	it('spricht nichts, das erst mit seinem Text erscheint: Dafür gibt es `ansagen()`', () => {
		expect(quellen.filter(({ text }) => /role="status"/.test(text)).map(({ x }) => x)).toEqual([]);
		const live = quellen.flatMap(({ x, text }) => [...text.matchAll(/<(\w+)[^<>]*\baria-live=[^<>]*>\s*([^<]*)/g)].map((t) => ({ x, tag: t[1], fragt: /Wirklich /.test(t[2]) })));
		expect(live.length).toBeGreaterThan(2);
		expect(live.filter((l) => l.tag !== 'button' || !l.fragt)).toEqual([]);
	});

	it('sagt jede Seite an, die „Prüfe …“ oder „Stand unbekannt“ zeigt', () => {
		const wer = (muster: RegExp) => quellen.filter(({ text }) => muster.test(text)).map(({ x }) => x);
		expect(wer(/<Ungewiss /).length).toBeGreaterThan(3);
		expect(wer(/<Ungewiss /).filter((x) => !wer(/zweifel_ansagen\(/).includes(x))).toEqual([]);
	});

	it('entwarnt nur lib/lage_ansage.svelte.ts, denn nur dort wird es geprüft', () => {
		const entwarnt = (text: string) => [...text.matchAll(/\bansagen\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g)].some(([, was]) => /ruhig|behoben/i.test(was));
		expect(entwarnt("if (da()) ansagen(() => (x ? `Behoben: ${t(a)}` : ''));")).toBe(true);
		const alles = (readdirSync('src', { recursive: true }) as string[]).filter((x) => /\.(svelte|ts)$/.test(x) && x !== 'lib/lage_ansage.svelte.ts');
		expect(alles.filter((x) => entwarnt(readFileSync(`src/${x}`, 'utf8')))).toEqual([]);
		expect(alles.filter((x) => /Alles ruhig\./.test(readFileSync(`src/${x}`, 'utf8').replace(/„[^“]*“/g, '')))).toEqual([]);
	});

	it('steht kein \\u00a0 im Text einer Seite: Dort heißt es `&nbsp;`, sonst läse man es wörtlich', () => {
		expect(stellen((k) => k.type === 'Text' && /\\u[0-9a-f]{4}/.test(String(k.raw)))).toEqual([]);
	});

	it('geht, was abgekürzt dasteht, durch components/Kurz.svelte: „9 Min.“ läse VoiceOver als „neun Min“', () => {
		const KURZ = ['dauer', 'vor', 'zeitpunkt', 'wartezeit_text', 'tag_name', 'spanne', 'mit'];
		const ruft = (k: Knoten) => k.type === 'CallExpression' && KURZ.includes((k.callee as Knoten).name ?? '');
		// Was jemand kopiert, teilt oder anklickt, liest niemand vor.
		const daneben = (ueber: Knoten[]) => ueber.some((u) => (u.type === 'Component' && u.name === 'Kurz') || (u.type === 'CallExpression' && (u.callee as Knoten).name === 'ausgeschrieben') || (u.type === 'ConstTag' && u.declaration) || (u.type === 'Attribute' && /^on/.test(u.name ?? '')));
		expect(stellen(ruft).length).toBeGreaterThan(20);
		expect(stellen((k, ueber) => ruft(k) && !daneben(ueber))).toEqual([]);
	});

	it('liest sich ein Absatz in einem Zug, wenn mitten darin etwas ausgeschrieben wird: Sonst verliert Safari den Rest', () => {
		const NEBENHER = ['span', 'strong', 'em'];
		const element = (k: Knoten, name: string, klasse = '') => k.type === 'RegularElement' && k.name === name && (!klasse || (k.attributes as Knoten[]).some((a) => a.name === 'class' && JSON.stringify(a.value).includes(klasse)));
		// Eine Zeile einer Liste hat mehrere Teile, die liest VoiceOver von selbst als Ganzes.
		const ganz = (k: Knoten) => ein_satz(k) || element(k, 'button') || element(k, 'a', 'zeile');
		const spricht = (k: Knoten) => [...alle(k)].some(({ k: n, ueber }) => (n.type === 'ExpressionTag' || (n.type === 'Component' && n.name === 'Kurz') || (n.type === 'Text' && /[\p{L}\p{N}]/u.test(String(n.data)))) && !ueber.some((u) => u.type === 'Attribute'));
		const mitten = (k: Knoten, ueber: Knoten[]) => {
			if (k.type !== 'Component' || k.name !== 'Kurz') return false;
			const weg = [...ueber, k];
			let daneben = false;
			for (let i = weg.length - 1; i >= 0; i--) {
				if (weg[i].type === 'Fragment') daneben ||= (weg[i].nodes as Knoten[]).some((n) => n !== weg[i + 1] && spricht(n));
				if (weg[i].type === 'RegularElement' && !NEBENHER.includes(weg[i].name!)) break;
			}
			return daneben && !ueber.some(ganz);
		};
		expect(stellen((k) => k.type === 'Component' && k.name === 'Kurz').length).toBeGreaterThan(30);
		expect(stellen(mitten)).toEqual([]);
	});
});
