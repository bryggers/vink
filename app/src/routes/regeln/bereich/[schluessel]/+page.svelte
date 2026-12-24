<script lang="ts">
	/**
	 * Ein Bereich der Regeln: je Gruppe ein Abschnitt, Auffälliges zuerst.
	 * Eine Ebene tiefer, schiebt sich von rechts herein wie ein Alarm.
	 */
	import { invalidate } from '$app/navigation';
	import Seite from '#lib/components/Seite.svelte';
	import RegelZeile from '#lib/components/RegelZeile.svelte';
	import { live } from '#lib/live.svelte';
	import { regel_schluessel } from '#lib/regeln';

	let { data } = $props();

	$effect(() => {
		const t = setInterval(() => {
			if (document.visibilityState === 'visible' && live.steht) void invalidate('app:regeln', true);
		}, 30_000);
		return () => clearInterval(t);
	});
</script>

<svelte:head><title>{data.bereich.name} – Regeln – Vink</title></svelte:head>

<Seite titel={data.bereich.name} zurueck={{ href: '/regeln', text: 'Regeln' }}>
	{#each data.gruppen as g (g.name)}
		<section class="gruppe">
			{#if data.gruppen.length > 1 || g.name !== data.bereich.name}<h2>{g.name}</h2>{/if}
			<ul class="liste" style:--trenner-links="52px">
				{#each g.regeln as r (regel_schluessel(r))}
					<li><RegelZeile regel={r} jetzt={data.jetzt} /></li>
				{/each}
			</ul>
		</section>
	{/each}
</Seite>
