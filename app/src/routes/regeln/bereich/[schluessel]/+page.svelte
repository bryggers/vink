<script lang="ts">
	/**
	 * Ein Bereich der Regeln: je Gruppe ein Abschnitt, Auffälliges zuerst.
	 * Eine Ebene tiefer, schiebt sich von rechts herein wie ein Alarm.
	 */
	import Seite from '#lib/components/Seite.svelte';
	import RegelZeile from '#lib/components/RegelZeile.svelte';
	import Ungewiss from '#lib/components/Ungewiss.svelte';
	import { gewissheit } from '#lib/live.svelte';
	import { nachsehen } from '#lib/nachladen';
	import { regel_schluessel } from '#lib/regeln';
	import { alle } from '#lib/uhr.svelte';

	let { data } = $props();

	alle(30_000, nachsehen);
</script>

<svelte:head><title>{data.bereich.name} – Regeln – Vink</title></svelte:head>

<Seite titel={data.bereich.name} zurueck={{ href: '/regeln', text: 'Regeln' }}>
	<!-- Erst wenn wirklich niemand antwortet: Beim Aufwachen schöbe es die Liste sonst jedes Mal kurz hinunter. -->
	{#if gewissheit(data.frische) === 'unbekannt'}
		<div class="unbekannt"><Ungewiss gewiss="unbekannt" was="Regeln" /></div>
	{/if}
	{#each data.gruppen as g (g.name)}
		<section class="gruppe">
			{#if data.gruppen.length > 1 || g.name.toLowerCase() !== data.bereich.name.toLowerCase()}<h2 class="gruppenname">{g.name}</h2>{/if}
			<ul class="liste" style:--trenner-links="52px">
				{#each g.regeln as r (regel_schluessel(r))}
					<li><RegelZeile regel={r} jetzt={data.jetzt} /></li>
				{/each}
			</ul>
		</section>
	{/each}
</Seite>

<style>
	/* In den Regeldateien heißen Gruppen oft klein. */
	.gruppenname::first-letter {
		text-transform: uppercase;
	}

	.unbekannt {
		margin-bottom: var(--raum-4);
	}
</style>
