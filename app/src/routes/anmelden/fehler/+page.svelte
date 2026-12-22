<script lang="ts">
	import Anmeldeseite from '#lib/components/Anmeldeseite.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<Anmeldeseite titel={data.titel} text={data.text}>
	{#if data.hilfe}
		<p class="hilfe">{data.hilfe}</p>
	{/if}
	<a class="haupt" href="/anmelden" data-sveltekit-reload>Noch einmal versuchen</a>
</Anmeldeseite>

<style>
	.hilfe {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		overflow-wrap: anywhere;
	}
</style>
