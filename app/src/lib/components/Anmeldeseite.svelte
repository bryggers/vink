<script lang="ts">
	/**
	 * Rahmen der Seiten vor der Anmeldung: Anmelden, Einrichten,
	 * Einladung, Anmeldefehler. Gebaut wie die Fehlerseite: ein Symbol,
	 * ein Titel, ein Satz, darunter Formular oder Knöpfe in einer
	 * schmalen Spalte. Knöpfe darin tragen die Klasse `haupt` (gefüllt,
	 * die eine Hauptaktion) oder `neben` (zweiter Weg).
	 */
	import type { Snippet } from 'svelte';
	import Seite from './Seite.svelte';
	import Symbol from './Symbol.svelte';
	import AdressHinweis from './AdressHinweis.svelte';
	import type { Symbolname } from '#lib/symbole';

	let {
		titel,
		text = null,
		symbol = 'person',
		children
	}: { titel: string; text?: string | null; symbol?: Symbolname; children?: Snippet } = $props();
</script>

<svelte:head><title>{titel} – Vink</title></svelte:head>

<Seite>
	<div class="anmeldeseite">
		<Symbol name={symbol} groesse="2.4em" />
		<h1>{titel}</h1>
		{#if text}<p class="text">{text}</p>{/if}
		<AdressHinweis />
		{#if children}
			<div class="inhalt">{@render children()}</div>
		{/if}
	</div>
</Seite>

<style>
	.anmeldeseite {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: var(--raum-2);
		padding: var(--raum-6) 0 var(--raum-7);
		color: var(--text-dritt);
	}

	h1 {
		font-size: var(--titel-2);
		font-weight: 600;
		color: var(--text);
		margin-top: var(--raum-2);
	}

	.text {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		max-width: 24rem;
	}

	.inhalt {
		width: 100%;
		max-width: 22rem;
		margin-top: var(--raum-4);
		display: flex;
		flex-direction: column;
		gap: var(--raum-3);
		color: var(--text);
	}

	.inhalt :global(form) {
		display: flex;
		flex-direction: column;
		gap: var(--raum-3);
	}

	.inhalt :global(:is(.haupt, .neben)) {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		min-height: var(--zeile);
		padding: 0 var(--raum-5);
		border: none;
		border-radius: var(--radius-rund);
		font: inherit;
		font-size: var(--koerper);
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
		box-sizing: border-box;
	}

	.inhalt :global(:is(a, button).haupt) {
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
	}

	.inhalt :global(:is(a, button).neben) {
		background: var(--akzent-leise);
		color: var(--akzent);
	}

	.inhalt :global(:is(a, button):is(.haupt, .neben):is(:disabled, [aria-disabled='true'])) {
		background: var(--ruhend);
		color: var(--text-zweit);
		cursor: default;
	}

	.inhalt :global(.meldung) {
		font-size: var(--unterzeile);
		color: var(--schwere-kritisch);
	}

	.inhalt :global(.klein) {
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}
</style>
