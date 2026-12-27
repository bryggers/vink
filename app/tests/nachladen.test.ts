/**
 * Stilles Nachladen (lib/nachladen.ts) mit gespieltem Server und gespieltem
 * SvelteKit. Zwei Dinge dürfen nie geschehen: „Alles ruhig“, obwohl der Server
 * mehr weiß, und eine Änderung, die niemand holt.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bestaetigt, gewissheit, type Frische, type Lage, type Stand } from '#lib/frische';
import { abrufe_begleiten, aktualisieren, einsetzen, getan, klaeren, nachlader, nachladen, still_laden, weiterzaehlen, type Nachlader } from '#lib/nachladen';
import { wechsel_absichern } from '#lib/seitenwechsel';

const kit = vi.hoisted(() => ({ navigating: { to: null as { url: URL } | null, complete: null as Promise<void> | null } }));
vi.mock('$app/navigation', () => ({ goto: async () => undefined }));
vi.mock('$app/state', () => ({ navigating: kit.navigating, page: { state: {}, url: new URL('https://vink.example.org/aktiv') } }));

/** Der Server: zählt Änderungen und antwortet nach `ms`. Was er antwortet, steht fest, sobald er rechnet. `alt`: eine Fassung, die noch keine Zahlen nennt. */
let server: { lauf: string; nummer: number; ms: number; weg: boolean; alt?: true };
let abrufe: { gefragt: number; alles: boolean }[];
/** Was die Seite zeigt. SvelteKit verwirft ein Nachladen, sobald das nächste beginnt. */
let rahmen: Frische | undefined, seite: Frische | undefined;
let zuletzt: Lage;
let l: Nachlader;
let lauf: number;

const stand = (): Stand => ({ lauf: server.lauf, nummer: server.nummer });
/** Dürfte „Alles ruhig“ dastehen? */
const entwarnt = () => gewissheit(seite, zuletzt) === 'sicher';
/** Jemand ändert etwas, die Leitung sagt es. */
const aendern = (sofort = false) => (server.nummer++, l.gemeldet(stand(), sofort));
const geht = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function laden(signal: AbortSignal, alles: boolean): Promise<boolean> {
	const ich = ++lauf;
	const gefragt = weiterzaehlen() - 1;
	abrufe.push({ gefragt, alles });
	const { weg } = server;
	const antwort = server.alt ? undefined : { ...stand(), gefragt };
	await new Promise<void>((ja, nein) => {
		const uhr = setTimeout(() => (weg ? nein(new Error('weg')) : ja()), weg ? 5 : server.ms);
		signal.addEventListener('abort', () => (clearTimeout(uhr), nein(new Error('abgebrochen'))));
	});
	if (ich === lauf) rahmen = seite = antwort;
	return true;
}

beforeEach(() => {
	vi.useFakeTimers();
	server = { lauf: 'a', nummer: 40, ms: 300, weg: false };
	[abrufe, lauf] = [[], 0];
	rahmen = seite = { ...stand(), gefragt: weiterzaehlen() };
	l = nachlader({ gezeigt: () => [rahmen, seite], laden, sagen: (x) => (zuletzt = x) });
});
afterEach(() => {
	l.ruhen();
	expect(vi.getTimerCount()).toBe(0);
	vi.useRealTimers();
});

describe('Nur laden, was fehlt', () => {
	it('lädt nach dem Verbinden nicht, wenn seit dem Laden der Seite nichts geschah, sonst sofort', async () => {
		l.gemeldet(stand(), true);
		await geht(1000);
		expect(abrufe).toHaveLength(0);
		aendern(true);
		expect(abrufe).toHaveLength(1);
		await geht(300);
		expect(seite!.nummer).toBe(41);
	});

	it('kam auf eine eigene Aktion keine Antwort, lädt alles neu: In den Einstellungen steht sonst nicht da, was sie angelegt hat', async () => {
		const weg = einsetzen(l);
		server.nummer++;
		getan(stand());
		await geht(400);
		getan(null);
		await geht(400);
		aendern();
		await geht(1000);
		expect(abrufe.map((a) => a.alles)).toEqual([false, true, false]);
		weg();
	});

	it('auch dann, wenn die Seite gerade schon nach den Alarmen fragt', async () => {
		const weg = einsetzen(l);
		aendern(true);
		await geht(100);
		getan(null);
		await geht(1000);
		expect(abrufe.map((a) => a.alles)).toEqual([false, true]);
		weg();
	});

	it('lädt nach der eigenen Aktion einmal, egal ob die Leitung oder die Antwort zuerst kommt', async () => {
		aendern(); // die Leitung
		await geht(20);
		l.gemeldet(stand(), true); // die Antwort
		await geht(2000);
		expect(abrufe).toHaveLength(1);

		server.nummer++;
		l.gemeldet(stand(), true); // die Antwort
		await geht(20);
		l.gemeldet(stand()); // die Leitung
		await geht(2000);
		expect(abrufe).toHaveLength(2);
		expect(seite!.nummer).toBe(42);
	});

	it('verschluckt dabei nicht, was jemand anders währenddessen ändert', async () => {
		server.nummer++;
		l.gemeldet(stand(), true);
		await geht(100); // gerechnet ist schon, die Antwort ist unterwegs
		aendern();
		await geht(2000);
		expect(seite!.nummer).toBe(42);
		expect(abrufe).toHaveLength(2);
	});

	it('hält sich an die höchste Nummer, wenn Meldungen sich überholen', async () => {
		server.nummer = 42;
		l.gemeldet({ lauf: 'a', nummer: 42 });
		l.gemeldet({ lauf: 'a', nummer: 40 });
		await geht(2000);
		expect(seite!.nummer).toBe(42);
	});

	it('lädt nach einem Neustart des Servers einmal, auch wenn er von vorn zählt', async () => {
		server = { ...server, lauf: 'b', nummer: 0 };
		l.gemeldet(stand(), true);
		await geht(2000);
		expect(abrufe).toHaveLength(1);
		expect(seite!.lauf).toBe('b');
		// Die Meldung des alten Servers kommt noch an, die Daten sind schon vom neuen.
		l.gemeldet({ lauf: 'a', nummer: 47 });
		await geht(5000);
		expect(abrufe).toHaveLength(2);
	});

	it('kommt auch im Sturm an, nicht erst danach', async () => {
		server.ms = 400;
		for (let i = 0; i < 60; i++) {
			aendern();
			await geht(80);
			if (i === 8) expect(seite!.nummer).toBeGreaterThan(40);
		}
		expect(abrufe.length).toBeGreaterThan(5);
		expect(zuletzt.ratlos).toBe(false);
		await geht(2000);
		expect(seite!.nummer).toBe(100);
	});
});

describe('Zeitgeber', () => {
	it('bleiben nach dem Nachladen nicht liegen, auch nicht der für die Frist', async () => {
		for (let i = 0; i < 20; i++) {
			aendern();
			await geht(500);
		}
		expect(abrufe).toHaveLength(20);
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('Entwarnen nur mit Beleg', () => {
	it('nimmt sie beim Einschlafen zurück und gibt sie erst mit einer Antwort von danach wieder', async () => {
		expect(entwarnt()).toBe(true);
		l.ruhen();
		expect(entwarnt()).toBe(false);
		await geht(3600_000);
		expect(abrufe).toHaveLength(0);
		l.aufwachen();
		expect(abrufe).toHaveLength(1);
		await geht(299);
		expect(entwarnt()).toBe(false);
		await geht(1);
		expect(entwarnt()).toBe(true);
	});

	it('glaubt keiner Antwort, die vor dem Einschlafen angefragt war und erst nach dem Aufwachen ankommt', async () => {
		const alt = { ...stand(), gefragt: seite!.gefragt };
		l.ruhen();
		server.nummer++;
		l.aufwachen();
		rahmen = seite = { ...alt };
		expect(entwarnt()).toBe(false);
		await geht(300);
		expect(entwarnt()).toBe(true);
		expect(seite!.nummer).toBe(41);
	});

	it('zählt bei zwei schnellen Wechseln nur die Antwort nach dem zweiten', async () => {
		l.ruhen();
		l.aufwachen();
		await geht(200);
		l.ruhen();
		l.aufwachen();
		await geht(100); // hier wäre die erste Antwort da
		expect(entwarnt()).toBe(false);
		await geht(300);
		expect(entwarnt()).toBe(true);
	});

	it('versucht es ohne Antwort ein paarmal, sagt dann, dass es nichts weiß, und kommt von selbst wieder', async () => {
		server.weg = true;
		l.ruhen();
		l.aufwachen();
		await geht(4900);
		expect(zuletzt.ratlos).toBe(false);
		expect(abrufe.length).toBeGreaterThan(3);
		await geht(200);
		expect(zuletzt.ratlos).toBe(true);
		expect(entwarnt()).toBe(false);
		server.weg = false;
		await geht(6000);
		expect(zuletzt.ratlos).toBe(false);
		expect(entwarnt()).toBe(true);
	});

	it('fragt bei „Erneut versuchen“ sofort', async () => {
		server.weg = true;
		l.ruhen();
		l.aufwachen();
		await geht(60_000);
		const n = abrufe.length;
		server.weg = false;
		l.ungewiss();
		expect(zuletzt.ratlos).toBe(false);
		await geht(400);
		expect(abrufe).toHaveLength(n + 1);
		expect(entwarnt()).toBe(true);
	});

	it('nimmt sie auch zurück, wenn etwas gemeldet ist, aber keiner sagt, was', async () => {
		server.weg = true;
		aendern();
		await geht(3000);
		expect(entwarnt()).toBe(true);
		await geht(2100);
		expect(entwarnt()).toBe(false);
		expect(zuletzt.ratlos).toBe(true);
	});

	it('merkt, wenn eine Seite ankommt, der die letzte Meldung fehlt', async () => {
		aendern();
		await geht(1000); // die alte Seite hat sie
		seite = { ...stand(), nummer: 40, gefragt: seite!.gefragt - 1 }; // die neue war davor gerechnet
		l.angekommen(seite);
		expect(entwarnt()).toBe(false);
		await geht(300);
		expect(entwarnt()).toBe(true);
		expect(seite!.nummer).toBe(41);
	});

	it('nimmt nichts Vorgeladenes, das ein früherer Finger angefordert hat', async () => {
		const abgebrochen = weiterzaehlen();
		const vorgeladen = { ...stand(), gefragt: abgebrochen };
		const jetzt = weiterzaehlen();
		seite = vorgeladen;
		l.angekommen(seite, abgebrochen);
		expect(entwarnt()).toBe(true);
		l.angekommen(seite, jetzt);
		expect(entwarnt()).toBe(false);
		await geht(300);
		expect(entwarnt()).toBe(true);
	});

	it('fragt ab und zu von selbst, ohne an dem zu zweifeln, was da ist', async () => {
		const unterwegs = { ...stand(), gefragt: seite!.gefragt };
		l.auffrischen();
		expect(abrufe).toHaveLength(1);
		expect(entwarnt()).toBe(true);
		// Eine Seite, die gerade ankommt und einen Moment vorher angefragt war, ist deshalb nicht falsch.
		seite = unterwegs;
		l.angekommen(seite);
		expect(entwarnt()).toBe(true);
		await geht(300);
		// Antwortet aber niemand, ist auch das Alte nicht mehr belegt.
		server.weg = true;
		l.auffrischen();
		await geht(5100);
		expect(entwarnt()).toBe(false);
	});

	it('kommt mit einem Server aus, der keine Zahlen nennt, weil er eine ältere Fassung ist: einmal laden je Meldung, dann ist gut', async () => {
		server.alt = true;
		for (let i = 1; i <= 3; i++) {
			l.gemeldet(null);
			await geht(60_000);
			expect([seite, abrufe.length, entwarnt()]).toEqual([undefined, i, true]);
		}
		// Antwortet er nicht, weiß Vink es auch hier nicht.
		server.weg = true;
		l.gemeldet(null);
		await geht(5200);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, true]);
		server.weg = false;
		await geht(10_000);
		expect(entwarnt()).toBe(true);
	});

	it('kommt nach dem Aufwachen erst wieder, wenn auch das darin steckt, was seitdem gemeldet ist', async () => {
		l.ruhen();
		server.ms = 400;
		l.aufwachen();
		await geht(100); // Die erste Antwort ist gerechnet und unterwegs, da brennt es.
		aendern();
		expect(entwarnt()).toBe(false); // Geschont wird nur, was gerade noch galt.
		server.weg = true;
		await geht(400);
		expect([seite!.nummer, entwarnt(), zuletzt.ratlos]).toEqual([40, false, false]);
		// Die überholte Antwort verlängert die Frist nicht.
		await geht(4400);
		expect(zuletzt.ratlos).toBe(false);
		await geht(200);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, true]);
		server.weg = false;
		await geht(6000);
		expect([seite!.nummer, entwarnt()]).toEqual([41, true]);
	});

	it('lädt nach dem Aufwachen trotzdem nur einmal, wenn die Leitung nichts Neues sagt', async () => {
		l.ruhen();
		l.aufwachen();
		await geht(50);
		l.gemeldet(stand(), true);
		await geht(2000);
		expect([abrufe.length, entwarnt()]).toEqual([1, true]);
	});

	it('entwarnt auch auf einer wachen Seite nicht mit einer Antwort, der die letzte Meldung fehlt', async () => {
		// Ein Alarm endet, die leere Liste ist unterwegs, da brennt es neu.
		aendern(true);
		await geht(100);
		aendern();
		server.weg = true;
		expect(entwarnt()).toBe(true); // Was da schon stand, darf noch einen Moment.
		await geht(250);
		expect([seite!.nummer, entwarnt(), zuletzt.ratlos]).toEqual([41, false, false]);
		await geht(5000);
		expect(zuletzt.ratlos).toBe(true);
	});

	it('flackert nicht: Steht sie da, bleibt sie, bis die Antwort auf die Meldung kommt', async () => {
		const gesehen: boolean[] = [];
		aendern();
		for (let i = 0; i < 20; i++) {
			gesehen.push(entwarnt());
			await geht(50);
		}
		expect(gesehen).not.toContain(false);
	});

	it('hängt nicht an einem Nachladen, das nie endet', async () => {
		server.ms = 3600_000;
		aendern();
		await geht(1000);
		server.ms = 300;
		await geht(10_000);
		expect(seite!.nummer).toBe(41);
		expect(zuletzt.ratlos).toBe(false);
	});
});

describe('Kommt auf diesem Gerät eine Mitteilung an', () => {
	it('entwarnt die Seite sofort nicht mehr, wenn ihr fehlt, wovon sie spricht, auch ohne Leitung', async () => {
		l.leitung(false);
		server.nummer++;
		l.gepusht(stand());
		expect(entwarnt()).toBe(false);
		await geht(300);
		expect([seite!.nummer, entwarnt()]).toEqual([41, true]);
	});

	it('gilt auch keine Antwort mehr, nach der schon vorher gefragt war', async () => {
		l.ruhen();
		l.aufwachen();
		await geht(200);
		server.nummer++;
		l.gepusht(null);
		await geht(100); // hier wäre die erste da
		expect(entwarnt()).toBe(false);
		await geht(200);
		expect([seite!.nummer, entwarnt()]).toEqual([41, true]);
	});

	it('geschieht nichts, wenn sie es schon zeigt oder ruht', async () => {
		l.gepusht(stand());
		expect([entwarnt(), abrufe]).toEqual([true, []]);
		l.ruhen();
		l.gepusht(null);
		await geht(1000);
		expect(abrufe).toEqual([]);
	});
});

describe('Die Zahl am App-Symbol', () => {
	/** Wie beim Öffnen: Die Daten kamen mit dem HTML, gefragt hat die Seite selbst noch nichts. */
	const oeffnen = () => {
		l.ruhen();
		rahmen = seite = { ...stand(), gefragt: 0 };
		l = nachlader({ gezeigt: () => [rahmen, seite], laden, sagen: (x) => (zuletzt = x) });
	};
	const fest = () => entwarnt() && bestaetigt(rahmen, zuletzt);

	it('gilt erst, wenn die Leitung sagt, dass seit dem HTML nichts geschah', () => {
		oeffnen();
		expect([entwarnt(), fest()]).toEqual([true, false]);
		l.gemeldet(stand(), true);
		expect(fest()).toBe(true);
	});

	it('nicht, wenn etwas geschah, während das HTML unterwegs war: erst mit der nächsten Antwort', async () => {
		oeffnen();
		server.nummer++;
		l.gemeldet(stand(), true);
		expect(fest()).toBe(false);
		await geht(299);
		expect(fest()).toBe(false);
		await geht(1);
		expect(fest()).toBe(true);
	});

	it('auch ohne Leitung, sobald die Seite selbst gefragt hat', async () => {
		oeffnen();
		l.gemeldet(null);
		l.leitung(false);
		expect(fest()).toBe(false);
		await geht(1000);
		expect(fest()).toBe(true);
	});
});

describe('Nach der eigenen Aktion', () => {
	/** Wie lange `nachladen` wartet. */
	async function gewartet() {
		const anfang = Date.now();
		let nach = -1;
		void nachladen().then(() => (nach = Date.now() - anfang));
		await geht(20_000);
		return nach;
	}
	let weg: () => void;
	beforeEach(() => void (weg = einsetzen(l)));
	afterEach(() => weg());

	it('wartet, bis die Seite es zeigt', async () => {
		aendern(true);
		expect(await gewartet()).toBe(300);
		expect(seite!.nummer).toBe(41);
		expect(await gewartet()).toBe(0);
	});

	it('aber höchstens eine Sekunde, zugestimmt hat der Server ja schon: ohne Netz und mitten in einem Sturm', async () => {
		server.weg = true;
		aendern(true);
		expect(await gewartet()).toBe(1000);
		server.weg = false;
		await geht(10_000);
		server.ms = 700;
		const sturm = setInterval(() => aendern(), 260);
		aendern(true);
		expect(await gewartet()).toBe(1000);
		clearInterval(sturm);
		await geht(3000);
	});
});

describe('Solange die Leitung nicht steht', () => {
	it('fragt die Seite selbst, immer fünf Sekunden nach der letzten Antwort, und danach nicht mehr', async () => {
		server.ms = 2000;
		l.leitung(false);
		l.leitung(false);
		await geht(21_000);
		// Bei 5, 12 und 19 Sekunden.
		expect(abrufe).toHaveLength(3);
		l.leitung(true);
		await geht(60_000);
		expect(abrufe).toHaveLength(3);
	});

	it('kommt die nächste Frage auch dann erst nach der Antwort, wenn die länger braucht als die Pause', async () => {
		server.ms = 6000;
		l.leitung(false);
		await geht(34_000);
		// Bei 5, 16 und 27 Sekunden.
		expect(abrufe).toHaveLength(3);
	});

	it('gilt auch eine Antwort, die lange brauchte: Die nächste Frage macht sie nicht alt', async () => {
		server.ms = 6350;
		l.ruhen();
		l.aufwachen();
		l.leitung(false);
		await geht(5100);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, true]);
		weiterzaehlen(); // Jemand tippt inzwischen auf den Schirm.
		await geht(1300);
		expect([entwarnt(), zuletzt.ratlos, abrufe.length]).toEqual([true, false, 1]);
	});

	it('zeigt einen Alarm, den niemand gemeldet hat, und nimmt die Entwarnung zurück, wenn auch das nicht geht', async () => {
		l.leitung(false);
		server.nummer++;
		await geht(5400);
		expect(seite!.nummer).toBe(41);
		server.weg = true;
		await geht(9800);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([true, false]);
		await geht(200);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, true]);
	});

	it('im Hintergrund ruht auch das', async () => {
		l.leitung(false);
		l.ruhen();
		await geht(60_000);
		expect(abrufe).toHaveLength(0);
	});
});

describe('Herunterziehen', () => {
	/** Steht am Ende alles neu da? Davon hängt ab, was VoiceOver sagt. */
	let frisch: boolean | null;
	/** Wann ist der Kringel fertig? */
	async function ziehen() {
		const anfang = Date.now();
		let nach = -1;
		frisch = null;
		void aktualisieren().then((ja) => ((nach = Date.now() - anfang), (frisch = ja)));
		await geht(0);
		return () => nach;
	}
	let weg: () => void;
	beforeEach(() => void (weg = einsetzen(l)));
	afterEach(() => weg());

	it('holt einmal alles auf der Seite, danach wieder nur, was mit Alarmen zu tun hat', async () => {
		const nach = await ziehen();
		expect(entwarnt()).toBe(true); // Zweifel macht das Ziehen keinen
		await geht(2000);
		expect([nach(), frisch]).toEqual([300, true]);
		aendern();
		await geht(2000);
		expect(abrufe.map((a) => a.alles)).toEqual([true, false]);
	});

	it('ist auch mitten in einem Sturm fertig, sobald die eigene Antwort da ist: Sonst ginge in den Einstellungen nach dem Sichern das Blatt nicht zu', async () => {
		server.ms = 600;
		const sturm = setInterval(() => aendern(), 150);
		await geht(1000);
		const nach = await ziehen();
		await geht(3000);
		clearInterval(sturm);
		expect([nach(), frisch]).toEqual([600, true]);
		await geht(2000);
		expect(seite!.nummer).toBe(server.nummer);
	});

	it('verlängert „Alles ruhig“ nicht: Ist etwas gemeldet und nichts zu holen, ist nach fünf Sekunden Schluss, so oft jemand auch zieht', async () => {
		server.ms = 60_000;
		aendern(true);
		for (let i = 0; i < 4; i++) {
			await geht(1200);
			void aktualisieren();
		}
		expect(entwarnt()).toBe(true);
		await geht(300);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, true]);
		// Das nächste Ziehen fragt noch einmal, und bis es etwas weiß, steht „Prüfe“ da.
		server.ms = 200;
		const nach = await ziehen();
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, false]);
		await geht(300);
		expect([nach(), frisch, entwarnt()]).toEqual([200, true, true]);
	});

	it('kam auf etwas keine Antwort, wartet es, bis die Liste da ist, auch wenn die Seite längst aufgegeben hat', async () => {
		server.weg = true;
		let klar = false;
		void klaeren().then(() => (klar = true));
		await geht(20_000);
		expect([klar, zuletzt.ratlos]).toEqual([false, true]);
		l.ruhen();
		await geht(1000);
		expect(klar).toBe(false);
		server.weg = false;
		l.aufwachen();
		await geht(400);
		expect([klar, abrufe.at(-1)!.alles]).toEqual([true, true]);
	});

	it('wartet nicht auf einen Abruf, der hängt', async () => {
		server.ms = 60_000;
		aendern(true);
		await geht(1000);
		server.ms = 200;
		const nach = await ziehen();
		await geht(250);
		expect(nach()).toBe(200);
		expect(seite!.nummer).toBe(41);
	});

	it('gibt ohne Netz nach fünf Sekunden auf und sagt dann, dass es nichts weiß', async () => {
		server.weg = true;
		const nach = await ziehen();
		await geht(4900);
		expect([nach(), entwarnt()]).toEqual([-1, true]);
		await geht(200);
		expect([nach(), frisch, entwarnt(), zuletzt.ratlos]).toEqual([5000, false, false, true]);
		// Das nächste Ziehen fragt sichtbar neu, und das, was fehlte, holt es auch.
		server.weg = false;
		const noch_einmal = await ziehen();
		expect(zuletzt.ratlos).toBe(false);
		await geht(400);
		expect([noch_einmal(), frisch, entwarnt(), abrufe.at(-1)!.alles]).toEqual([300, true, true, true]);
	});
});

describe('Kam ein Wechsel nicht an', () => {
	it('entwarnt sofort nichts mehr, fragt aber erst, wenn er vorbei ist: Sonst bräche das ihn ab', async () => {
		expect(entwarnt()).toBe(true);
		l.zweifeln();
		expect([entwarnt(), abrufe.length]).toEqual([false, 0]);
		await geht(2000);
		expect(abrufe).toHaveLength(0);
		l.ungewiss();
		await geht(400);
		expect([entwarnt(), abrufe.length]).toEqual([true, 1]);
	});
});

describe('Der Abruf von SvelteKit', () => {
	let antwort: (signal?: AbortSignal | null) => Promise<Response>;
	const kam: { url: string; kopf: string | undefined }[] = [];
	const daten = '{"type":"data","nodes":[{"type":"data"}]}\n';
	/** Von Vink selbst, nicht von einem Proxy davor. */
	const eigene = (text: string, status = 200) => new Response(text, { status, headers: { 'content-type': 'application/json', 'x-sveltekit-version': '7' } });

	beforeEach(() => {
		kam.length = 0;
		antwort = async () => eigene(daten);
		if (!('location' in globalThis)) vi.stubGlobal('location', new URL('https://vink.example.org/aktiv'));
		if (!('document' in globalThis)) vi.stubGlobal('document', new EventTarget());
		if (!('window' in globalThis)) {
			vi.stubGlobal('window', {
				fetch: (url: string, wie?: RequestInit) => {
					kam.push({ url: String(url), kopf: (wie?.headers as Record<string, string> | undefined)?.['x-vink-gefragt'] });
					return antwort(wie?.signal);
				}
			});
			abrufe_begleiten();
		}
	});

	/** Wie `invalidate`: holt die Daten der Seite, auf der man ist. */
	const invalidate = (pfad = '/aktiv') => window.fetch(`https://vink.example.org${pfad}/__data.json?x-sveltekit-invalidated=11`, {}).then((r) => r.text());
	/** Was SvelteKit dabei zu sehen bekam. `null`: Es wartet noch. */
	const still = async (halt = new AbortController()) => {
		let gesehen: string | null = null;
		await still_laden('/aktiv', halt.signal, async () => (gesehen = await invalidate().catch((f: Error) => `FEHLER ${f.message}`)));
		await geht(0);
		return gesehen;
	};

	it('nimmt die Zahl mit, auch beim Vorladen, und lässt alles andere in Ruhe', async () => {
		const n = weiterzaehlen();
		await invalidate('/verlauf');
		await window.fetch('/push/zuletzt');
		expect(kam.map((x) => x.kopf)).toEqual([String(n), undefined]);
	});

	it('gibt SvelteKit beim stillen Nachladen nie einen Fehler, aus dem es eine Fehlerseite machte', async () => {
		for (const a of [
			() => Promise.reject(new TypeError('Load failed')),
			async () => new Response('<h1>502</h1>', { status: 502 }),
			async () => eigene('{"message":"Internal Error"}', 500),
			async () => new Response('Too Many Requests', { status: 429 }),
			async () => eigene('{"type":"data","nodes":[null,{"type":"error","error":{"message":"Die Quelle antwortet nicht.","status":503}}]}\n'),
			async () => new Response('<h1>Anmelden</h1>', { headers: { 'content-type': 'text/html' } })
		]) {
			antwort = a;
			// Und wer nachlädt, hängt daran nicht, sondern versucht es wieder.
			expect(await still()).toBeNull();
		}
		antwort = async () => eigene(daten);
		expect(await still()).toBe(daten);
	});

	it('gibt weiter, was der Server zu sagen hat, auch dass es den Alarm nicht mehr gibt', async () => {
		antwort = async () => eigene('{"message":"weg"}', 404);
		let status = 0;
		await still_laden('/aktiv', new AbortController().signal, async () => {
			const a = await window.fetch('https://vink.example.org/aktiv/__data.json', {});
			status = a.status;
			await a.text();
		});
		expect(status).toBe(404);
	});

	it('endet einfach, wenn die Verbindung mitten in der Antwort abreißt', async () => {
		antwort = async () => {
			let teil = 0;
			return new Response(new ReadableStream({ pull: (s) => (teil++ ? s.error(new TypeError('abgerissen')) : s.enqueue(new TextEncoder().encode(daten))) }), { headers: { 'x-sveltekit-version': '7' } });
		};
		expect(await still()).toBe(daten);
	});

	it('hört auf, wenn es zu lange dauert, bricht aber keine Antwort mehr ab, die schon ganz da ist', async () => {
		antwort = (signal) => new Promise((_, nein) => signal?.addEventListener('abort', () => nein(new Error('abgebrochen'))));
		const halt = new AbortController();
		const p = still(halt);
		halt.abort();
		expect(await p).toBeNull();

		let abgebrochen = false;
		antwort = async (signal) => (signal?.addEventListener('abort', () => (abgebrochen = true)), eigene(daten));
		const zweiter = new AbortController();
		await still(zweiter);
		zweiter.abort();
		expect(abgebrochen).toBe(false);
	});

	it('beschützt nur den eigenen Abruf, nicht den Wechsel auf eine andere Seite', async () => {
		antwort = async () => new Response('', { status: 502 });
		let anderer = 0;
		await still_laden('/aktiv', new AbortController().signal, async () => (anderer = (await window.fetch('https://vink.example.org/stumm/__data.json', {})).status));
		expect(anderer).toBe(502);
		// Und nach dem Nachladen ist der Schutz vorbei.
		expect((await window.fetch('https://vink.example.org/aktiv/__data.json', {})).status).toBe(502);
	});

	it('zeigt ohne Netz eine Seite von vorhin mit der Zahl von damals: Entwarnen kann sie nicht, und das Nachladen beginnt von selbst', async () => {
		const [von_vorhin, geblieben] = [vi.fn(), vi.fn()];
		wechsel_absichern({ erreichbar: async () => false, von_vorhin, geblieben });
		const oeffnen = async (weg: string) => {
			Object.assign(kit.navigating, { to: { url: new URL(`https://vink.example.org${weg}`) }, complete: Promise.resolve() });
			const p = window.fetch(`https://vink.example.org${weg}/__data.json?x-sveltekit-invalidated=01`, {}).then((r) => r.text());
			await geht(3000);
			Object.assign(kit.navigating, { to: null, complete: null });
			const [, seite_dort] = (JSON.parse((await p).split('\n')[0]) as { nodes: { data: Frische[] }[] }).nodes;
			return seite_dort.data[0];
		};
		antwort = async () => eigene(`{"type":"data","nodes":[{"type":"data"},{"type":"data","data":[${JSON.stringify({ ...stand(), gefragt: Number(kam.at(-1)!.kopf) })}]}]}\n`);
		seite = await oeffnen('/stumm');
		expect(entwarnt()).toBe(true);

		antwort = () => Promise.reject(new TypeError('Load failed'));
		server.weg = true;
		const beim_tippen = weiterzaehlen(); // lib/live.svelte.ts zählt bei jedem Tipp
		seite = await oeffnen('/stumm');
		expect(seite.gefragt).toBeLessThan(beim_tippen);
		expect([von_vorhin.mock.calls.length, geblieben.mock.calls.length]).toEqual([1, 0]);
		l.angekommen(seite, beim_tippen);
		expect(entwarnt()).toBe(false);
		await geht(20_000);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([false, true]);

		// Das Netz ist wieder da: Es dauert keine fünf Sekunden, und es gilt wieder, was dasteht.
		server.weg = false;
		await geht(5500);
		expect([entwarnt(), zuletzt.ratlos]).toEqual([true, false]);
	});

	it('nennt bei jedem Versuch die Zahl, die dann gilt', async () => {
		wechsel_absichern({ erreichbar: async () => true, von_vorhin: vi.fn(), geblieben: vi.fn() });
		Object.assign(kit.navigating, { to: { url: new URL('https://vink.example.org/regeln') } });
		antwort = () => Promise.reject(new TypeError('Load failed'));
		const p = window.fetch('https://vink.example.org/regeln/__data.json', {});
		await geht(10);
		const n = weiterzaehlen();
		antwort = async () => eigene(daten);
		await geht(1000);
		expect([(await p).status, kam.map((x) => Number(x.kopf))]).toEqual([200, [n - 1, n]]);
		Object.assign(kit.navigating, { to: null });
	});
});

it('keine Stelle lädt daran vorbei: Ohne Netz ersetzte SvelteKit die Seite, und ein Schlüssel, der nur einmal dasteht, wäre weg', () => {
	const src = new URL('../src/', import.meta.url);
	const dateien = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((d) => /\.(svelte|ts)$/.test(d));
	const von_hand = dateien.filter((d) => /import \{[^}]*\b(invalidate|invalidateAll|refreshAll)\b[^}]*\} from '\$app\/navigation'/.test(readFileSync(new URL(d, src), 'utf8')));
	expect(von_hand.length).toBeGreaterThan(0);
	// Hier geht es geschützt, oder es führt nach einem 401 zur Anmeldung.
	const duerfen = ['nachlesen.ts', 'nachladen.ts', 'aktualisieren.ts', 'netz.ts', 'live.svelte.ts'].map((d) => `lib/${d}`);
	expect(von_hand.filter((d) => !duerfen.includes(d))).toEqual([]);
	// Ein Formular lädt nach dem Sichern sonst von selbst alles neu.
	const formulare = dateien.filter((d) => d.startsWith('routes/einstellungen/') && readFileSync(new URL(d, src), 'utf8').includes('use:enhance'));
	expect(formulare.length).toBeGreaterThan(0);
	expect(formulare.filter((d) => /update\((?![^)]*refreshAll: false)/.test(readFileSync(new URL(d, src), 'utf8')))).toEqual([]);
});
