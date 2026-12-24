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
	import Symbol from './Symbol.svelte';
	import { schliessbar } from '#lib/dialog';
	/**
	 * Kontextmenü nach langem Druck (oder Rechtsklick am Mac).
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

	let dialog: HTMLDialogElement | undefined = $state();
	let menue: HTMLDivElement | undefined = $state();
	let lage = $state({ links: 0, oben: 0 });

	$effect(() => {
		if (!dialog) return;
		if (offen && !dialog.open) {
			dialog.showModal();
			platzieren();
			menue?.querySelector<HTMLButtonElement>('button')?.focus();
		} else if (!offen && dialog.open) dialog.close();
	});

	/* Wechselt der Inhalt bei offenem Menü (Kategorie-Auswahl), neu setzen. */
	$effect(() => {
		void eintraege;
		if (offen) requestAnimationFrame(platzieren);
	});

	/** Unter das Element, sonst darüber; nie aus dem Bild. */
	function platzieren() {
		if (!menue || !anker) return;
		const b = menue.offsetWidth;
		const h = menue.offsetHeight;
		const rand = 8;
		let links = anker.left + anker.width - b;
		links = Math.min(Math.max(rand, links), window.innerWidth - b - rand);
		let oben = anker.bottom + rand;
		if (oben + h > window.innerHeight - rand) oben = Math.max(rand, anker.top - h - rand);
		lage = { links, oben };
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

<dialog
	bind:this={dialog}
	use:schliessbar={onschliessen}
	onclose={() => offen && !dialog?.open && onschliessen()}
	oncontextmenu={(e) => e.preventDefault()}
	aria-label={titel ?? 'Aktionen'}
>
	<div
		class="menue glas"
		role="menu"
		tabindex="-1"
		bind:this={menue}
		style:left="{lage.links}px"
		style:top="{lage.oben}px"
		onkeydown={tasten}
	>
		{#if titel}<p class="titel">{titel}</p>{/if}
		{#if auswahl}
			<div class="auswahl">
				<p class="frage" id="kontext-auswahl">{auswahl.frage}</p>
				<div class="segmente" role="radiogroup" aria-labelledby="kontext-auswahl">
					{#each auswahl.optionen as o (o.text)}
						<button
							type="button"
							role="radio"
							aria-checked={o.an}
							class:an={o.an}
							onclick={o.tun}
						>
							{o.text}
						</button>
					{/each}
				</div>
			</div>
		{/if}
		{#each eintraege as e (e.text)}
			<button
				type="button"
				role="menuitem"
				class:zerstoerend={e.zerstoerend}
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
		padding: 0;
		border: 0;
		background: transparent;
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.2);
	}

	.menue {
		position: absolute;
		min-width: 15rem;
		max-width: calc(100% - 16px);
		max-height: calc(100% - 16px);
		overflow-y: auto;
		/* Dickes Glas, weil das Menü viel Text trägt (materials.md ›
		   regular), mit der Rundung von iOS 26. Ohne
		   Transparenz wird es deckend (app.css, `.glas`). */
		--glas-grund: var(--glas-dick);
		--glas-unschaerfe: 28px;
		border-radius: 22px;
		outline: none;
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] .menue {
			animation: auf 0.18s ease-out;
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
		display: flex;
		gap: 2px;
		padding: 2px;
		border-radius: 9px;
		background: var(--flaeche-gedrueckt);
	}

	.segmente button {
		flex: 1;
		justify-content: center;
		min-height: 36px;
		padding: 0 var(--raum-2);
		border: none;
		border-radius: 7px;
		font-size: var(--fussnote);
		color: var(--text);
	}

	.segmente button.an {
		background: var(--flaeche-hoch);
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.12);
		font-weight: 600;
	}

	.titel {
		overflow-wrap: anywhere;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: var(--raum-2) var(--raum-4) var(--raum-1);
		margin: 0;
	}

	button {
		display: flex;
		align-items: center;
		gap: var(--raum-2);
		width: 100%;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-4) 0 var(--raum-2);
		background: none;
		border: none;
		border-top: 0.5px solid color-mix(in srgb, var(--linie) 70%, transparent);
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.titel + button,
	button:first-child {
		border-top: none;
	}

	button:active,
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
		color: var(--signal-leer);
	}
</style>
