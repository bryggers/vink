<script lang="ts" module>
	/**
	 * Eine Listenzeile, die sich nach links oder rechts wischen laesst.
	 * `farbe` ist für Aktionen, die weder Akzent noch Löschen sind (Stumm
	 * in Indigo wie der Fokus-Modus von iOS).
	 *
	 * `gestures.md` fuehrt Wischen als Standardgeste mit der Bedeutung
	 * "Reveal actions and controls" – auf dem iPhone sucht der Daumen
	 * sie von selbst. Dieselbe Seite warnt davor, eine vertraute Geste
	 * fuer etwas Eigenes zu benutzen: Links (von rechts nach links)
	 * liegt deshalb Loeschen oder Stummschalten, wie ueberall im System,
	 * rechts das Aufbauende (Verlaengern).
	 *
	 * `accessibility.md > Offer alternatives to gestures`: "Make sure
	 * your UI's core functionality is accessible through more than one
	 * type of physical interaction." Die aufgedeckten Knoepfe sind
	 * deshalb echte Knoepfe im Tastaturlauf – wer hineintabbt, bekommt
	 * die Zeile aufgeschoben zu sehen, statt auf etwas Unsichtbares zu
	 * tippen.
	 *
	 * **Die beiden Seiten verhalten sich verschieden, und zwar mit
	 * Absicht.** Massgeblich ist, dass der Name der Zeile lesbar bleibt
	 * – er sagt, was man da gerade loescht.
	 *
	 * - Nach links (Loeschen) **schiebt sich die Flaeche ueber** die
	 *   Zeile. Rechts ist ohnehin Platz. Verschoebe man stattdessen den
	 *   Inhalt, wanderte der Name nach links aus dem Bild, und zurueck
	 *   bliebe eine leere Flaeche neben einem farbigen Knopf.
	 * - Nach rechts **wandert die Zeile mit**, wie im System. Die
	 *   Flaeche liegt links, genau dort, wo der Name steht – verdeckte
	 *   sie ihn, waere dasselbe Problem spiegelverkehrt. Dass dabei der
	 *   rechte Rand kurz abgeschnitten wird, ist der kleinere Verlust.
	 */
	export type Wischaktion = {
		beschriftung: string;
		/**
		 * Was die Vorlesestimme sagt. Auf dem Knopf steht "Löschen",
		 * gemeint ist aber "Chips löschen" – ohne das klingt eine Liste
		 * vorgelesen wie "Löschen, Löschen, Löschen".
		 */
		vorlesen?: string;
		/** Rot statt Akzent, und ein laengerer Weg bis zum Ausloesen. */
		zerstoerend?: boolean;
		/** Eigene Hintergrundfarbe (CSS-Wert), Schrift bleibt weiß. */
		farbe?: string;
		ausfuehren: () => void;
	};

	/**
	 * Nur eine Zeile steht offen. Ohne das bliebe im Vorrat unter dem
	 * Daumen eine Spur offener Zeilen zurueck.
	 */
	let offene_zeile: (() => void) | null = null;
</script>

<script lang="ts">
	import { tick } from '#lib/haptik';
	import type { Snippet } from 'svelte';

	let {
		children,
		links = null,
		rechts = null
	}: { children: Snippet; links?: Wischaktion | null; rechts?: Wischaktion | null } = $props();

	/**
	 * Breite der aufgedeckten Flaeche. Mehr als eine Treffflaeche, damit
	 * "Auf die Liste" in eine Zeile passt.
	 */
	const BREITE = 112;
	/** Ab hier bleibt die Zeile offen stehen, statt zurueckzuschnappen. */
	const SCHWELLE = 36;

	let versatz = $state(0);
	let zieht = $state(false);
	let huelle: HTMLDivElement | undefined = $state();

	let start_x = 0;
	let start_y = 0;
	let grund = 0;
	/** Der Finger, der hier wischt. Ein zweiter woanders zählt nicht. */
	let zeiger: number | null = null;
	let richtung: 'unklar' | 'quer' | 'laengs' = 'unklar';
	/** Verhindert, dass das Loslassen nach einem Wischen als Tipp gilt. */
	let gewischt = false;

	function schliessen() {
		versatz = 0;
		if (offene_zeile === schliessen) offene_zeile = null;
	}

	function oeffnen(seite: 'links' | 'rechts') {
		if (offene_zeile && offene_zeile !== schliessen) offene_zeile();
		offene_zeile = schliessen;
		versatz = seite === 'links' ? BREITE : -BREITE;
	}

	function ausloesen(aktion: Wischaktion) {
		tick();
		schliessen();
		aktion.ausfuehren();
	}

	/** Weiter als bis zur vollen Zeilenbreite geht es nicht. */
	function begrenzen(wert: number): number {
		const breite = huelle?.offsetWidth ?? 320;
		if (wert > 0) return links ? Math.min(wert, breite) : 0;
		if (wert < 0) return rechts ? Math.max(wert, -breite) : 0;
		return 0;
	}

	/**
	 * Bewegung und Loslassen haengen am Fenster, nicht an der Zeile.
	 *
	 * Am Element hat es nicht gereicht: Verlaesst der Zeiger die Zeile –
	 * oder kommt das Loslassen aus einer anderen Ecke –, blieb die
	 * Zeile im Ziehzustand stehen, halb offen und ohne Knopf. Am Fenster
	 * geht kein Loslassen verloren, auch nicht, wenn der Finger ueber
	 * den Rand hinauswandert.
	 */
	function beginnen(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		zeiger = e.pointerId;
		start_x = e.clientX;
		start_y = e.clientY;
		grund = versatz;
		richtung = 'unklar';
		gewischt = false;

		window.addEventListener('pointermove', bewegen);
		window.addEventListener('pointerup', beenden);
		window.addEventListener('pointercancel', abbrechen);
	}

	function loesen() {
		window.removeEventListener('pointermove', bewegen);
		window.removeEventListener('pointerup', beenden);
		window.removeEventListener('pointercancel', abbrechen);
	}

	function bewegen(e: PointerEvent) {
		if (e.pointerId !== zeiger) return;
		// Ein langer Druck hat das Kontextmenü geöffnet (lib/druck.ts). Ab da gehört der Finger dem Menü.
		if (document.querySelector('dialog[open]')) return abbrechen(e);
		if (richtung === 'laengs') return;
		const dx = e.clientX - start_x;
		const dy = e.clientY - start_y;

		// Erst ab zehn Pixeln entscheiden, wohin die Bewegung gehoert.
		// Entschiede es sofort, waere jedes Scrollen ein halbes Wischen.
		if (richtung === 'unklar') {
			if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
				richtung = 'laengs';
				return;
			}
			if (Math.abs(dx) < 10) return;
			richtung = 'quer';
			zieht = true;
			gewischt = true;
		}

		versatz = begrenzen(grund + dx);
	}

	// Verschwindet die Zeile unter dem Finger, darf das Loslassen nichts mehr auslösen.
	$effect(() => loesen);

	/** Das System hat die Geste übernommen, etwa die Zurück-Geste oder ein Anruf. Losgelassen hat niemand, also löst auch nichts aus. */
	function abbrechen(e: PointerEvent) {
		if (e.pointerId !== zeiger) return;
		loesen();
		richtung = 'unklar';
		if (!zieht) return;
		zieht = false;
		schliessen();
	}

	function beenden(e: PointerEvent) {
		if (e.pointerId !== zeiger) return;
		// Die Zeile gleitet gerade hinaus (Svelte setzt sie dann auf `inert`): Es gibt sie schon nicht mehr.
		if (huelle?.closest('[inert]')) return abbrechen(e);
		loesen();
		if (richtung !== 'quer') {
			richtung = 'unklar';
			return;
		}
		zieht = false;
		richtung = 'unklar';

		const breite = huelle?.offsetWidth ?? 320;
		const weit = Math.abs(versatz) >= breite * 0.5;
		const aktion = versatz > 0 ? links : rechts;

		// Durchgewischt loest sofort aus – wie in Mail. Ein kurzer Weg
		// deckt nur auf und wartet auf den Tipp.
		if (weit && aktion) {
			ausloesen(aktion);
		} else if (Math.abs(versatz) >= SCHWELLE && aktion) {
			oeffnen(versatz > 0 ? 'links' : 'rechts');
		} else {
			schliessen();
		}
	}

	/**
	 * Ein Tipp irgendwo sonst schliesst die offene Zeile – wie im
	 * System. Ohne das bliebe sie stehen, bis man sie selbst antippt,
	 * und ein roter Knopf, der liegen bleibt, ist einer zu viel.
	 */
	$effect(() => {
		if (versatz === 0) return;

		const daneben = (e: PointerEvent) => {
			if (!huelle?.contains(e.target as Node)) schliessen();
		};
		// Scrollen schliesst ebenfalls: Die Zeile wandert sonst mit
		// aufgedecktem Knopf aus dem Bild.
		window.addEventListener('pointerdown', daneben, true);
		window.addEventListener('scroll', schliessen, { passive: true });

		return () => {
			window.removeEventListener('pointerdown', daneben, true);
			window.removeEventListener('scroll', schliessen);
		};
	});

	/**
	 * Nach einem Wischen darf der Tipp nicht mehr durchkommen – sonst
	 * haette man in der Einkaufsliste nebenbei etwas abgehakt. Steht die
	 * Zeile offen, schliesst der erste Tipp sie nur.
	 */
	function tipp_abfangen(e: MouseEvent) {
		if (gewischt) {
			e.preventDefault();
			e.stopPropagation();
			gewischt = false;
			return;
		}
		if (versatz !== 0) {
			e.preventDefault();
			e.stopPropagation();
			schliessen();
		}
	}
</script>

<div class="huelle" bind:this={huelle}>
	{#if links}
		<div class="flaeche links" class:zieht style="width: {Math.max(0, versatz)}px">
			<button
				type="button"
				class="aktion"
				class:zerstoerend={links.zerstoerend}
				class:eigen={Boolean(links.farbe)}
				style:--aktion-farbe={links.farbe}
				aria-label={links.vorlesen ?? links.beschriftung}
				onclick={() => ausloesen(links)}
				onfocus={() => oeffnen('links')}
				onblur={schliessen}
			>
				{links.beschriftung}
			</button>
		</div>
	{/if}

	{#if rechts}
		<div class="flaeche rechts" class:zieht style="width: {Math.max(0, -versatz)}px">
			<button
				type="button"
				class="aktion"
				class:zerstoerend={rechts.zerstoerend}
				class:eigen={Boolean(rechts.farbe)}
				style:--aktion-farbe={rechts.farbe}
				aria-label={rechts.vorlesen ?? rechts.beschriftung}
				onclick={() => ausloesen(rechts)}
				onfocus={() => oeffnen('rechts')}
				onblur={schliessen}
			>
				{rechts.beschriftung}
			</button>
		</div>
	{/if}

	<!--
		Der Inhalt liegt obenauf und wird verschoben. Die Zeile selbst
		bleibt bedienbar wie vorher.

		Die Prüfung verlangt bei Zeigerereignissen eine ARIA-Rolle. Hier
		ist keine richtig: Dieses Feld ist nichts, was man bedient, es
		trägt nur die Geste. Bedient werden die Knöpfe darin und die
		aufgedeckten Knöpfe daneben – beide sind echte Knöpfe mit
		Beschriftung. Eine erfundene Rolle würde der Vorlesestimme ein
		Element ankündigen, das es für sie gar nicht gibt.
	-->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="inhalt"
		class:zieht
		style="transform: translateX({Math.max(0, versatz)}px)"
		onpointerdown={beginnen}
		onclickcapture={tipp_abfangen}
	>
		{@render children()}
	</div>
</div>

<style>
	.huelle {
		position: relative;
		overflow: hidden;
	}

	.flaeche {
		position: absolute;
		top: 0;
		bottom: 0;
		display: flex;
		align-items: stretch;
		/* Der Knopf hat seine feste Breite und wird hier beschnitten:
		   So schiebt er sich von der Kante herein, statt zu wachsen. */
		overflow: hidden;
		transition: width 0.22s cubic-bezier(0.22, 1, 0.36, 1);
	}

	/* Unter dem Finger folgt die Flaeche ohne Verzoegerung. */
	.flaeche.zieht {
		transition: none;
	}

	/*
	 * Die Stapelung macht den Unterschied zwischen den beiden Seiten:
	 * Die Flaeche rechts liegt ueber der Zeile und verdeckt sie, die
	 * links liegt darunter und kommt zum Vorschein, weil die Zeile
	 * wegwandert.
	 */
	.links {
		left: 0;
		justify-content: flex-start;
		z-index: 0;
	}

	.rechts {
		right: 0;
		justify-content: flex-end;
		z-index: 2;
	}

	.aktion {
		flex: 0 0 auto;
		width: 112px;
		border: none;
		background: var(--akzent);
		color: var(--text-auf-akzent);
		font-size: var(--unterzeile);
		font-weight: 500;
		cursor: pointer;
		padding: 0 var(--raum-2);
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
		/* Senkrecht scrollt die Seite, waagerecht wischen wir selbst. */
		touch-action: pan-y;
		transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
	}

	.inhalt.zieht {
		transition: none;
	}

	@media (prefers-reduced-motion: reduce) {
		.flaeche,
		.inhalt {
			transition: none;
		}
	}
</style>
