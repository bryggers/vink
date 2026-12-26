/**
 * Wer auf wen wartet. Durch diese Reihen gehen Alarme, deshalb steht nur
 * hintereinander, was in der richtigen Folge geschehen muss.
 */

/** Eins nach dem anderen, je Stichwort. Was keines gemeinsam hat, läuft nebeneinander. */
export function reihen() {
	const letzter = new Map<string, Promise<unknown>>();
	return {
		dran<T>(stichworte: string[], tun: () => Promise<T>): Promise<T> {
			const p = Promise.all(stichworte.map((s) => letzter.get(s))).then(tun);
			const vorbei = p.catch(() => undefined).then(() => {
				for (const s of stichworte) if (letzter.get(s) === vorbei) letzter.delete(s);
			});
			for (const s of stichworte) letzter.set(s, vorbei);
			return p;
		},
		/** Löst sich ein, wenn niemand mehr ansteht. */
		async leer() {
			while (letzter.size > 0) await Promise.all(letzter.values());
		}
	};
}

/** Eins nach dem anderen. */
export function reihe() {
	const { dran } = reihen();
	return <T>(tun: () => Promise<T>): Promise<T> => dran([''], tun);
}

/**
 * `spaeter`: Es ging gerade nicht. `schweigt`: Es kam gar keine Antwort. `nein`: Das nimmt
 * die Gegenstelle so nie an. `entfaellt`: Das braucht dort niemand mehr. `leer`: Davon ist
 * nichts mehr übrig. `ruht`: Gerade will es dort niemand hören, vielleicht aber später.
 */
export type Ausgang = 'ja' | 'nein' | 'spaeter' | 'schweigt' | 'entfaellt' | 'leer' | 'ruht';

/** Etwas, das an ein Gerät oder den Ersatzweg soll. */
export type Posten = {
	eilt: boolean;
	/** Unter derselben Marke bleibt die Reihenfolge, auch wenn das Spätere eilt. */
	marke?: string;
	/**
	 * `spaet`: Es ging schon einmal nicht, und niemand wartet mehr darauf. `noch_noetig`: Steht jetzt
	 * weniger darin als beim Anstellen, sagt es ein Neueres vielleicht schon ganz.
	 */
	tun: (spaet: boolean, noch_noetig: () => boolean) => Promise<Ausgang>;
	/** Es ist da, gleich oder erst später. */
	angekommen?: () => void;
};

export type Platz = {
	/** Wie es ausging, sobald es jemand weiß. Schweigt die Gegenstelle, auch ohne eigenen Versuch. */
	ausgang: Promise<Ausgang>;
	/** Ging es nicht: Bleibt es liegen, bis es geht, oder kam es auf einem anderen Weg an? Auch dann bleibt es, wenn davor noch etwas liegt, hinter das es gehört, oder wenn es hier etwas verdrängt hat, das noch fehlt. */
	behalten: (ja: boolean) => void;
};

/** So lange lässt eine Schlange die Gegenstelle in Ruhe, nach jedem vergeblichen Anlauf länger. Kommt etwas Neues, ist das ein Versuch außer der Reihe und verlängert sie nicht. */
const PAUSEN_MS = [5_000, 15_000, 45_000, 120_000];
/** Mehr bleibt nicht liegen. */
const HOECHSTENS = 50;

/**
 * Was an ein Gerät oder den Ersatzweg geht, eins nach dem anderen, Eiliges zuerst.
 * Geht es gerade nicht, sind das zwei verschiedene Fragen:
 *
 * - **Wer meldet, erfährt es sofort.** Geht es zweimal hintereinander nicht, wartet
 *   niemand mehr darauf, und alle nehmen einen anderen Weg. Zehn Alarme warten so nicht
 *   zehnmal. Einmal kann Zufall sein.
 * - **Die Gegenstelle behält, was ihr fehlt**, sobald feststeht, dass es ihr sonst
 *   niemand bringt (`behalten`). Es bleibt an seinem Platz, und die Schlange versucht es
 *   wieder, mit wachsenden Pausen oder sobald etwas Neues ansteht.
 *
 * Was gerade niemand hören will, `ruht`: Es hält nichts auf, was danach kommt, und die
 * Schlange fragt erst wieder, wenn jemand sie weckt.
 *
 * `ersetzt`: Kommt das Neue, braucht dort niemand mehr das Alte, das liegen blieb.
 * `enthaelt`: Ist das eine da, ist es auch das andere, ohne eigenen Versuch.
 * `folgt`: Das Neue gehört hinter das Alte, wie „Behoben“ hinter seinen Alarm. Kommt das
 * eine dort noch an, muss es auch das andere.
 */
export function schlange<T extends Posten>({ ersetzt = () => false, enthaelt = () => false, folgt = () => false }: { ersetzt?: (neu: T, alt: T) => boolean; enthaelt?: (eines: T, anderes: T) => boolean; folgt?: (neu: T, alt: T) => boolean } = {}) {
	type Stelle = { x: T; nr: number; eilt: boolean; loesen: (a: Ausgang) => void; gesagt: boolean; behalten: boolean | undefined; ruht: boolean; /** Was es ersetzt hat, auch über andere. */ statt: Stelle[] };
	let wartet: Stelle[] = [];
	/** Eiliges zuerst, sonst der Reihe nach. */
	const ordnen = () => void wartet.sort((a, b) => Number(b.eilt) - Number(a.eilt) || a.nr - b.nr);
	let nr = 0;
	let laeuft = false;
	/** Womit sie es in diesem Moment versucht. */
	let gerade: Stelle | undefined;
	/** So oft ging es zuletzt hintereinander nicht. */
	let vergeblich = 0;
	let pausen = 0;
	let uhr: NodeJS.Timeout | undefined;

	const liegt = (s: Stelle) => s.gesagt && s.behalten === true;
	/** Wovon noch offen ist, ob es auf einem anderen Weg ankam, das wartet so lange. */
	const dran = (s: Stelle) => !s.gesagt || (liegt(s) && !s.ruht);
	const weg = (s: Stelle) => void (wartet = wartet.filter((t) => t !== s));
	/** Was hier noch liegt und wohinter das gehört. */
	const vor = (s: Stelle) => wartet.filter((t) => t.nr < s.nr && liegt(t) && folgt(s.x, t.x));
	function sagen(s: Stelle, a: Ausgang) {
		s.gesagt = true;
		s.loesen(a);
		if (s.behalten === false) weg(s);
	}

	/** `s` spricht jetzt auch für `t` und merkt es sich. Genau dasselbe noch einmal, wie es der Takt schickt, muss sich niemand merken. */
	function uebernehmen(s: Stelle, t: Stelle) {
		weg(t);
		const gleich = enthaelt(s.x, t.x) && enthaelt(t.x, s.x);
		s.statt = [...s.statt, ...(gleich ? [] : [t]), ...t.statt].slice(0, HOECHSTENS);
		t.statt = [];
	}

	/** Was liegen blieb und dort niemand mehr braucht. Was gerade unterwegs ist, erst danach, außer es fragt selbst (`auch`). Ist es zu viel, fällt zuerst das am wenigsten Eilige weg, davon das Älteste, und mit einem „Behoben“ auch sein Alarm. */
	function aussortieren(auch?: Stelle) {
		for (const s of wartet.filter((s) => liegt(s) && (s !== gerade || s === auch))) {
			const neuer = wartet.find((t) => t.nr > s.nr && ersetzt(t.x, s.x));
			if (neuer) uebernehmen(neuer, s);
		}
		for (let l = wartet.filter(liegt); l.length > HOECHSTENS; l = wartet.filter(liegt)) {
			const s = l.find((s) => !s.x.eilt) ?? l[0];
			for (const t of [...vor(s), s]) weg(t);
		}
	}

	function pausieren() {
		if (laeuft || uhr || !wartet.some(dran)) return;
		// Vink soll sich beenden können, ohne darauf zu warten.
		uhr = setTimeout(() => (pausen++, void abarbeiten()), PAUSEN_MS[Math.min(pausen, PAUSEN_MS.length - 1)]).unref();
	}

	async function abarbeiten() {
		clearTimeout(uhr);
		uhr = undefined;
		laeuft = true;
		for (;;) {
			const s = (gerade = wartet.find(dran));
			if (!s) break;
			const a = await s.x.tun(s.gesagt, () => (aussortieren(s), wartet.includes(s))).catch((): Ausgang => 'spaeter');
			gerade = undefined;
			if (a === 'spaeter' || a === 'schweigt') {
				sagen(s, a);
				if (++vergeblich > 1) for (const t of wartet.filter((t) => !t.gesagt)) sagen(t, a);
				aussortieren();
				// Wartet niemand mehr auf Nachricht, hat es bis nach der Pause Zeit.
				if (wartet.every((t) => t.gesagt)) break;
				continue;
			}
			if (a === 'ruht') {
				s.ruht = true;
				sagen(s, a);
				// Was es schon sagt, kommt danach nicht noch einmal eigens.
				for (const t of wartet.filter((t) => t !== s && liegt(t) && enthaelt(s.x, t.x))) uebernehmen(s, t);
				continue;
			}
			if (a !== 'entfaellt' && a !== 'leer') vergeblich = pausen = 0;
			const fertig = [s, ...wartet.filter((t) => a === 'ja' && t !== s && enthaelt(s.x, t.x))];
			for (const t of fertig) {
				weg(t);
				if (a === 'ja') t.x.angekommen?.();
				sagen(t, a);
			}
			// Was sie ersetzt hatten und jetzt doch nicht darin steht, gilt wieder, wie es auch ausging.
			for (const t of fertig.flatMap((t) => t.statt).filter(liegt)) if (a === 'leer' || !(ersetzt(s.x, t.x) || enthaelt(s.x, t.x))) wartet.push(Object.assign(t, { ruht: false }));
			ordnen();
			aussortieren();
		}
		laeuft = false;
		pausieren();
	}

	return {
		/** Steht hier noch etwas an? Was ruht, zählt nicht: Es hält niemanden auf. */
		besetzt: () => laeuft || wartet.some((s) => !s.ruht),
		/** `behalten`, wenn schon feststeht, was geschieht, falls es nicht geht. */
		anstellen(x: T, behalten?: boolean): Platz {
			let loesen = (_: Ausgang) => {};
			const ausgang = new Promise<Ausgang>((f) => (loesen = f));
			const s: Stelle = { x, nr: ++nr, eilt: x.eilt, loesen, gesagt: false, behalten, ruht: false, statt: [] };
			// Zuerst kommt, was zur selben Marke davor steht, auch wenn es ruhte oder nicht so eilt: Sonst nähme ein „Behoben“ von vorhin den neuen Alarm wieder weg.
			for (const t of wartet.filter((t) => x.marke !== undefined && t.x.marke === x.marke)) [t.eilt, t.ruht] = [t.eilt || x.eilt, false];
			wartet.push(s);
			ordnen();
			aussortieren();
			if (!laeuft) void abarbeiten();
			return {
				ausgang,
				behalten(ja) {
					s.behalten = ja || vor(s).length > 0 || s.statt.some((t) => !enthaelt(s.x, t.x));
					if (!s.gesagt || !wartet.includes(s)) return;
					if (!s.behalten) return weg(s);
					aussortieren();
					pausieren();
				}
			};
		},
		/** Legt etwas dazu, worauf niemand wartet und was erst einmal ruht: einen Rest dessen, was gerade dran ist, an dessen Platz. */
		nachlegen(x: T) {
			wartet.push({ x, nr: gerade?.nr ?? ++nr, eilt: x.eilt, loesen: () => {}, gesagt: true, behalten: true, ruht: true, statt: [] });
			ordnen();
		},
		/** Vielleicht will jetzt jemand hören, was ruht. Steht gerade eine Pause an, fragt die Schlange danach. */
		wecken() {
			for (const s of wartet) s.ruht = false;
			if (!laeuft && !uhr && wartet.some(dran)) void abarbeiten();
		},
		/** Dahinter wartet etwas Eiliges: Dann eilt auch das hier. */
		vorlassen(welche: (x: T) => boolean) {
			for (const s of wartet) s.eilt ||= welche(s.x);
			ordnen();
		},
		/** Es ist vorbei: Niemand wartet mehr, und nichts wird mehr versucht. */
		aufloesen() {
			clearTimeout(uhr);
			for (const s of wartet) s.loesen('entfaellt'), (s.statt = []);
			wartet = [];
		}
	};
}
