<script lang="ts">
	/** Der Hinweis aus lib/hinweis.svelte.ts, am iPhone über der Tab-Kapsel. */
	import { fly } from 'svelte/transition';
	import { hinweis, hinweis_weg, type Hinweis } from '#lib/hinweis.svelte';

	const ruhig =
		typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	const tun = $derived(hinweis.aktuell?.rueckgaengig ?? hinweis.aktuell?.ansehen);
	/** Der Hinweis, auf den der Finger kam. Löst ihn bis zum Loslassen ein neuer ab, gilt der Tipp trotzdem ihm: Sonst nähme er etwas anderes zurück. */
	let gemeint: Hinweis | null = null;
	async function druecken(e: MouseEvent) {
		// Tastatur und VoiceOver drücken ohne Finger (`detail` 0).
		const h = (e.detail && gemeint) || hinweis.aktuell;
		if (h === hinweis.aktuell) hinweis_weg();
		await (h?.rueckgaengig ?? h?.ansehen)?.();
	}

	/*
	 * Als Popover liegt der Hinweis in der obersten Ebene, auch über einem
	 * offenen Aktionsblatt (`showModal()`).
	 */
	let platz: HTMLDivElement | undefined = $state();
	$effect(() => {
		if (!platz || !hinweis.aktuell || typeof platz.showPopover !== 'function') return;
		if (platz.matches(':popover-open')) platz.hidePopover();
		platz.showPopover();
	});
</script>

<div class="platz" aria-live="polite" popover="manual" bind:this={platz}>
	{#if hinweis.aktuell}
		<div
			class="hinweis"
			role="status"
			transition:fly={{ y: ruhig ? 0 : 24, duration: ruhig ? 0 : 200 }}
		>
			<span>{hinweis.aktuell.text}</span>
			{#if tun}
				<button type="button" onpointerdown={() => (gemeint = hinweis.aktuell)} onclick={druecken}>{hinweis.aktuell.rueckgaengig ? 'Rückgängig' : 'Ansehen'}</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.platz {
		position: fixed;
		/* Rechts neben der Seitenleiste (ab 768 px), sonst über die ganze Breite. */
		inset: auto 0 calc(var(--raum-5) + env(safe-area-inset-bottom)) var(--seitenleiste-platz, 0px);
		/* Was der Browser einem Popover mitgibt, gilt hier nicht. */
		width: auto;
		height: auto;
		margin: 0;
		border: 0;
		background: transparent;
		color: inherit;
		overflow: visible;
		z-index: 30;
		display: flex;
		justify-content: center;
		pointer-events: none;
		padding: 0 var(--raum-4);
	}

	@media (max-width: 767.98px), (max-height: 499.98px) {
		.platz {
			/* Über der Tab-Kapsel. */
			bottom: calc(var(--kapsel-unten) + var(--kapsel-hoehe) + var(--raum-3));
		}
	}

	/* Immer dunkel, in beiden Erscheinungen – wie die Hinweise von iOS.
	   Rückgängig im hellen Graphit des Akzents, fett, 10,6:1 auf #2c2c2e. */
	.hinweis {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: var(--raum-4);
		max-width: 30rem;
		padding: var(--raum-2) var(--raum-3) var(--raum-2) 20px;
		/* Kapsel wie die Leiste darunter; mit mehr Text bleibt die Rundung stehen. */
		border-radius: 30px;
		background: #2c2c2e;
		color: #fff;
		font-size: var(--unterzeile);
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
	}

	/* Auch ein langes Wort bricht um: Sonst schöbe es den Knopf aus dem Bild. */
	.hinweis span {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* Die Schrift bleibt bei 28 px stehen, der Hinweis soll nicht die halbe Seite verdecken. */
	.hinweis {
		flex-wrap: wrap;
		row-gap: 0;
		font-size: min(var(--unterzeile), 28px);
	}

	.hinweis span {
		flex-basis: min-content;
		overflow-wrap: break-word;
	}

	.hinweis button {
		margin-left: auto;
	}

	/* Bei großer Schrift rückt der Knopf unter den Text, statt ihn in eine schmale Spalte zu drücken. */
	@container style(--ab-ax1: 1px) {
		.hinweis:has(button) span {
			min-width: min(10em, 100%);
		}
	}

	/* Ohne Knopf ist rechts so viel Rand wie links. */
	.hinweis:not(:has(button)) {
		padding-right: 20px;
	}

	/* Eine Stufe heller als ein Blatt mit seinen Karten, sonst ginge er darin unter. */
	@media (prefers-color-scheme: dark) {
		.hinweis {
			background: #3a3a3c;
		}
	}

	button {
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-2);
		background: none;
		border: none;
		color: #d1d1d6;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
