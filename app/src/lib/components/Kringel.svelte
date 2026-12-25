<script lang="ts">
	/**
	 * Es arbeitet: der Kringel aus zwölf Strichen, wie iOS ihn zeigt. Er kommt
	 * erst nach einem Moment. Ist die Antwort gleich da, blitzte er sonst nur.
	 * Für VoiceOver steht das Wort daneben.
	 */
	let { groesse = '1.2em' }: { groesse?: string } = $props();
</script>

<svg viewBox="0 0 28 28" width={groesse} height={groesse} aria-hidden="true">
	{#each { length: 12 } as _, i (i)}
		<rect x="12.75" y="2.5" width="2.5" height="7" rx="1.25" transform="rotate({i * 30} 14 14)" opacity={0.25 + (i / 12) * 0.75} />
	{/each}
</svg>

<style>
	svg {
		flex: none;
		fill: currentColor;
		animation:
			drehen 0.9s steps(12) infinite,
			erscheinen 0.2s ease 0.3s both;
	}

	@keyframes drehen {
		to {
			transform: rotate(360deg);
		}
	}

	@keyframes erscheinen {
		from {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		svg {
			animation-duration: 2.4s, 0.2s;
		}
	}
</style>
