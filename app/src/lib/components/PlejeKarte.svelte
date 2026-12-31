<script lang="ts">
	/**
	 * Was Pleje zu diesem Alarm weiß, und was sich gleich hier erledigen
	 * lässt: Welche Zelle, ist sie da, wann war der letzte Wechsel. Der
	 * Abschnitt fehlt, wenn Pleje nichts dazu weiß oder nicht antwortet.
	 *
	 * Eingetragen wird ohne Rückfrage, dafür mit „Rückgängig“ im Hinweis,
	 * wie beim Stummschalten.
	 */
	import { aktion } from '#lib/aktion';
	import { spuerbar } from '#lib/haptik';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { nachladen } from '#lib/nachladen';
	import { nach_safari } from '#lib/nach_safari';
	import type { Karte } from '#lib/pleje';
	import type { Erledigt, Was } from '#lib/server/erledigen';
	import { fest } from '#lib/umbruch';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { tag_mit_jahr } from '#lib/zeit';
	import Kurz from './Kurz.svelte';

	let { karte: k, alarm }: { karte: Karte; alarm: { id: number; mal: number } } = $props();

	let sendet = $state<Was | null>(null);

	async function erledigen(was: Was) {
		if (sendet) return;
		sendet = was;
		const seite = `/alarm/${alarm.id}`;
		const r = await aktion<Erledigt>(`${seite}?/pleje`, { was, mal: String(alarm.mal) });
		if (r.ok) {
			const { text, zurueck, stumm } = r.daten;
			hinweis_zeigen({
				text,
				rueckgaengig: zurueck
					? async () => {
							const z = await aktion(`${seite}?/pleje_zurueck`, { art: zurueck.art, id: String(zurueck.id), ...(stumm ? { stumm: stumm.id, bis: stumm.bis.toISOString() } : {}) });
							if (!z.ok) return hinweis_zeigen({ text: z.fehler });
							await nachladen();
						}
					: undefined
			});
			await nachladen();
		} else hinweis_zeigen({ text: r.fehler });
		sendet = null;
	}
</script>

{#snippet angabe(name: string, wert: string, fehlt = false)}
	<li>
		<div class="zeile" {...EIN_SATZ}>
			<span class="haupt">{name}</span>
			<span class="wert" class:fehlt><Kurz text={fest(wert)} /></span>
		</div>
	</li>
{/snippet}

{#snippet knopf(was: Was, text: string)}
	<li>
		<button class="zeile knopf" type="button" use:spuerbar aria-disabled={sendet !== null} onclick={() => erledigen(was)}>{sendet === was ? 'Einen Moment …' : text}</button>
	</li>
{/snippet}

<section class="gruppe">
	<h2>{k.art === 'aufgabe' ? 'Pflege' : 'Batterie'}</h2>
	<ul class="liste">
		{#if k.art === 'batterie'}
			{@render angabe('Zelle', k.zellen ?? 'unbekannt')}
			{#if k.vorrat}{@render angabe('Vorrat', k.vorrat.kurz, k.vorrat.fehlt)}{/if}
			{@render angabe('Gewechselt', k.frisch ? 'heute' : k.gewechselt_am ? tag_mit_jahr(k.gewechselt_am) : 'unbekannt')}
			{#if !k.frisch}{@render knopf('gewechselt', 'Batterie gewechselt')}{/if}
			{#if k.bestellbar}{@render knopf('liste', 'Auf die Einkaufsliste')}{/if}
		{:else if k.art === 'zelltyp'}
			{@render angabe('Zelle', k.typ)}
			{@render angabe('Es fehlen', `${k.fehlt} Stück`)}
			{#if k.vorrat}{@render angabe('Vorrat', k.vorrat.kurz, k.vorrat.fehlt)}{/if}
			{#if k.bestellbar}{@render knopf('liste', 'Auf die Einkaufsliste')}{/if}
		{:else}
			{@render angabe(k.titel, k.geraet)}
			{@render angabe(k.frisch ? 'Wieder fällig' : 'Fällig', k.text)}
			{#if k.frisch}
				{@render angabe('Erledigt', 'heute')}
			{:else if k.letzte}
				{@render angabe('Erledigt', tag_mit_jahr(k.letzte))}
			{/if}
			{#if k.rhythmus}{@render angabe('Rhythmus', k.rhythmus)}{/if}
			{#if k.material}{@render angabe('Material', k.material.text, k.material.fehlt)}{/if}
			{#if !k.frisch}
				{#each k.schritte as s, i (i)}
					<li>
						<div class="zeile schritt" {...EIN_SATZ}><span class="nummer"><span aria-hidden="true">{i + 1}</span><span class="nur-vorlesen">Schritt {i + 1}:</span></span> <span class="haupt">{s}</span></div>
					</li>
				{/each}
				{@render knopf('erledigt', 'Als erledigt eintragen')}
			{/if}
		{/if}
	</ul>
	<p class="fuss">
		{#if k.link}Aus <a href={k.link} target="_blank" rel="noreferrer" onclick={nach_safari}>Pleje</a>.{:else}Aus Pleje.{/if}
		{#if k.art === 'batterie'}
			{#if k.frisch}
				Seinen neuen Stand meldet das Gerät oft erst nach Stunden. Bis dahin bleibt der Alarm aktiv.
			{:else}
				Ein Wechsel steht danach auch dort{k.styr ? ', und die Zellen gehen in Styr aus dem Vorrat ab' : ''}. Der Alarm schweigt dann, bis das Gerät
				seinen neuen Stand meldet, höchstens einen Tag.
			{/if}
		{:else if k.art === 'zelltyp'}
			Die Einkaufsliste führt Styr.
		{:else}
			{k.frisch ? 'Der Alarm endet, sobald Pleje das gemeldet hat, meist nach ein paar Minuten.' : 'Eingetragen wird es dort, der Alarm endet kurz danach von selbst.'}
		{/if}
	</p>
</section>

<style>
	.fehlt {
		color: var(--schwere-warnung);
	}

	.fuss a {
		color: var(--akzent);
	}

	.schritt {
		align-items: baseline;
	}

	.nummer {
		min-width: 1.2em;
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}
</style>
