<script lang="ts">
	/**
	 * Apps, die mit Vink zusammenarbeiten. Pleje trägt man hier ein, Home
	 * Assistant meldet sich über seine Integration selbst. Styr hat keine
	 * eigene Verbindung, steht aber da, wenn es über Pleje dabei ist.
	 */
	import { getAbortSignal } from 'svelte';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import Anklopfen from '#lib/components/Anklopfen.svelte';
	import PlejeBlatt from '#lib/components/PlejeBlatt.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import type { Partner } from '#lib/klopfen';
	import { NAMEN } from '#lib/nachbar';
	import { aktualisieren } from '#lib/nachladen';
	import { EIN_SATZ } from '#lib/vorlesen';

	let { data } = $props();
	const p = $derived(data.pleje);
	const ha = $derived(data.home_assistant);

	let pleje_offen = $state(false);
	let ha_trennen = $state(false);

	/** Wer unter einer Nachbaradresse antwortet (lib/server/klopfen.ts). Kommt nach: Die Seite wartet nicht darauf. */
	let gefunden = $state<{ app: Partner; url: string; klopfen: boolean }[]>([]);
	const nebenan = $derived(p.stand === 'aus' ? gefunden : []);
	// Auch nach dem Trennen suchen, solange die Seite offen ist.
	const frei = $derived(p.stand === 'aus');
	$effect(() => {
		if (frei) void suchen(getAbortSignal());
		else gefunden = [];
	});

	async function suchen(signal: AbortSignal) {
		const r = await fetch('/einstellungen/apps/klopfen', { signal }).catch(() => null);
		const daten = r?.ok && (await r.json().catch(() => null));
		if (!signal.aborted) gefunden = daten?.gefunden ?? [];
	}
	let klopft_an = $state<(typeof gefunden)[number] | null>(null);
	let vorschlag = $state<string | null>(null);
	/** Mit Schlüssel, wie bisher: bei einer älteren Fassung oder wenn Pleje woanders steht. */
	function von_hand(dort: string | null) {
		vorschlag = dort;
		pleje_offen = true;
	}
	const ohne_schema = (a: string) => a.replace(/^https?:\/\//, '');

	async function trennen() {
		ha_trennen = false;
		const r = await aktion('/einstellungen/apps?/trennen', { app: 'home_assistant' });
		hinweis_zeigen({ text: r.ok ? 'Home Assistant getrennt' : r.fehler });
		if (r.ok) await aktualisieren();
	}
</script>

<svelte:head><title>Apps – Vink</title></svelte:head>

<Seite titel="Apps" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	{#each nebenan as n (n.app)}
		<section class="gruppe">
			<h2>Gefunden</h2>
			<ul class="liste">
				<li class="fund">
					<div class="zeile" {...EIN_SATZ}>
						<img src="/apps/{n.app}.svg" alt="" width="40" height="40" />
						<div class="inhalt">
							<div class="haupt">{NAMEN[n.app]}</div>
							<div class="neben">{ohne_schema(n.url)}</div>
						</div>
					</div>
					<button class="verbinden" type="button" aria-label="{NAMEN[n.app]} verbinden" onclick={() => (n.klopfen ? (klopft_an = n) : von_hand(n.url))}>Verbinden</button>
				</li>
				<li>
					<button class="zeile" type="button" onclick={() => von_hand(null)}>
						<span class="haupt">Andere Adresse …</span>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
					</button>
				</li>
			</ul>
			<p class="fuss">Unter der Nachbaradresse gefunden. Verbunden ist es erst, wenn du es dort erlaubst. Danach steht am Batterie-Alarm, welche Zelle passt und ob sie da ist.</p>
		</section>
	{/each}

	{#if !nebenan.length}
	<section class="gruppe">
		<ul class="liste">
			<li>
				<button class="zeile" type="button" onclick={() => von_hand(null)}>
					<div class="inhalt">
						<div class="haupt">Pleje</div>
						{#if p.url}<div class="neben">{ohne_schema(p.link ?? p.url)}</div>{/if}
					</div>
					<span class="wert" class:fehler={p.stand === 'fehler'}>
						{p.stand === 'verbunden' ? (p.gegenseitig ? 'verbunden' : 'einseitig') : p.stand === 'aus' ? 'nicht verbunden' : 'Störung'}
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
				{#if p.gegenseitig}
					Beide kennen sich.
				{:else if p.nur_lesen}
					Der Schlüssel darf nur lesen. Lege in Pleje einen Schlüssel für „alles“ an. Tippe hier auf Pleje und ersetze nur den Schlüssel.
				{:else}
					Der Rückweg fehlt. Prüfe, ob Pleje die Adresse von Vink erreicht. Tippe hier auf Pleje und erneut auf „Verbinden“.
				{/if}
				{#if p.styr}Vorrat und Einkaufsliste kommen aus Styr.{/if}
				{#if p.gegenseitig && p.melden === true}Überfällige Pflege wird hier zum Alarm.{:else if p.melden === false}Überfällige Pflege meldet Pleje nicht hierher.{/if}
			{/if}
		</p>
	</section>
	{/if}

	<section class="gruppe">
		<ul class="liste">
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<div class="inhalt">
						<div class="haupt">Home Assistant</div>
						{#if ha.link}<div class="neben">{ohne_schema(ha.link)}</div>{/if}
					</div>
					<span class="wert">{ha.verbunden ? 'verbunden' : data.zugang ? 'Zugriff erlaubt' : 'nicht verbunden'}</span>
				</div>
			</li>
			{#if ha.verbunden || data.zugang}
				<li>
					<a class="zeile" href="/einstellungen/schluessel">
						<span class="haupt">Freigaben und Schlüssel</span>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
					</a>
				</li>
			{/if}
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
					<a class="zeile" href="/home-assistant">
						<span class="haupt">Integration einrichten</span>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
					</a>
				</li>
			{/if}
		</ul>
		<p class="fuss">
			{#if ha.verbunden || data.zugang}
				Unter „Schlüssel“ legst du für jeden Zugang fest, was Home Assistant lesen und ändern darf.
			{:else}
				Vergleiche die Zahl in beiden Apps und wähle, was Home Assistant darf.
			{/if}
		</p>
	</section>
</Seite>

<Anklopfen bei={klopft_an} onschliessen={() => (klopft_an = null)} onverbunden={aktualisieren} onvonhand={() => von_hand(gefunden[0]?.url ?? null)} />
<PlejeBlatt offen={pleje_offen} url={p.url} {vorschlag} meldet={p.melden} onschliessen={() => (pleje_offen = false)} ongeaendert={aktualisieren} />

<Aktionsblatt
	offen={ha_trennen}
	nachricht="Der Schlüssel gilt weiter. Um den Zugriff zu beenden, widerrufe ihn unter „Schlüssel“."
	aktionen={[{ text: 'Verbindung trennen', zerstoerend: true, tun: () => void trennen() }]}
	onabbrechen={() => (ha_trennen = false)}
/>

<style>
	.fund {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
	}

	/* Bleiben Name und Adresse keine 13em, rückt der Knopf darunter. */
	.fund .zeile {
		--einzug: calc(40px + var(--raum-3));
		flex: 1 1 min(13em, 100%);
		flex-wrap: nowrap;
		min-width: 0;
		width: auto;
		padding-block: var(--raum-2);
	}

	/* Die Adresse steht ganz da, auch ihr Ende, und bricht ohne Trennstrich um: Der sähe aus, als gehörte er dazu. */
	.fund .neben {
		white-space: normal;
		overflow-wrap: anywhere;
		hyphens: none;
	}

	.fund img {
		flex: none;
		border-radius: 23%;
	}

	.verbinden {
		flex: none;
		min-height: var(--treffflaeche-eng);
		margin: var(--raum-2) var(--raum-4) var(--raum-2) auto;
		padding: 7px 16px;
		border: 0;
		border-radius: var(--radius-rund);
		background: var(--akzent-leise);
		color: var(--akzent);
		font: inherit;
		font-size: var(--unterzeile);
		font-weight: 600;
		cursor: pointer;
	}

	@media (prefers-reduced-motion: no-preference) {
		.fund {
			animation: auftauchen 0.5s cubic-bezier(0.32, 0.72, 0, 1) both;
		}
	}

	@keyframes auftauchen {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}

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
