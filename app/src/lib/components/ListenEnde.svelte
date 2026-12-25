<script lang="ts">
	/**
	 * Das Ende einer Liste, die beim Rollen nachkommt (lib/nachschub.svelte.ts). Es meldet sich drei Schirme vorher: Bei
	 * gewöhnlicher Verbindung sieht man es nie.
	 */
	import type { Nachkommend } from '#lib/nachschub.svelte';

	let { liste }: { liste: Nachkommend } = $props();

	/** Sieht beim Rollen nach und nach jeder Runde: Ein kurzes Stück reicht vielleicht noch nicht. */
	function in_sicht(el: HTMLElement, _runde: number) {
		const b = new IntersectionObserver((e) => e.at(-1)!.isIntersecting && void liste.nachladen(), { rootMargin: '2500px' });
		b.observe(el);
		return {
			update() {
				b.unobserve(el);
				b.observe(el);
			},
			destroy: () => b.disconnect()
		};
	}
</script>

{#if liste.mehr}
	<p class="ende" use:in_sicht={liste.runde}>{liste.laedt ? 'Wird geladen …' : ''}</p>
{/if}

<style>
	.ende {
		min-height: 40px;
		text-align: center;
		color: var(--text-zweit);
	}
</style>
