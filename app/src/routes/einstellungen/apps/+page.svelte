<script lang="ts">
	/**
	 * Apps, die mit Vink zusammenarbeiten. Pleje trägt man hier ein, Home
	 * Assistant meldet sich über seine Integration selbst. Styr hat keine
	 * eigene Verbindung, steht aber da, wenn es über Pleje dabei ist.
	 */
	import { invalidate } from '$app/navigation';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import PlejeBlatt from '#lib/components/PlejeBlatt.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { EIN_SATZ } from '#lib/vorlesen';

	let { data } = $props();
	const p = $derived(data.pleje);
	const ha = $derived(data.home_assistant);

	let pleje_offen = $state(false);
	let ha_trennen = $state(false);
	const neu_laden = () => invalidate('app:verbund');
	const ohne_schema = (a: string) => a.replace(/^https?:\/\//, '');

	async function trennen() {
		ha_trennen = false;
		const r = await aktion('/einstellungen/apps?/trennen', { app: 'home_assistant' });
		hinweis_zeigen({ text: r.ok ? 'Home Assistant getrennt' : r.fehler });
		if (r.ok) await neu_laden();
	}
</script>

<svelte:head><title>Apps – Vink</title></svelte:head>

<Seite titel="Apps" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	<section class="gruppe">
		<ul class="liste">
			<li>
				<button class="zeile" type="button" onclick={() => (pleje_offen = true)}>
					<div class="inhalt">
						<div class="haupt">Pleje</div>
						{#if p.url}<div class="neben">{ohne_schema(p.link ?? p.url)}</div>{/if}
					</div>
					<span class="wert" class:fehler={p.stand === 'fehler'}>
						{p.stand === 'verbunden' ? 'verbunden' : p.stand === 'aus' ? 'nicht verbunden' : 'Störung'}
					</span>
					<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
				</button>
			</li>
			{#if p.stand === 'verbunden' && p.styr}
				<li><div class="zeile" {...EIN_SATZ}><span class="haupt">Styr</span> <span class="wert">über Pleje</span></div></li>
			{/if}
		</ul>
		<p class="fuss">
			{#if p.stand === 'fehler'}
				<span class="fehler">{p.fehler}</span>
			{:else if p.stand === 'aus'}
				Pleje weiß, was im Haus zu pflegen ist. Verbunden steht am Alarm, welche Batterie ein Gerät braucht und ob sie da ist, und Erledigtes trägst
				du gleich dort ein.
			{:else}
				{p.gegenseitig ? 'Beide kennen sich.' : 'Nur in eine Richtung, Pleje kennt Vink noch nicht.'}
				{#if p.styr}Vorrat und Einkaufsliste kommen aus Styr.{/if}
				{#if p.melden === true}Überfällige Pflege wird hier zum Alarm.{:else if p.melden === false}Überfällige Pflege meldet Pleje nicht hierher.{/if}
			{/if}
		</p>
	</section>

	<section class="gruppe">
		<ul class="liste">
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<div class="inhalt">
						<div class="haupt">Home Assistant</div>
						{#if ha.link}<div class="neben">{ohne_schema(ha.link)}</div>{/if}
					</div>
					<span class="wert">{ha.verbunden ? 'verbunden' : 'nicht verbunden'}</span>
				</div>
			</li>
			{#if ha.verbunden}
				{#if ha.anderer_ersatzweg}
					<li>
						<a class="zeile" href="/einstellungen/quellen">
							<span class="haupt">Ersatzweg</span>
							<span class="wert">unter Quellen</span>
							<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
						</a>
					</li>
				{:else}
					<li><div class="zeile" {...EIN_SATZ}><span class="haupt">Ersatzweg</span> <span class="wert">{ha.ersatzweg ? 'an' : 'aus'}</span></div></li>
				{/if}
				<li><button class="zeile knopf zerstoerend" type="button" onclick={() => (ha_trennen = true)}>Verbindung trennen</button></li>
			{:else}
				<li>
					<a class="zeile" href="/einstellungen/schluessel">
						<span class="haupt">Schlüssel anlegen</span>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
					</a>
				</li>
			{/if}
		</ul>
		<p class="fuss">
			{#if ha.verbunden}
				Home Assistant sieht, was hier aktiv ist, kann stummschalten und eigene Alarme melden. Was genau, steht dort in der Integration „Vink“.
			{:else}
				Eingerichtet wird das in Home Assistant, mit der Integration „Vink“. Sie fragt nach der Adresse {data.adresse} und nach einem Schlüssel mit
				vollem Zugriff. Danach kann ein Alarm dort Licht schalten, und Home Assistant kann eigene Alarme melden.
			{/if}
		</p>
	</section>
</Seite>

<PlejeBlatt offen={pleje_offen} url={p.url} meldet={p.melden} onschliessen={() => (pleje_offen = false)} ongeaendert={neu_laden} />

<Aktionsblatt
	offen={ha_trennen}
	nachricht="Der Schlüssel gilt weiter. Endgültig getrennt ist die Verbindung erst, wenn die Integration in Home Assistant gelöscht ist."
	aktionen={[{ text: 'Verbindung trennen', zerstoerend: true, tun: () => void trennen() }]}
	onabbrechen={() => (ha_trennen = false)}
/>

<style>
	button.zeile {
		cursor: pointer;
	}

	.neben {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.fehler {
		color: var(--schwere-kritisch);
	}
</style>
