<script lang="ts">
	/**
	 * Quellen: womit Vink verbunden ist. Alles ist freiwillig; jede Zeile
	 * sagt, was gerade gilt, und öffnet das Blatt zum Ändern.
	 */
	import { invalidateAll } from '$app/navigation';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import VerbindungBlatt from '#lib/components/VerbindungBlatt.svelte';
	import type { Dienst } from '#lib/server/verbindungen';

	let { data } = $props();
	let offen = $state<Dienst | null>(null);

	const ZEILEN: { dienst: Dienst; name: string }[] = [
		{ dienst: 'alertmanager', name: 'Alertmanager' },
		{ dienst: 'regeln', name: 'Regeln' },
		{ dienst: 'messwerte', name: 'Messwerte' }
	];
</script>

<svelte:head><title>Quellen – Vink</title></svelte:head>

{#snippet zeile(dienst: Dienst, name: string)}
	{@const v = data.verbindungen[dienst]}
	<li>
		<button class="zeile" type="button" aria-haspopup="dialog" onclick={() => (offen = dienst)}>
			<div class="inhalt">
				<div class="haupt">{name}</div>
				{#if v}<div class="neben">{v.adresse.replace(/^https?:\/\//, '')}</div>{/if}
			</div>
			<span class="wert" class:fehler={data.stand[dienst].fehler}>{data.stand[dienst].text}</span>
			<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
		</button>
	</li>
{/snippet}

<Seite titel="Quellen" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	<section class="gruppe">
		<ul class="liste">
			{#each ZEILEN as z (z.dienst)}{@render zeile(z.dienst, z.name)}{/each}
		</ul>
		<p class="fuss">
			{#if data.stand.alertmanager.fehler && data.abgleich_fehler}
				<span class="fehler">Alertmanager: {data.abgleich_fehler}</span>
			{:else}
				Von hier liest Vink. Damit Alarme ankommen, braucht es dazu einen <a href="/einstellungen/schluessel">Schlüssel</a> für den Webhook.
			{/if}
		</p>
	</section>

	<section class="gruppe">
		<h2>Wenn kein Gerät erreichbar ist</h2>
		<ul class="liste">{@render zeile('ersatz', data.ersatz_name)}</ul>
		<p class="fuss">Solange kein Gerät angemeldet ist oder keines erreicht wird, gibt Vink die Alarme an diesen Webhook weiter.</p>
	</section>
</Seite>

<VerbindungBlatt dienst={offen} zustand={offen ? data.verbindungen[offen] : null} onschliessen={() => (offen = null)} ongeaendert={() => invalidateAll()} />

<style>
	button.zeile {
		cursor: pointer;
	}

	.neben {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		/* Eine lange Adresse soll den Wert daneben nicht nach unten schieben. */
		contain: inline-size;
	}

	@container style(--ab-xl: 1px) {
		.neben {
			contain: none;
			white-space: normal;
			overflow-wrap: anywhere;
			hyphens: manual;
		}
	}

	.wert {
		max-width: 50%;
	}

	.fehler {
		color: var(--schwere-kritisch);
	}
</style>
