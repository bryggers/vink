<script lang="ts" module>
	/**
	 * Eine Listenzeile, die sich nach links oder rechts wischen lässt.
	 *
	 * `gestures.md` führt Wischen als Standardgeste mit der Bedeutung
	 * "Reveal actions and controls" – auf dem iPhone sucht der Daumen
	 * sie von selbst. Dieselbe Seite warnt davor, eine vertraute Geste
	 * für etwas Eigenes zu benutzen: Links (von rechts nach links)
	 * liegt deshalb Löschen, Erledigen oder Stummschalten, wie überall
	 * im System, rechts das Aufbauende.
	 *
	 * `accessibility.md > Offer alternatives to gestures`: "Make sure
	 * your UI's core functionality is accessible through more than one
	 * type of physical interaction." Die aufgedeckten Knöpfe sind
	 * deshalb echte Knöpfe im Tastaturlauf – wer hineintabbt, bekommt
	 * die Zeile aufgeschoben zu sehen, statt auf etwas Unsichtbares zu
	 * tippen.
	 *
	 * **Die beiden Seiten verhalten sich verschieden, und zwar mit
	 * Absicht.** Maßgeblich ist, dass der Name der Zeile lesbar bleibt
	 * – er sagt, was man da gerade löscht.
	 *
	 * - Nach links **schiebt sich die Fläche über** die Zeile. Rechts ist
	 *   ohnehin Platz. Verschöbe man stattdessen den Inhalt, wanderte der
	 *   Name nach links aus dem Bild, und zurück bliebe eine leere Fläche
	 *   neben einem farbigen Knopf.
	 * - Nach rechts **wandert die Zeile mit**, wie im System. Die
	 *   Fläche liegt links, genau dort, wo der Name steht – verdeckte
	 *   sie ihn, wäre dasselbe Problem spiegelverkehrt. Dass dabei der
	 *   rechte Rand kurz abgeschnitten wird, ist der kleinere Verlust.
	 *
	 * Weiter als die Knöpfe breit sind, geht es nur noch zäh, und der Knopf
	 * dehnt sich mit. Ab der Hälfte der Zeile springt er über die ganze Breite:
	 * Wer jetzt loslässt, löst ihn aus, wie in Mail. Zurückgezogen springt er
	 * wieder zurück. Den Finger führt lib/zug.ts, den Rest fährt lib/lauf.ts.
	 */
	export type Wischaktion = {
		beschriftung: string;
		/**
		 * Was die Vorlesestimme sagt. Auf dem Knopf steht "Löschen",
		 * gemeint ist aber "Chips löschen" – ohne das klingt eine Liste
		 * vorgelesen wie "Löschen, Löschen, Löschen".
		 */
		vorlesen?: string;
		/** Rot statt Akzent. */
		zerstoerend?: boolean;
		/** Eigene Hintergrundfarbe (CSS-Wert), Schrift bleibt weiß. Für Aktionen, die weder Akzent noch Löschen sind (Stumm in Indigo wie der Fokus-Modus von iOS). */
		farbe?: string;
		/** Kommt ein Versprechen zurück, bleibt die durchgewischte Zeile so lange gedeckt. */
		ausfuehren: () => unknown;
	};

	/**
	 * Nur eine Zeile steht offen. Ohne das bliebe unter dem Daumen eine
	 * Spur offener Zeilen zurück.
	 */
	let offene_zeile: (() => void) | null = null;
</script>

<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { feder, geht_weiter, gummiband, gummiband_tempo, gummiband_weg, type Feder } from '#lib/feder';
	import { spuerbar, tick } from '#lib/haptik';
	import { Lauf, type Teil } from '#lib/lauf';
	import { klick_schlucken, zug } from '#lib/zug';

	let {
		children,
		links = null,
		rechts = null,
		rechts_davor = null,
		doppelt = false
	}: {
		children: Snippet;
		links?: Wischaktion | null;
		rechts?: Wischaktion | null;
		/** Zweiter Knopf links neben `rechts`; Durchwischen löst weiter `rechts` aus. */
		rechts_davor?: Wischaktion | null;
		/** Dasselbe tut schon ein Knopf, der in der Zeile steht, für beide Seiten oder nur für diese. Dann ist der hier nur für den Finger: VoiceOver und Tab fänden sonst jeden zweimal. */
		doppelt?: boolean | 'links' | 'rechts';
	} = $props();

	/**
	 * Breite der aufgedeckten Fläche. Mehr als eine Trefffläche, damit
	 * "Auf die Liste" in eine Zeile passt.
	 */
	const BREITE = 112;
	/** Je Knopf, wenn zwei nebeneinander stehen. */
	const SCHMAL = 88;
	/** Etwas flinker als ein Blatt: Der Weg ist kurz. */
	const ZEILE: Feder = { antwort: 300, daempfung: 1 };
	/** So viele Pixel muss er wieder zurück, bis der Knopf zurückspringt. Sonst flatterte er an der Grenze. */
	const SPIEL = 12;
	/** So lange bleibt eine durchgewischte Zeile höchstens gedeckt. Verschwindet sie, dann aus dieser Lage. */
	const GEDECKT_MS = 350;
	const LAENGSTENS_MS = 1500;
	/** Der linke Rand gehört der Zurück-Geste. */
	const RAND = 20;

	let huelle: HTMLDivElement;
	let inhalt: HTMLDivElement;
	let flaeche_links: HTMLDivElement | undefined = $state();
	let flaeche_rechts: HTMLDivElement | undefined = $state();

	/** Welche Seite offen steht. Nur das weiß Svelte, die Bewegung selbst nicht. */
	let offen = $state<'links' | 'rechts' | null>(null);

	const breite_rechts = $derived(rechts_davor ? 2 * SCHMAL : BREITE);
	/** Ab hier löst Loslassen aus, als Anteil der Zeile. */
	const anteil_rechts = $derived(rechts_davor ? 0.65 : 0.5);

	/* --- Wie die Zeile bei einer Lage aussieht ------------------------------
	   Negativ: Die Fläche rechts ist so weit aufgedeckt. Positiv: Die Zeile ist
	   so weit nach rechts gewandert, links steht die andere Fläche.
	   Alles nur verschoben, nichts in seiner Größe geändert: Das kostet kein Layout. */
	let breite = 320;
	const lauf = new Lauf(() => {
		const teile: Teil[] = [{ knoten: inhalt, bild: (l) => ({ translate: `${l > 0 || !rechts ? l : 0}px` }) }];
		if (flaeche_links) {
			teile.push({ knoten: flaeche_links, bild: (l) => ({ translate: `calc(-100% + ${Math.max(0, l)}px)` }) });
			// Die Beschriftung bleibt in der Mitte des gedehnten Knopfs.
			teile.push({ knoten: flaeche_links.querySelector<HTMLElement>('span'), bild: (l) => ({ translate: `${-Math.max(0, l - BREITE) / 2}px` }) });
		}
		if (flaeche_rechts) {
			const [erster, zweiter] = flaeche_rechts.querySelectorAll<HTMLElement>('button');
			const auf = (l: number) => Math.max(0, -l);
			teile.push({ knoten: flaeche_rechts, bild: (l) => ({ translate: `calc(100% - ${auf(l)}px)` }) });
			if (!zweiter) teile.push({ knoten: erster?.querySelector('span'), bild: (l) => ({ translate: `${Math.max(0, auf(l) - BREITE) / 2}px` }) });
			else {
				// Beide teilen sich die Dehnung. Springt der zweite über die ganze Breite, schiebt er sich vor den ersten.
				const dehnbar = breite_rechts + gummiband(breite * anteil_rechts - breite_rechts, breite);
				const kante = (r: number) => {
					if (r <= breite_rechts) return SCHMAL;
					const mit = SCHMAL + (Math.min(r, dehnbar) - breite_rechts) / 2;
					return r <= dehnbar ? mit : mit * Math.max(0, 1 - (r - dehnbar) / Math.max(1, breite - dehnbar));
				};
				teile.push({ knoten: erster.querySelector('span'), bild: (l) => ({ translate: `${(kante(auf(l)) - SCHMAL) / 2}px` }) });
				teile.push({ knoten: zweiter, bild: (l) => ({ translate: `${kante(auf(l)) - SCHMAL}px` }) });
				teile.push({ knoten: zweiter.querySelector('span'), bild: (l) => ({ translate: `${Math.max(0, auf(l) - kante(auf(l)) - SCHMAL) / 2}px` }) });
			}
		}
		return teile;
	});

	function fahren(ziel: number, tempo?: number) {
		huelle.classList.add('bewegt');
		// Die Zeile kann inzwischen schon weg sein.
		void lauf.fahren(ziel, { feder: ZEILE, tempo }).then((da) => da && !gegriffen && huelle?.classList.remove('bewegt'));
	}

	function schliessen(tempo?: number) {
		offen = null;
		if (offene_zeile === zu) offene_zeile = null;
		fahren(0, tempo);
	}
	const zu = () => schliessen();

	function oeffnen(seite: 'links' | 'rechts', tempo?: number) {
		if (gesperrt) return;
		if (offene_zeile !== zu) offene_zeile?.();
		offene_zeile = zu;
		offen = seite;
		fahren(seite === 'links' ? BREITE : -breite_rechts, tempo);
	}

	/** Durchgewischt und unterwegs: Bis die Zeile geht oder die Antwort da ist, gilt hier kein Finger. */
	let gesperrt = false;

	const nur_finger = (seite: 'links' | 'rechts') => doppelt === true || doppelt === seite;

	/** Der Fokus liegt noch auf dem Knopf, der eben etwas auslöste. */
	let ausgeloest = false;
	/**
	 * Wer hineintabbt oder mit VoiceOver darauf kommt, sieht die Zeile aufgeschoben. Gibt ihn
	 * dagegen das Blatt zurück, das der Knopf geöffnet hat, klappte sie wieder auf: Dann
	 * bekommt ihn die Zeile selbst.
	 */
	function fokus_am_knopf(seite: 'links' | 'rechts') {
		if (!ausgeloest) return oeffnen(seite);
		ausgeloest = false;
		inhalt.querySelector<HTMLElement>('a[href], button, [tabindex]')?.focus({ preventScroll: true });
	}
	function fokus_weg() {
		if (offen) schliessen();
		if (!document.querySelector('dialog[open]')) ausgeloest = false;
	}

	/** Getippt: Die Zeile schließt sich. Durchgewischt: Sie bleibt gedeckt, bis sie verschwindet, und schließt sich erst, wenn sie stehen bleibt. */
	async function ausloesen(aktion: Wischaktion, gedeckt = false) {
		const davor = document.activeElement as HTMLElement | null;
		if (!gedeckt) schliessen();
		else {
			gesperrt = true;
			if (offene_zeile === zu) offene_zeile = null;
			offen = null;
		}
		// Auch wenn sie scheitert, darf die Zeile nicht gesperrt bleiben.
		const lang = (async () => aktion.ausfuehren())().catch((e) => console.error(e));
		// Liegt der Fokus auf dem Knopf hier, bleibt er: Geht die Zeile, rückt
		// die nächste nach (lib/fokus.ts), bleibt sie stehen, drückt man noch
		// einmal. Stand er im Eingabefeld, verdeckte die Tastatur das
		// „Rückgängig“. Hat die Aktion ihn selbst weitergereicht, bleibt er dort.
		if (davor && huelle?.contains(davor)) ausgeloest = true;
		else if (document.activeElement === davor) davor?.blur();
		if (!gedeckt) return;
		const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));
		await Promise.all([warte(GEDECKT_MS), Promise.race([lang, warte(LAENGSTENS_MS)])]);
		gesperrt = false;
		// Gleitet sie gerade hinaus (Svelte setzt sie dann auf `inert`), geht sie so.
		if (huelle?.isConnected && !huelle.closest('[inert]')) schliessen();
	}

	/* --- Der Finger ---------------------------------------------------------- */

	let gegriffen = false;
	/** Hat die Zeile mitten in der Bewegung angehalten. */
	let gehalten = false;
	/** Weit genug: Der Knopf ist über die ganze Breite gesprungen. */
	let durch = false;
	/** Wo der Finger beim Griff wäre, hätte er von der geschlossenen Zeile aus gezogen. */
	let von = 0;
	/** Springt der Knopf zurück, fehlt der Zeile dieses Stück zum Finger. Es schwindet wie eine Feder, auch wenn der weiterzieht. */
	let rest = 0;
	let rest_ab = 0;

	const grenze = (l: number) => (l > 0 ? (links ? BREITE : 0) : rechts ? breite_rechts : 0);
	/** Bis zur Breite der Knöpfe folgt sie dem Finger, danach und ohne Aktion auf dieser Seite nur noch zäh. */
	function lage_bei(w: number): number {
		const g = grenze(w);
		return Math.abs(w) <= g ? w : Math.sign(w) * g + gummiband(w - Math.sign(w) * g, breite);
	}
	function finger_bei(l: number): number {
		const g = grenze(l);
		return Math.abs(l) <= g ? l : Math.sign(l) * g + gummiband_weg(l - Math.sign(l) * g, breite);
	}

	function aufgesetzt(e: PointerEvent) {
		if ((!links && !rechts) || gesperrt || (e.pointerType === 'touch' && e.clientX < RAND)) return null;
		gehalten = lauf.faehrt;
		if (gehalten) lauf.halt();
		return {};
	}

	function greift() {
		gegriffen = true;
		if (offene_zeile !== zu) offene_zeile?.();
		breite = huelle.offsetWidth;
		durch = false;
		rest = 0;
		von = finger_bei(lauf.lage);
		huelle.classList.add('bewegt');
	}

	function bewegt(weg: number) {
		const w = von + weg;
		const aktion = w > 0 ? links : rechts;
		const ab = breite * (w > 0 ? 0.5 : anteil_rechts);
		const war = durch;
		durch = !!aktion && Math.abs(w) >= (war ? ab - SPIEL : ab);
		if (durch) {
			if (war) return;
			tick();
			return void lauf.fahren(Math.sign(w) * breite, { feder: ZEILE });
		}
		const ziel = lage_bei(w);
		if (war) {
			rest = lauf.halt().lage - ziel;
			rest_ab = performance.now();
		}
		const noch = rest ? feder(ZEILE, rest, 0, 0, performance.now() - rest_ab) : { lage: 0, tempo: 0 };
		if (Math.abs(noch.lage) < 0.5) rest = noch.lage = 0;
		lauf.setzen(ziel + noch.lage);
		// Hält der Finger jetzt still, holt sie ihn trotzdem ein.
		if (rest) void lauf.fahren(ziel, { feder: ZEILE, tempo: noch.tempo });
	}

	function los(weg: number, tempo: number) {
		gegriffen = false;
		const w = von + weg;
		const seite = w > 0 ? 1 : -1;
		const aktion = w > 0 ? links : rechts;
		const g = grenze(w);
		const weiter = !!aktion && geht_weiter(Math.abs(w), tempo * seite, g / 2);
		// Gedehnt war die Zeile langsamer als der Finger.
		const v = Math.abs(w) > g ? gummiband_tempo(w - seite * g, tempo, breite) : tempo;
		if (weiter && durch) void ausloesen(aktion, true);
		else if (weiter) oeffnen(w > 0 ? 'links' : 'rechts', v);
		else schliessen(v);
	}

	/** Kein Zug, oder abgebrochen: etwa die Zurück-Geste, ein Anruf, oder ein langer Druck hat ein Kontextmenü geöffnet. Nichts löst aus. */
	function nichts(getippt: boolean) {
		const war = gegriffen;
		gegriffen = false;
		if (war || (gehalten && !offen)) schliessen();
		else if (gehalten) oeffnen(offen!);
		// Der Tipp hat die Zeile angehalten und meint nicht, was darunter liegt.
		if (gehalten && getippt && !offen) klick_schlucken();
	}

	onMount(() => zug(huelle, { achse: 'x', abbrechbar: true, aufgesetzt, unserer: () => true, greift, bewegt, los, nichts }, { knoten: huelle }));

	/**
	 * Ein Tipp irgendwo sonst schließt die offene Zeile – wie im
	 * System. Ohne das bliebe sie stehen, bis man sie selbst antippt,
	 * und ein roter Knopf, der liegen bleibt, ist einer zu viel.
	 */
	$effect(() => {
		if (!offen) return;

		const daneben = (e: PointerEvent) => {
			if (!huelle.contains(e.target as Node)) schliessen();
		};
		// Scrollen schließt ebenfalls: Die Zeile wandert sonst mit
		// aufgedecktem Knopf aus dem Bild.
		window.addEventListener('pointerdown', daneben, true);
		// WebKit rollt den fokussierten Knopf bisweilen erst nach dem ersten Bild ins Sichtfeld.
		// Bei einem Fingerzug zählt dagegen gleich die erste Bewegung der Seite.
		const beobachten = () => window.addEventListener('scroll', zu, { passive: true });
		let ab: number | undefined;
		if (huelle.contains(document.activeElement)) ab = requestAnimationFrame(() => (ab = requestAnimationFrame(beobachten)));
		else beobachten();

		return () => {
			window.removeEventListener('pointerdown', daneben, true);
			if (ab !== undefined) cancelAnimationFrame(ab);
			window.removeEventListener('scroll', zu);
		};
	});
	$effect(() => () => {
		if (offene_zeile === zu) offene_zeile = null;
	});

	/** Steht die Zeile offen, schließt der erste Tipp auf ihren Inhalt sie nur. */
	function tipp_abfangen(e: MouseEvent) {
		if (!offen && !gesperrt) return;
		e.preventDefault();
		e.stopPropagation();
		if (offen) schliessen();
	}
</script>

{#snippet knopf(a: Wischaktion, seite: 'links' | 'rechts')}
	<button
		type="button"
		class="aktion"
		class:zerstoerend={a.zerstoerend}
		class:eigen={Boolean(a.farbe)}
		style:--aktion-farbe={a.farbe}
		aria-label={a.vorlesen ?? a.beschriftung}
		tabindex={nur_finger(seite) ? -1 : undefined}
		use:spuerbar
		onmousedown={(e) => nur_finger(seite) && e.preventDefault()}
		onclick={() => gesperrt || void ausloesen(a)}
		onfocus={() => fokus_am_knopf(seite)}
		onblur={fokus_weg}
	>
		<span>{a.beschriftung}</span>
	</button>
{/snippet}

<div class="huelle" bind:this={huelle}>
	<!--
		Die Prüfung verlangt bei Klicks eine ARIA-Rolle. Hier ist keine
		richtig: Dieses Feld ist nichts, was man bedient, es trägt nur die
		Geste. Bedient werden die Knöpfe darin und die aufgedeckten Knöpfe
		daneben – beide sind echte Knöpfe mit Beschriftung.
	-->
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class="inhalt" bind:this={inhalt} onclickcapture={tipp_abfangen}>
		{@render children()}
	</div>

	<!-- Nach dem Inhalt: So hört man erst, worum es geht, und dann, was sich damit tun lässt. Was oben liegt, regelt `z-index`. -->
	{#if links}
		<div class="flaeche links" aria-hidden={nur_finger('links') ? 'true' : undefined} bind:this={flaeche_links}>{@render knopf(links, 'links')}</div>
	{/if}

	{#if rechts}
		<div class="flaeche rechts" class:zwei={Boolean(rechts_davor)} aria-hidden={nur_finger('rechts') ? 'true' : undefined} bind:this={flaeche_rechts}>
			{#if rechts_davor}{@render knopf(rechts_davor, 'rechts')}{/if}
			{@render knopf(rechts, 'rechts')}
		</div>
	{/if}
</div>

<style>
	.huelle {
		position: relative;
		overflow: hidden;
		/* Der Tastaturfokus rollte sonst den Knopf ins Bild, statt dass er sich hereinschiebt. */
		overflow: clip;
		/* Senkrecht scrollt die Seite, waagerecht wischen wir selbst. */
		touch-action: pan-y pinch-zoom;
	}

	/*
	 * So breit wie die Zeile und um so viel hereingeschoben, wie aufgedeckt
	 * ist. Die Knöpfe hängen an der Kante, die zuerst kommt.
	 *
	 * Die Stapelung macht den Unterschied zwischen den beiden Seiten:
	 * Die Fläche rechts liegt über der Zeile und verdeckt sie, die
	 * links kommt zum Vorschein, weil die Zeile wegwandert.
	 */
	.flaeche {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: stretch;
	}

	.links {
		translate: -100%;
		justify-content: flex-end;
		z-index: 0;
	}

	.rechts {
		translate: 100%;
		justify-content: flex-start;
		z-index: 2;
	}

	.aktion {
		position: relative;
		/* Eigene Ebene: Schiebt sich der zweite Knopf vor den ersten, deckt er auch dessen Beschriftung. */
		isolation: isolate;
		flex: 0 0 auto;
		width: 112px;
		border: none;
		background: var(--akzent);
		color: var(--text-auf-akzent);
		/* Dieselbe feste Breite bei großer Schrift: „Löschen“ muss ganz auf den Knopf passen. */
		font-size: min(var(--unterzeile), 20px);
		overflow-wrap: anywhere;
		font-weight: 500;
		cursor: pointer;
		padding: 0 var(--raum-2);
	}

	/* Weiter gezogen dehnt sich der Knopf: Seine Farbe reicht bis an den Rand der Zeile. Einen Pixel überlappt sie, sonst sähe man die Naht. */
	.aktion::after {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: calc(100% - 1px);
		width: 100vw;
		background: inherit;
	}

	.links .aktion::after {
		left: auto;
		right: calc(100% - 1px);
	}

	.aktion span {
		display: block;
		position: relative;
		z-index: 1;
	}

	.zwei .aktion {
		width: 88px;
	}

	.aktion.eigen {
		background: var(--aktion-farbe);
		color: #ffffff;
	}

	.aktion.zerstoerend {
		background: var(--zerstoerend);
		color: #ffffff;
	}

	.inhalt {
		position: relative;
		z-index: 1;
		background: var(--flaeche);
	}

	/* Eigene Ebenen nur, solange sich etwas bewegt: Eine lange Liste hätte sonst Hunderte. */
	.huelle:global(.bewegt) > .inhalt,
	.huelle:global(.bewegt) > .flaeche {
		will-change: transform;
	}
</style>
