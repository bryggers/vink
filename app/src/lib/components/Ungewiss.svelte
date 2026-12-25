<script lang="ts">
	/**
	 * Steht dort, wo sonst „Alles ruhig“ oder die Zahl der Alarme steht, solange
	 * Vink sie nicht belegen kann (`gewissheit` in lib/live.svelte.ts): nach dem
	 * Aufwachen, bis die erste Antwort da ist, und wenn keine kommt. Dass es
	 * dasteht, sagt die Seite an (`zweifel_ansagen` in lib/lage_ansage.svelte.ts).
	 */
	import type { Gewissheit } from '#lib/frische';
	import { erneut } from '#lib/live.svelte';
	import { EIN_SATZ } from '#lib/vorlesen';
	import Kringel from './Kringel.svelte';
	import Symbol from './Symbol.svelte';

	let {
		gewiss,
		was = 'Alarme',
		gross = false,
		ohne_knopf = false
	}: {
		gewiss: Gewissheit;
		/** Was geprüft wird, in der Mehrzahl. */
		was?: string;
		/** Als Block in der Mitte statt als Zeile. */
		gross?: boolean;
		/** Noch einmal zu fragen brächte nichts, etwa weil Alertmanager schweigt. */
		ohne_knopf?: boolean;
	} = $props();
</script>

<div class="ungewiss" class:gross>
	{#if gross && gewiss === 'unbekannt'}
		<span class="zeichen"><Symbol name="ohne-netz" groesse="48px" /></span>
	{:else if gross}
		<span class="zeichen prueft"><Kringel groesse="32px" /></span>
	{/if}
	<!-- Bleibt stehen, wenn der Knopf nach dem Tipp geht: Dann liegt der Fokus hier (lib/fokus.ts). -->
	<p {...EIN_SATZ}>{gewiss === 'unbekannt' ? 'Stand unbekannt' : `Prüfe ${was} …`}</p>
	{#if gewiss === 'unbekannt' && !ohne_knopf}<button type="button" onclick={erneut}>Erneut versuchen</button>{/if}
</div>

<style>
	.ungewiss {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--raum-3);
		color: var(--text-zweit);
	}

	button {
		position: relative;
		padding: 0;
		border: 0;
		background: none;
		color: var(--akzent);
		font-weight: 600;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	/* Trefffläche für den Finger, ohne die Zeile höher zu machen. */
	button::before {
		content: '';
		position: absolute;
		inset: -12px -10px;
	}

	button:active {
		opacity: 0.55;
	}

	.gross {
		flex-direction: column;
		flex-wrap: nowrap;
		align-items: center;
		gap: var(--raum-2);
		text-align: center;
	}

	.zeichen {
		display: grid;
		place-items: center;
	}

	/* So hoch wie der Haken: „Prüfe Alarme …“ steht damit genau dort, wo gleich wieder „Alles ruhig“ steht. */
	.prueft {
		height: 72px;
	}

	.gross p {
		margin-top: var(--raum-2);
		color: var(--text);
		font-size: var(--titel-2);
		font-weight: 700;
	}

	.gross button {
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-5);
		border-radius: var(--radius-rund);
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
	}

	.gross button::before {
		content: none;
	}
</style>
