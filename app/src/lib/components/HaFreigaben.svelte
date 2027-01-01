<script lang="ts">
	import { untrack } from 'svelte';
	import { FREIGABEN, STANDARD_FREIGABEN, type Freigabe, type Freigaben } from '#lib/freigaben';
	import Schalter from './Schalter.svelte';

	let { auswahl = STANDARD_FREIGABEN, ruht = false }: { auswahl?: Freigaben; ruht?: boolean } = $props();

	const erlaubt = $state(untrack(() => ({ ...auswahl })));
	const kann_stummschalten = $derived(erlaubt.stumm || erlaubt.wartung);

	const namen: Record<Freigabe, string> = {
		details: 'Namen, Texte, Labels und Links lesen',
		verlauf: 'Behobene Alarme lesen',
		melden: 'Eigene Alarme melden und beheben',
		stumm: 'Alarme stummschalten',
		wartung: 'Wartung starten und beenden',
		kritisch: 'Auch kritische Alarme stummschalten',
		ersatzweg: 'Ersatzweg einrichten und trennen',
		pleje: 'Pleje verbinden und trennen'
	};
</script>

<p>Home Assistant sieht immer die Alarmzahlen, die Schwere und den Status von Vink.</p>
<div class="freigaben">
	{#each FREIGABEN as name (name)}
		{#if name !== 'kritisch' || kann_stummschalten}
			<Schalter {name} text={namen[name]} bind:checked={erlaubt[name]} {ruht} />
		{/if}
	{/each}
</div>

<style>
	p {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		margin-block: var(--raum-3);
	}
	.freigaben {
		text-align: left;
	}
	.freigaben :global(label.zeile) {
		padding-inline: 0;
	}
	.freigaben :global(label + label) {
		border-top: 1px solid var(--linie);
	}
</style>
