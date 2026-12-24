<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { hinaus, hinein, schliessbar, sperre_loesen } from '#lib/dialog';

	/**
	 * Ein Blatt wie "Neue Mail": am iPhone in voller Hoehe von unten, am
	 * iPad als Formblatt in der Mitte ueber gedimmtem Grund. Das kleine
	 * Auswahlblatt der Detailseite ist `Blatt.svelte`.
	 *
	 * sheets.md › Mobile: "the Cancel button belongs on the leading edge of
	 * the top toolbar. When present, the Done button belongs on the
	 * trailing edge." – die Knoepfe kommen als `links` und `rechts`.
	 * sheets.md › Mobile: "Support swiping to dismiss a sheet." – am Kopf
	 * nach unten ziehen, Escape oder ein Tipp neben das Formblatt rufen
	 * `onschliessen`. Ob dabei nachgefragt wird, entscheidet der Inhalt
	 * ("If people have unsaved changes … use an action sheet").
	 *
	 * Ein `<dialog>` mit showModal: Fokus bleibt im Blatt, der Rest ist
	 * fuer VoiceOver und Tastatur still.
	 */
	let {
		offen,
		titel,
		breit = false,
		klein = false,
		links,
		rechts,
		children,
		onschliessen,
		onweg
	}: {
		offen: boolean;
		titel: string;
		/** Am iPad quer zweispaltig. */
		breit?: boolean;
		/**
		 * Am iPhone nur so hoch wie der Inhalt, fuer Blaetter mit ein, zwei
		 * Feldern (Anlass, Rezept). sheets.md › Mobile: die volle Hoehe nur,
		 * wo der Inhalt sie braucht.
		 */
		klein?: boolean;
		links?: Snippet;
		rechts?: Snippet;
		children: Snippet;
		onschliessen: () => void;
		/** Ist hinausgefahren und zu: Zeit für `leeren()` (lib/zuletzt.svelte.ts). */
		onweg?: () => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let blatt: HTMLDivElement | undefined = $state();
	let inhalt: HTMLDivElement | undefined = $state();

	$effect(() => {
		if (!dialog || !blatt) return;
		if (offen) {
			const war_zu = !dialog.open || dialog.classList.contains('schliesst');
			hinein(dialog, blatt);
			document.documentElement.classList.add('blatt-offen');
			if (war_zu) {
				zug = 0;
				inhalt?.scrollTo(0, 0);
			}
		} else if (dialog.open) void schliessen(dialog, blatt);
	});

	async function schliessen(d: HTMLDialogElement, b: HTMLElement) {
		if (!(await hinaus(d, b))) return;
		zug = 0;
		onweg?.();
	}

	/** Schon auf dem Weg hinaus: Escape bricht nicht noch einmal ab. */
	const weg = () => {
		if (offen) onschliessen();
	};

	onMount(() => {
		/*
		 * Bildschirmtastatur am iPhone: Safari verkleinert nur den
		 * sichtbaren Ausschnitt. Das Blatt folgt ihm, damit das Feld mit
		 * dem Fokus ueber der Tastatur bleibt und nicht dahinter.
		 */
		const vv = window.visualViewport;
		const anpassen = () => {
			if (!dialog || !vv) return;
			dialog.style.setProperty('--sicht-hoehe', `${vv.height}px`);
			dialog.style.setProperty('--sicht-oben', `${vv.offsetTop}px`);
			// Abstand der Tastatur zum unteren Rand, fuer kleine Blaetter.
			dialog.style.setProperty('--sicht-unten', `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
		};
		vv?.addEventListener('resize', anpassen);
		vv?.addEventListener('scroll', anpassen);
		anpassen();
		return () => {
			vv?.removeEventListener('resize', anpassen);
			vv?.removeEventListener('scroll', anpassen);
			sperre_loesen();
		};
	});

	/* --- Nach unten ziehen zum Schliessen --------------------------------- */
	let zug = $state(0);
	let start_y = $state<number | null>(null);

	function zug_beginnt(e: PointerEvent) {
		if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
		start_y = e.clientY;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function zug_bewegt(e: PointerEvent) {
		if (start_y == null) return;
		zug = Math.max(0, e.clientY - start_y);
	}
	function zug_endet() {
		if (start_y == null) return;
		start_y = null;
		if (zug <= 110) {
			zug = 0;
			return;
		}
		// Schließt der Inhalt gleich, fährt das Blatt von hier weiter hinaus.
		// Fragt er erst nach („Auf den Plan“), gleitet es zurück.
		onschliessen();
		setTimeout(() => {
			if (offen && start_y == null) zug = 0;
		}, 120);
	}

	/* Escape und ein Tipp auf den Grund: nicht der Browser schliesst,
	   sondern der Inhalt entscheidet (lib/dialog.ts). Schliesst der
	   Browser doch einmal selbst, zieht `zu` den Rest nach. */
	function zu() {
		if (dialog?.open) return;
		sperre_loesen();
		if (offen) onschliessen();
	}
</script>

<dialog bind:this={dialog} use:schliessbar={weg} onclose={zu} aria-label={titel} class:breit class:klein>
	<div class="blatt" bind:this={blatt} class:glas={klein} class:zieht={start_y != null} style:translate={zug ? `0 ${zug}px` : undefined}>
		<!-- Ziehen ist nur eine Abkuerzung: "Abbrechen" und Escape tun dasselbe. -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<header
			onpointerdown={zug_beginnt}
			onpointermove={zug_bewegt}
			onpointerup={zug_endet}
			onpointercancel={() => ((start_y = null), (zug = 0))}
		>
			<span class="griff" aria-hidden="true"></span>
			<div class="links">{#if links}{@render links()}{/if}</div>
			<h2>{titel}</h2>
			<div class="rechts">{#if rechts}{@render rechts()}{/if}</div>
		</header>
		<div class="inhalt" bind:this={inhalt}>
			{@render children()}
		</div>
	</div>
</dialog>

<style>
	dialog {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--text);
		overflow: hidden;
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.4);
	}

	.blatt {
		position: absolute;
		left: 0;
		right: 0;
		top: calc(var(--sicht-oben, 0px) + max(10px, env(safe-area-inset-top)));
		height: calc(var(--sicht-hoehe, 100dvh) - max(10px, env(safe-area-inset-top)));
		display: flex;
		flex-direction: column;
		border-radius: var(--radius) var(--radius) 0 0;
		overflow: hidden;
	}

	/* Ganz aufgezogen bleibt das Blatt deckend und randlos, wie im System. */
	.blatt:not(.glas) {
		background: var(--flaeche-tief);
		box-shadow: var(--schatten-schwebend);
	}

	/* Kleine Blätter schweben als Glas. materials.md: die
	   dickere Fassung, weil sie Text tragen. */
	.blatt.glas {
		--glas-grund: color-mix(in srgb, var(--flaeche-tief) 80%, transparent);
		--glas-unschaerfe: 28px;
		--glas-deckend: var(--flaeche-tief);
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] .blatt {
			animation: herauf 0.32s cubic-bezier(0.2, 0.9, 0.3, 1);
		}
		.blatt:not(.zieht) {
			transition: translate 0.2s ease-out;
		}
		dialog[open]::backdrop {
			animation: abdunkeln 0.24s ease-out;
		}
		/* Und wieder hinaus, etwas schneller als herein (lib/dialog.ts). */
		dialog:global(.schliesst) .blatt {
			animation: hinunter 0.26s cubic-bezier(0.4, 0, 0.7, 0.6) forwards;
		}
		dialog:global(.schliesst)::backdrop {
			animation: aufhellen 0.26s ease-in forwards;
		}
	}

	/* Am iPhone schwebt das kleine Blatt 8 px vom Rand, Ecke 38 px – wieder
	   konzentrisch zur Bildschirmecke wie die Tab-Kapsel. */
	@media (max-width: 767px) {
		dialog.klein .blatt {
			top: auto;
			left: max(var(--raum-2), env(safe-area-inset-left));
			right: max(var(--raum-2), env(safe-area-inset-right));
			bottom: calc(var(--sicht-unten, 0px) + var(--raum-2));
			height: auto;
			max-height: calc(var(--sicht-hoehe, 100dvh) - max(10px, env(safe-area-inset-top)) - var(--raum-2));
			border-radius: 38px;
		}

		dialog.klein header {
			padding: var(--raum-3) var(--raum-3) var(--raum-1);
		}

		dialog.klein .inhalt {
			flex: 0 1 auto;
			padding-bottom: calc(var(--raum-5) + max(0px, env(safe-area-inset-bottom) - var(--raum-2)));
		}
	}

	@keyframes herauf {
		from {
			transform: translateY(100%);
		}
	}

	/* Das kleine Blatt schwebt 8 px über dem Rand und wirft Schatten. */
	@keyframes hinunter {
		to {
			transform: translateY(calc(100% + 24px));
		}
	}

	@keyframes abdunkeln {
		from {
			opacity: 0;
		}
	}

	@keyframes aufhellen {
		to {
			opacity: 0;
		}
	}

	header {
		position: relative;
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: var(--raum-2);
		min-height: 56px;
		padding: var(--raum-2) var(--raum-2) var(--raum-1);
		padding-left: max(var(--raum-2), env(safe-area-inset-left));
		padding-right: max(var(--raum-2), env(safe-area-inset-right));
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}

	.griff {
		position: absolute;
		top: 5px;
		left: 50%;
		width: 36px;
		height: 5px;
		margin-left: -18px;
		border-radius: var(--radius-rund);
		background: var(--linie-stark);
	}

	h2 {
		font-size: var(--kopfzeile);
		font-weight: 600;
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 50vw;
	}

	.links {
		justify-self: start;
	}

	.rechts {
		justify-self: end;
	}

	.inhalt {
		flex: 1;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		padding: var(--raum-2) var(--seitenrand) calc(var(--raum-7) + env(safe-area-inset-bottom));
		padding-left: max(var(--seitenrand), env(safe-area-inset-left));
		padding-right: max(var(--seitenrand), env(safe-area-inset-right));
	}

	/* iPad und Mac: Formblatt in der Mitte. sheets.md › Mobile: "Prefer
	   using the page or form sheet presentation styles in an iPadOS app." */
	@media (min-width: 768px) {
		.blatt {
			/* Mittig über dem Inhalt, nicht über dem Fenster: Sonst ragt das
			   Blatt links in die feste Seitenleiste. */
			left: calc(50% + var(--seitenleiste-platz, 0px) / 2);
			top: 50%;
			width: min(40rem, calc(100% - var(--seitenleiste-platz, 0px) - 48px));
			height: min(54rem, calc(var(--sicht-hoehe, 100dvh) - 80px));
			transform: translate(-50%, -50%);
			border-radius: var(--radius-gross);
		}

		dialog.breit .blatt {
			width: min(58rem, calc(100% - var(--seitenleiste-platz, 0px) - 64px));
		}

		dialog.klein .blatt {
			height: auto;
			max-height: calc(var(--sicht-hoehe, 100dvh) - 80px);
		}

		.griff {
			display: none;
		}

		@media (prefers-reduced-motion: no-preference) {
			dialog[open] .blatt {
				animation: auftauchen 0.24s ease-out;
			}
			dialog:global(.schliesst) .blatt {
				animation: abtauchen 0.18s ease-in forwards;
			}
			dialog:global(.schliesst)::backdrop {
				animation-duration: 0.18s;
			}
		}
	}

	@keyframes auftauchen {
		from {
			opacity: 0;
			transform: translate(-50%, -46%);
		}
	}

	@keyframes abtauchen {
		to {
			opacity: 0;
			transform: translate(-50%, -47%);
		}
	}

	/* Knoepfe im Kopf, fuer alle Blaetter gleich, als Kapseln wie in
	   iOS 26: Abbrechen neutral, die Hauptaktion (`.fett`)
	   mit Akzent-Grund – pro Blatt nur eine farbige Aktion. color.md: „To
	   emphasize primary actions, apply color to the background rather
	   than to symbols or text.“ */
	.blatt :global(.kopfknopf) {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-4);
		background: var(--linse);
		border: none;
		border-radius: var(--radius-rund);
		color: var(--text);
		font-size: var(--koerper);
		font-weight: 500;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		white-space: nowrap;
	}

	/* Am schmalen iPhone (375 px) passt der Titel sonst nicht zwischen
	   die beiden Knöpfe. */
	@media (max-width: 385px) {
		.blatt :global(.kopfknopf) {
			padding: 0 var(--raum-3);
		}
	}

	.blatt :global(.kopfknopf.fett) {
		background: var(--akzent);
		color: var(--text-auf-akzent);
		font-weight: 600;
	}

	.blatt :global(.kopfknopf:disabled) {
		background: var(--ruhend);
		color: var(--ruhend-inhalt);
		cursor: default;
	}

	.blatt :global(.kopfknopf:active:not(:disabled)) {
		opacity: 0.6;
	}

	/*
	 * Gruppierte Zeilen im Blatt wie in den iOS-Einstellungen.
	 * Bezeichnung links, Wert rechts.
	 */
	.blatt :global(.blatt-karte) {
		background: var(--flaeche);
		border-radius: var(--radius-gross);
		border: 0.5px solid var(--linie);
		overflow: hidden;
	}

	.blatt :global(.blatt-karte + .blatt-karte),
	.blatt :global(.blatt-fussnote + .blatt-karte) {
		margin-top: var(--raum-5);
	}

	.blatt :global(.blatt-karte > * + *) {
		border-top: 0.5px solid var(--linie);
	}

	.blatt :global(.blatt-zeile) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--raum-4);
		min-height: var(--treffflaeche);
		padding: var(--raum-2) var(--raum-4);
		font-size: var(--koerper);
		color: var(--text);
	}

	.blatt :global(.blatt-feld) {
		flex: 1;
		min-width: 0;
		border: none;
		background: none;
		color: var(--text);
		font: inherit;
		text-align: right;
	}

	.blatt :global(.blatt-feld.links) {
		text-align: left;
	}

	.blatt :global(.blatt-feld:focus) {
		outline: none;
	}

	.blatt :global(.blatt-zeile select),
	.blatt :global(.blatt-zeile input[type='date']) {
		border: none;
		background: none;
		color: var(--akzent);
		font: inherit;
		text-align: right;
		min-width: 0;
	}

	.blatt :global(.blatt-knopfzeile) {
		width: 100%;
		background: none;
		border: none;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.blatt :global(.blatt-knopfzeile:active) {
		background: var(--flaeche-gedrueckt);
	}

	.blatt :global(.blatt-rot) {
		color: var(--signal-leer);
	}

	.blatt :global(.blatt-fussnote) {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: var(--raum-2) var(--raum-4) 0;
	}

	/* Was der Server am Blatt auszusetzen hat, steht an derselben Stelle – in Rot. */
	.blatt :global(.blatt-fussnote.blatt-fehler) {
		color: var(--signal-leer);
	}

	/* Dunkel liegt die Seite auf Schwarz, und `--flaeche-tief` ist dort
	   ebenfalls Schwarz: Das Blatt hätte keine Oberkante, am iPad wäre es
	   ein schwarzes Rechteck ohne Rand. Es liegt deshalb eine
	   Stufe höher, die Karten darin noch eine – dieselben Werte wie im
	   Einstellungsblatt. */
	@media (prefers-color-scheme: dark) {
		.blatt {
			--flaeche-tief: #1c1c1e;
			--flaeche: #2c2c2e;
			--flaeche-hoch: #3a3a3c;
			--flaeche-gedrueckt: #48484a;
			--linie: #48484a;
		}
		dialog::backdrop {
			background: rgb(0 0 0 / 0.6);
		}
	}
</style>
