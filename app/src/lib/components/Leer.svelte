<script lang="ts">
	/**
	 * Nichts (mehr) da: ein Zeichen, ein Titel, ein Satz, mittig zwischen dem Titel der Seite und der
	 * Leiste. Ohne `symbol` ein Haken, der sich einmal zeichnet, dann ist es eine gute Nachricht.
	 */
	import type { Snippet } from 'svelte';
	import Symbol from './Symbol.svelte';
	import type { Symbolname } from '#lib/symbole';

	let { titel, text, symbol, children }: { titel: string; text: string; symbol?: Symbolname; /** Was man tun kann, darunter. */ children?: Snippet } = $props();
</script>

<div class="leer">
	{#if symbol}
		<span class="zeichen"><Symbol name={symbol} groesse="56px" /></span>
	{:else}
		<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" /><path d="M19 33.5l9 9 18-20" /></svg>
	{/if}
	<h2>{titel}</h2>
	<p>{text}</p>
	{@render children?.()}
</div>

<style>
	.leer {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--raum-2);
		padding: var(--raum-5) var(--raum-4) var(--raum-7);
		text-align: center;
	}

	.zeichen {
		display: inline-flex;
		color: var(--text-dritt);
	}

	.leer > svg {
		width: 72px;
		height: 72px;
		fill: none;
		stroke: var(--schwere-behoben);
		stroke-width: 3.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	circle {
		--weg: 183;
		stroke-dasharray: var(--weg);
		animation: zeichnen 0.7s 0.1s cubic-bezier(0.65, 0, 0.35, 1) backwards;
	}

	path {
		stroke-width: 4.5;
		--weg: 48;
		stroke-dasharray: var(--weg);
		animation: zeichnen 0.4s 0.65s cubic-bezier(0.65, 0, 0.35, 1) backwards;
	}

	/* Genau um die eigene Länge verschoben: Mit der des Kreises stand vom Haken schon ein Stück da, bevor er sich zeichnete. */
	@keyframes zeichnen {
		from {
			stroke-dashoffset: var(--weg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		circle,
		path {
			animation: none;
		}
	}

	h2 {
		margin: var(--raum-2) 0 0;
		font-size: var(--titel-2);
		font-weight: 700;
	}

	p {
		max-width: min(24rem, 100%);
		margin: 0;
		overflow-wrap: anywhere;
		font-size: var(--hinweis);
		color: var(--text-zweit);
	}
</style>
