<script lang="ts">
	/**
	 * Zwei Apps lernen sich kennen: beide Symbole, dazwischen drei Punkte, darunter die Zahl, die auf beiden Bildschirmen steht. Dasselbe
	 * Blatt für die, die klopft (Anklopfen.svelte), und für die, bei der es klopft (Klopft.svelte), in Pleje, Styr und Vink. Sind sie
	 * verbunden, rücken die Symbole zusammen und bekommen einen Haken.
	 */
	import { untrack, type Snippet } from 'svelte';
	import Symbol from './Symbol.svelte';
	import { ansagen } from '#lib/ansage';
	import { Auftritt, schliessbar } from '#lib/dialog';
	import type { App } from '#lib/nachbar';

	let {
		offen,
		von,
		bei,
		titel,
		zahl = null,
		satz,
		klopft = false,
		fertig = false,
		bleibt = false,
		children,
		onschliessen,
		onweg
	}: {
		offen: boolean;
		/** Wer klopft, steht links. */
		von: App;
		bei: App;
		titel: string;
		zahl?: string | null;
		satz: string;
		/** Es ist noch offen: Das linke Symbol stupst, und die Punkte laufen. */
		klopft?: boolean;
		fertig?: boolean;
		/** Auch wenn man über eine Mitteilung woandershin geht (lib/zurueck.ts). */
		bleibt?: boolean;
		children: Snippet;
		onschliessen: () => void;
		/** Ist hinausgefahren und zu. */
		onweg?: () => void;
	} = $props();
	const kennung = $props.id();

	let dialog: HTMLDialogElement | undefined = $state();
	let grund: HTMLDivElement | undefined = $state();
	let blatt: HTMLDivElement | undefined = $state();
	let kopf: HTMLHeadingElement | undefined = $state();

	let a: Auftritt | undefined;
	const auftritt = () => (a ??= new Auftritt(dialog!, blatt!, grund!));

	$effect(() => {
		if (!dialog || !blatt || !grund) return;
		if (offen) untrack(herein);
		else if (dialog.open) untrack(() => void auftritt().hinaus());
	});
	function herein() {
		const neu = !dialog!.open || auftritt().geht;
		auftritt().herein();
		// Sonst finge VoiceOver bei „Abbrechen“ an.
		if (neu) kopf?.focus({ preventScroll: true });
	}

	/* Wechselt, worum es geht, bleibt das Blatt stehen. Wer nicht hinsieht, hört es. */
	let gesagt = '';
	$effect(() => {
		const jetzt = `${titel}. ${satz}`;
		if (offen && gesagt && gesagt !== jetzt) ansagen(jetzt);
		gesagt = offen ? jetzt : '';
	});
</script>

<dialog
	bind:this={dialog}
	use:schliessbar={onschliessen}
	aria-labelledby={kennung}
	data-klopfen
	data-bleibt={bleibt || undefined}
	onclose={() => {
		if (dialog?.open) return;
		auftritt().aufraeumen();
		if (offen) onschliessen();
		// Erst jetzt: Machte es schon davor Platz, nähme dieses Ereignis das nächste Blatt mit weg.
		onweg?.();
	}}
>
	<div class="grund" bind:this={grund} aria-hidden="true"></div>
	<div class="blatt" bind:this={blatt}>
		<div class="karte">
			<div class="paar" class:klopft={klopft && !fertig} class:fertig aria-hidden="true">
				<img class="links" src="/apps/{von}.svg" alt="" width="68" height="68" />
				<span class="punkte"><i></i><i></i><i></i></span>
				<img class="rechts" src="/apps/{bei}.svg" alt="" width="68" height="68" />
				<span class="haken"><Symbol name="haken" groesse="16px" /></span>
			</div>
			<h2 id={kennung} bind:this={kopf} tabindex="-1">{titel}</h2>
			{#if zahl}<p class="zahl"><span class="nur-vorlesen">Zahl </span>{zahl}</p>{/if}
			<p class="satz">{satz}</p>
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
		overflow: clip;
		touch-action: pinch-zoom;
	}

	dialog::backdrop {
		background: transparent;
	}

	.grund {
		position: absolute;
		inset: 0;
		background: rgb(0 0 0 / 0.35);
		pointer-events: none;
	}

	.blatt {
		position: absolute;
		inset: auto 0 0;
		width: min(100vw, 440px);
		max-height: 100%;
		margin: 0 auto;
		overflow-y: auto;
		touch-action: pan-y pinch-zoom;
		padding: var(--raum-2) var(--raum-2) max(var(--raum-2), env(safe-area-inset-bottom));
	}

	.blatt:global(.kommt) {
		overflow-y: hidden;
	}

	/* Innen wie ein Blatt: Karten darin heben sich ab. */
	.karte {
		padding: var(--raum-6) var(--raum-4) var(--raum-4);
		border-radius: var(--radius-gross);
		background: var(--flaeche-tief);
		text-align: center;
	}

	@media (prefers-color-scheme: dark) {
		.karte {
			background: var(--flaeche);
		}
	}

	h2 {
		margin: var(--raum-5) 0 0;
		font-size: var(--titel-2);
		line-height: 1.25;
		outline: none;
		text-wrap: balance;
	}

	.zahl {
		margin: var(--raum-3) 0 0;
		font: 700 3.4rem/1 var(--schrift-menge);
		letter-spacing: 0.04em;
		font-variant-numeric: tabular-nums;
	}

	.satz {
		margin: var(--raum-2) auto 0;
		max-width: 22rem;
		color: var(--text-zweit);
		text-wrap: balance;
		overflow-wrap: anywhere;
	}

	.paar {
		position: relative;
		display: flex;
		justify-content: center;
		align-items: center;
	}

	.paar img {
		display: block;
		border-radius: 23%;
		transition: transform 0.6s cubic-bezier(0.34, 1.3, 0.5, 1);
	}

	.punkte {
		width: 68px;
		display: flex;
		justify-content: center;
		gap: 8px;
		transition: opacity 0.2s;
	}

	.punkte i {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--text-zweit);
		opacity: 0.35;
	}

	.haken {
		position: absolute;
		left: 50%;
		bottom: -9px;
		width: 30px;
		height: 30px;
		margin-left: -15px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		background: var(--erledigt);
		color: #fff;
		box-shadow: 0 0 0 3px var(--flaeche-tief);
		transform: scale(0);
		transition: transform 0.4s 0.38s cubic-bezier(0.34, 1.5, 0.5, 1);
	}

	@media (prefers-color-scheme: dark) {
		.haken {
			color: #1c1c1e;
			box-shadow: 0 0 0 3px var(--flaeche);
		}
	}

	.fertig .links {
		transform: translateX(30px);
	}
	.fertig .rechts {
		transform: translateX(-30px);
	}
	.fertig .punkte {
		opacity: 0;
	}
	.fertig .haken {
		transform: none;
	}

	@media (prefers-reduced-motion: no-preference) {
		.klopft .links {
			animation: stups 1.5s infinite;
		}
		.klopft .punkte i {
			animation: lauf 1.5s infinite both;
		}
		.klopft .punkte i:nth-child(2) {
			animation-delay: 0.16s;
		}
		.klopft .punkte i:nth-child(3) {
			animation-delay: 0.32s;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.paar img,
		.punkte,
		.haken {
			transition: none;
		}
	}

	@keyframes stups {
		0%,
		30%,
		100% {
			transform: none;
		}
		8%,
		22% {
			transform: translateX(6px);
		}
		15% {
			transform: translateX(1px);
		}
	}

	@keyframes lauf {
		0%,
		55%,
		100% {
			opacity: 0.35;
			transform: none;
		}
		25% {
			opacity: 1;
			transform: scale(1.35);
		}
	}

	/* Die Knöpfe darin, für beide Seiten gleich. */
	.karte > :global(.erlauben) {
		display: block;
		width: 100%;
		min-height: var(--zeile);
		margin-top: var(--raum-4);
		padding: var(--raum-2) var(--raum-4);
		border: 0;
		border-radius: var(--radius);
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.karte > :global(.erlauben:is(:disabled, [aria-disabled='true'])) {
		background: var(--ruhend);
		color: var(--text-zweit);
		cursor: default;
	}

	.karte > :global(.leise) {
		display: block;
		width: 100%;
		min-height: var(--treffflaeche);
		margin-top: var(--raum-2);
		padding: var(--raum-2) var(--raum-4);
		border: 0;
		background: none;
		color: var(--akzent);
		font: inherit;
		cursor: pointer;
	}

	.karte > :global(ul) {
		margin: var(--raum-4) 0 0;
		padding: 0;
		list-style: none;
		text-align: left;
		border-radius: var(--radius);
		background: var(--flaeche);
	}

	@media (prefers-color-scheme: dark) {
		.karte > :global(ul) {
			background: var(--flaeche-hoch);
		}
	}

	@media (min-width: 768px) and (min-height: 500px) {
		.blatt {
			/* Dieselbe Mitte wie die anderen Blätter, neben der Seitenleiste. */
			inset: 50% 0 auto var(--seitenleiste-platz, 0px);
			transform: translateY(-50%);
		}
	}
</style>
