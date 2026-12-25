/**
 * Hält eine lange Liste, die beim Rollen nachkommt (lib/nachschub.ts, unten dran components/ListenEnde.svelte).
 * In der Initialisierung einer Seite anlegen.
 *
 * Kommt das erste Stück frisch, holt sie auch alles Weitere noch einmal, in einem Zug und genau so weit wie vorher. Und wer
 * von einer Zeile, mit „‹ …“ oder über die Leiste zurückkommt, findet sie so lang vor, wie sie war: Sonst gäbe es die Stelle
 * nicht mehr, an der man stand.
 */
import { navigating } from '$app/state';
import { anhaengen, zeigen, type Geladen, type Stueck, type Zeilenart } from './nachschub';
import { kehrt_zurueck } from './wo_war';

type Quelle<Z> = Zeilenart<Z> & {
	/** Welche Liste es ist, etwa die eines Geräts. */
	zu: () => string;
	/** Das erste Stück, aus den Daten der Seite. */
	erstes: () => Stueck<Z>;
	/** Das nächste ab `vor`. Mit `bis` alles bis dorthin, `null`: bis zum Ende. */
	holen: (vor: string, bis?: string | null) => Promise<Stueck<Z>>;
};

/** Kommt oft hintereinander etwas Neues, holt sie den Rest nicht jedes Mal. */
const ABSTAND_MS = 5000;

/** Was unten an einer Liste wissen will, ob noch etwas kommt. */
export type Nachkommend = { readonly mehr: boolean; readonly laedt: boolean; readonly runde: number; nachladen: () => Promise<void> };

/** Steht gleich wieder da, was man vorhin sah? Mit dem Finger vom Rand, mit „‹ …“ oder über die Leiste. */
export const kommt_zurueck = () => navigating.type === 'popstate' || kehrt_zurueck();

/** Was zuletzt geladen war, je Liste. */
const vorige = new Map<string, Geladen<unknown>>();

export class Nachschub<Z> implements Nachkommend {
	#quelle: Quelle<Z>;
	#geladen = $state.raw<Geladen<Z> | null>(null);
	#gleich: ReturnType<typeof setTimeout> | undefined;
	#aufgefrischt = 0;
	/** Steht die Seite noch? Was danach ankommt, will niemand mehr. */
	#da = true;
	/** Wartet gerade auf das nächste Stück. */
	laedt = $state(false);
	/** Zählt weiter, wenn unten noch einmal nachzusehen ist. */
	runde = $state(0);

	constructor(quelle: Quelle<Z>) {
		this.#quelle = quelle;
		if (kommt_zurueck()) this.#geladen = (vorige.get(quelle.zu()) as Geladen<Z> | undefined) ?? null;
		$effect(() => {
			const zu = quelle.zu();
			if (this.#passend) vorige.set(zu, this.#passend);
			else vorige.delete(zu);
		});
		$effect(() => this.#auffrischen());
		$effect(() => {
			this.#da = true;
			return () => {
				this.#da = false;
				clearTimeout(this.#gleich);
			};
		});
	}

	get #passend(): Geladen<Z> | null {
		return this.#geladen?.zu === this.#quelle.zu() ? this.#geladen : null;
	}
	get #stand(): Stueck<Z> {
		return zeigen(this.#quelle.erstes(), this.#passend, this.#quelle);
	}

	get zeilen(): Z[] {
		return this.#stand.zeilen;
	}
	/** Kommt noch etwas? */
	get mehr(): boolean {
		return this.#stand.weiter !== null;
	}

	/** Das nächste Stück, mit `null` gleich alles bis zum Ende. Klappt es nicht, gleich noch einmal, solange man unten steht. */
	nachladen = async (bis?: null) => {
		const [stand, geladen, zu] = [this.#stand, this.#geladen, this.#quelle.zu()];
		// Wird das Geladene gerade noch einmal geholt, bleibt es auch mit diesem Stück veraltet.
		const hinter = this.#passend?.hinter ?? this.#quelle.erstes().zeilen;
		if (this.laedt || stand.weiter === null) return;
		this.laedt = true;
		try {
			const x = await this.#quelle.holen(stand.weiter, bis);
			if (!this.#da) return;
			// Kam vorn inzwischen etwas dazu, passt es trotzdem: Es schließt an eine Stelle an, nicht an eine Seite.
			const davor = this.#geladen === geladen ? { ...stand, zu, hinter } : this.#passend;
			if (davor?.weiter === stand.weiter) this.#geladen = { ...davor, ...anhaengen(davor, x, this.#quelle) };
			this.runde++;
		} catch {
			clearTimeout(this.#gleich);
			if (this.#da) this.#gleich = setTimeout(() => this.runde++, 4000);
		} finally {
			this.laedt = false;
		}
	};

	/** Alles Weitere noch einmal, hinter dem frischen ersten Stück. Ohne Netz bleibt das Alte stehen, bis wieder etwas Frisches kommt. */
	#auffrischen(): (() => void) | void {
		const [alt, erstes] = [this.#passend, this.#quelle.erstes()];
		if (!alt || alt.hinter === erstes.zeilen) return;
		const ab = erstes.weiter;
		if (ab === null || (alt.weiter !== null && ab <= alt.weiter)) return void (this.#geladen = null);
		// Kam auf einmal mehr dazu, als vorn hineinpasst, fehlt etwas dazwischen: Dann sofort.
		const luecke = this.#quelle.stelle(alt.zeilen[0]) < ab;
		const uhr = setTimeout(
			async () => {
				this.#aufgefrischt = Date.now();
				const x = await this.#quelle.holen(ab, alt.weiter).catch(() => null);
				if (x && this.#da && this.#geladen === alt) this.#geladen = { zu: alt.zu, hinter: erstes.zeilen, ...anhaengen(erstes, x, this.#quelle) };
			},
			luecke ? 0 : Math.max(0, this.#aufgefrischt + ABSTAND_MS - Date.now())
		);
		return () => clearTimeout(uhr);
	}
}
