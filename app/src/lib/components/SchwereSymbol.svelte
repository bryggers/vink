<script lang="ts">
	/** Symbol der Schwere in ihrer Farbe, mit dem Wort für VoiceOver. Steht es schon daneben, dann `ohne_wort`. */
	import Symbol from './Symbol.svelte';
	import { SCHWERE, schwere as lesen } from '#lib/schwere';

	let { schwere, groesse = '1.5em', leise = false, ohne_wort = false }: { schwere: string; groesse?: string; leise?: boolean; ohne_wort?: boolean } = $props();
	const s = $derived(SCHWERE[lesen(schwere)]);
</script>

<span class="schwere" style:color={leise ? 'var(--text-dritt)' : s.farbe} {...ohne_wort ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': s.wort }}>
	<Symbol name={s.symbol} gefuellt groesse={groesse} />
</span>

<style>
	.schwere {
		display: inline-flex;
		flex: none;
	}
</style>
