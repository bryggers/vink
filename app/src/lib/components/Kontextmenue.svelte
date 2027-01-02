<script lang="ts" module>
	export type Eintrag = {
		text: string;
		/** Rechts in der Zeile, grau: der jetzige Wert ("Kühlregal"). */
		wert?: string;
		zerstoerend?: boolean;
		/** Haken davor: dieser Eintrag ist der gewählte. */
		haken?: boolean;
		tun: () => void;
	};

	/**
	 * Eine Wahl aus wenigen Möglichkeiten direkt im Menü, als
	 * Segmentschalter über den Einträgen (nur dieser Alarm oder alle
	 * dieser Art). Ein Tipp statt Untermenü.
	 */
	export type Auswahl = {
		frage: string;
		optionen: { text: string; an: boolean; tun: () => void }[];
	};
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import Symbol from './Symbol.svelte';
	import { schliessbar } from '#lib/dialog';
	import { blenden, klar } from '#lib/lauf';
	import { klick_schlucken } from '#lib/zug';
	import { zuletzt } from '#lib/zuletzt.svelte';
	/**
	 * Kontextmenü nach langem Druck (oder Rechtsklick am Mac). Der Finger,
	 * der es geöffnet hat, darf liegen bleiben, auf einen Eintrag gleiten
	 * und dort loslassen, wie in iOS.
	 *
	 * context-menus.md › Best practices: wenige Einträge, nur die
	 * passenden ("Hide unavailable menu items, don't dim them"), und
	 * alles auch auf anderem Weg erreichbar.
	 */
	let {
		offen,
		/** Rechteck des Elements, an dem das Menü hängt (getBoundingClientRect). */
		anker,
		titel,
		eintraege,
		auswahl,
		onschliessen
	}: {
		offen: boolean;
		anker: { left: number; top: number; bottom: number; width: number } | null;
		/** Kleine Überschrift über den Einträgen, etwa der Name der Zeile. */
		titel?: string;
		eintraege: Eintrag[];
		auswahl?: Auswahl;
		onschliessen: () => void;
	} = $props();

	/* Beim Ausblenden steht noch da, was zur Wahl stand. Sonst fiele das Menü leer in sich zusammen, und nur der Grund blendete. */
	const gezeigt = zuletzt(() => (offen ? { titel, eintraege, auswahl } : null));

	let dialog: HTMLDialogElement | undefined = $state();
	let menue: HTMLDivElement | undefined = $state();
	let grund: HTMLDivElement | undefined = $state();
	let lage = $state({ links: 0, oben: 0 });

	$effect(() => {
		if (!dialog || !menue || !grund) return;
		if (offen) untrack(auf);
		else if (dialog.open) untrack(() => void zu());
	});

	let geht = false;
	function auf() {
		geht = false;
		menue!.inert = false;
		klar([menue, grund]);
		if (!dialog!.open) dialog!.showModal();
		platzieren();
		menue!.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
		gleiten();
	}

	/** Blendet aus. Unterwegs gilt kein zweiter Tipp. */
	async function zu() {
		geht = true;
		ab?.abort();
		unter = null;
		menue!.inert = true;
		await blenden([menue, grund], false, 150);
		if (geht) dialog?.close();
	}

	/* --- Der Finger, der es geöffnet hat, liegt noch ----------------------- */
	/** Der Eintrag unter ihm. */
	let unter = $state<HTMLButtonElement | null>(null);
	let ab: AbortController | undefined;
	function gleiten() {
		ab?.abort();
		ab = new AbortController();
		const { signal } = ab;
		let von: { x: number; y: number } | null = null;
		const ende = () => {
			ab?.abort();
			unter = null;
		};
		window.addEventListener(
			'pointermove',
			(e) => {
				if (e.pointerType === 'mouse') return ende();
				von ??= { x: e.clientX, y: e.clientY };
				// Ganz still hält ihn niemand. Erst wer sich bewegt, sucht sich etwas aus.
				if (!unter && Math.hypot(e.clientX - von.x, e.clientY - von.y) < 8) return;
				unter = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLButtonElement>('.menue button') ?? null;
			},
			{ signal }
		);
		window.addEventListener(
			'pointerup',
			() => {
				const ziel = unter;
				ende();
				if (!ziel) return;
				ziel.click();
				klick_schlucken();
			},
			{ signal }
		);
		// Ein neuer Finger tippt, wie immer.
		window.addEventListener('pointerdown', ende, { signal, capture: true });
		window.addEventListener('pointercancel', ende, { signal });
		// Sonst hielte Safari das Gleiten für Scrollen und bräche es ab.
		window.addEventListener('touchmove', (e) => e.cancelable && e.preventDefault(), { signal, passive: false });
	}
	$effect(() => () => ab?.abort());

	/* Wechselt der Inhalt bei offenem Menü (Kategorie-Auswahl), neu setzen. */
	$effect(() => {
		void eintraege;
		if (offen) requestAnimationFrame(platzieren);
	});

	/** Unter das Element, sonst darüber; nie aus dem Bild und nicht unter die Dynamic Island. */
	function platzieren() {
		if (!menue || !anker) return;
		const b = menue.offsetWidth;
		const h = menue.offsetHeight;
		const abstand = 8;
		// Was der Schirm selbst braucht, steht als Innenabstand am Dialog.
		const s = getComputedStyle(dialog!);
		const [o, r, u, l] = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((x) => parseFloat(x) || abstand);
		const links = Math.max(l, Math.min(anker.left + anker.width - b, window.innerWidth - b - r));
		let oben = anker.bottom + abstand;
		if (oben + h > window.innerHeight - u) oben = Math.max(o, anker.top - h - abstand);
		lage = { links, oben: Math.max(o, Math.min(oben, window.innerHeight - h - u)) };
	}

	function waehlen(e: Eintrag) {
		e.tun();
	}

	function tasten(e: KeyboardEvent) {
		if (!menue || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
		e.preventDefault();
		const knoepfe = [...menue.querySelectorAll<HTMLButtonElement>('button')];
		const i = knoepfe.indexOf(document.activeElement as HTMLButtonElement);
		const n = (i + (e.key === 'ArrowDown' ? 1 : -1) + knoepfe.length) % knoepfe.length;
		knoepfe[n]?.focus();
	}
</script>

<!-- Gedreht steht die Zeile woanders, und das Menü ragte aus dem Bild. -->
<svelte:window onresize={() => offen && onschliessen()} />

<dialog
	bind:this={dialog}
	use:schliessbar={onschliessen}
	onclose={() => {
		if (dialog?.open) return;
		ab?.abort();
		klar([menue, grund]);
		if (menue) menue.inert = false;
		if (offen) onschliessen();
	}}
	oncontextmenu={(e) => {
		e.preventDefault();
		// Rechts daneben geklickt: Es geht zu, wie jedes Menü am Mac. Android meldet so auch den langen Druck, der es eben geöffnet hat.
		if (e.target === dialog && (e.button === 2 || e.ctrlKey)) onschliessen();
	}}
	aria-label={gezeigt.wert?.titel ?? 'Aktionen'}
>
	<div class="grund" bind:this={grund} aria-hidden="true"></div>
	<div
		class="menue glas"
		role="menu"
		tabindex="-1"
		bind:this={menue}
		style:left="{lage.links}px"
		style:top="{lage.oben}px"
		onkeydown={tasten}
	>
		{#if gezeigt.wert?.titel}<p class="titel">{gezeigt.wert.titel}</p>{/if}
		{#if gezeigt.wert?.auswahl}
			{@const auswahl = gezeigt.wert.auswahl}
			<div class="auswahl">
				<p class="frage" id="kontext-auswahl">{auswahl.frage}</p>
				<div class="segmente" role="radiogroup" aria-labelledby="kontext-auswahl">
					{#each auswahl.optionen as o (o.text)}
						<button
							type="button"
							role="radio"
							aria-checked={o.an}
							class:an={o.an}
							class:unter={unter?.textContent?.trim() === o.text}
							onclick={o.tun}
						>
							{o.text}
						</button>
					{/each}
				</div>
			</div>
		{/if}
		{#each gezeigt.wert?.eintraege ?? [] as e (e.text)}
			<button
				type="button"
				role="menuitem"
				class:zerstoerend={e.zerstoerend}
				class:unter={unter?.dataset.text === e.text}
				data-text={e.text}
				onclick={() => waehlen(e)}
			>
				<span class="haken" aria-hidden="true">
					{#if e.haken}
						<Symbol name="haken" groesse="1.15em" />
					{/if}
				</span>
				<span class="text">
					{e.text}{#if e.haken}<span class="nur-vorlesen">, gewählt</span>{/if}
				</span>
				{#if e.wert}<span class="wert">{e.wert}</span>{/if}
			</button>
		{/each}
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
		/* Frei zu halten. Das Menü steht absolut und nimmt es in `platzieren()` auf. */
		padding: max(8px, env(safe-area-inset-top)) max(8px, env(safe-area-inset-right)) max(8px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
		border: 0;
		background: transparent;
		overflow: hidden;
		/* Mit `hidden` rollte Safari den Dialog, um den Eintrag mit dem Fokus zu zeigen. */
		overflow: clip;
		/* Neben dem Menü scrollt nichts, auch nicht die Seite dahinter. */
		touch-action: none;
	}

	/* Der Grund ist ein eigenes Element: Er blendet mit dem Menü aus. */
	dialog::backdrop {
		background: transparent;
	}

	.grund {
		position: absolute;
		inset: 0;
		background: rgb(0 0 0 / 0.2);
		pointer-events: none;
	}

	.menue {
		position: absolute;
		min-width: 15rem;
		max-width: calc(100% - 16px);
		max-height: calc(100% - max(8px, env(safe-area-inset-top)) - max(8px, env(safe-area-inset-bottom)));
		overflow-y: auto;
		/* Dickes Glas, weil das Menü viel Text trägt (materials.md ›
		   regular), mit der Rundung von iOS 26. Ohne
		   Transparenz wird es deckend (app.css, `.glas`). */
		--glas-grund: var(--glas-dick);
		--glas-unschaerfe: 28px;
		border-radius: var(--radius);
		outline: none;
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] .menue {
			animation: auf 0.18s ease-out;
		}
		/* Mit dem Menü. Ohne das stand der Grund im ersten Bild schon ganz dunkel da. */
		dialog[open] .grund {
			animation: dunkelt 0.18s ease-out;
		}
	}

	@keyframes dunkelt {
		from {
			opacity: 0;
		}
	}

	@keyframes auf {
		from {
			opacity: 0;
			transform: scale(0.92);
		}
	}

	.auswahl {
		padding: 0 var(--raum-2) var(--raum-2);
	}

	.frage {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		margin: 0;
		padding: var(--raum-1) var(--raum-2);
	}

	.segmente {
		margin: 0;
		background: var(--linse);
	}

	.segmente button {
		flex: 1;
		justify-content: center;
		min-height: 36px;
		padding: 0 var(--raum-2);
		border-radius: inherit;
		font-size: var(--fussnote);
		font-weight: 500;
		color: var(--text);
	}

	.segmente button.an {
		font-weight: 600;
	}

	.segmente button:active,
	.segmente button:focus-visible {
		background: none;
	}

	/* Die Einträge darunter werden grau, hier läge das Grau unter der hellen Fläche.
	   Nur mit der Tastatur: `zeiger` setzt das Layout beim Tippen (app.css). */
	:global(html:not(.zeiger)) .segmente button:focus-visible {
		outline: 3px solid var(--akzent);
		outline-offset: -3px;
	}

	.titel {
		overflow-wrap: anywhere;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: var(--raum-2) var(--raum-4) var(--raum-1);
		margin: 0;
	}

	button {
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--raum-2);
		width: 100%;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-4) 0 var(--raum-2);
		background: none;
		border: none;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	/* Linien 16 px vor beiden Rändern, wie in den Listen. */
	button[role='menuitem']:not(:first-child, .titel + button)::before {
		content: '';
		position: absolute;
		top: 0;
		right: var(--raum-4);
		left: var(--raum-4);
		border-top: 0.5px solid var(--trenner, color-mix(in srgb, var(--linie) 70%, transparent));
	}

	button:active::before,
	button:active + button::before,
	button.unter::before,
	button.unter + button::before {
		--trenner: transparent;
	}

	button:active,
	button.unter,
	button:focus-visible {
		background: var(--flaeche-gedrueckt);
		outline: none;
	}

	.haken {
		width: 1.2em;
		display: grid;
		place-items: center;
		color: var(--akzent);
	}

	.text {
		flex: 1;
	}

	.wert {
		color: var(--text-zweit);
		font-size: var(--unterzeile);
	}

	.zerstoerend {
		color: var(--schwere-kritisch);
	}
</style>
