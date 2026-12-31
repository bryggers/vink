<script lang="ts">
	/**
	 * Bereiche: Gruppen von Regeln unter eigenen Namen (lib/bereiche.ts).
	 * Eine Zeile öffnet das Blatt mit Name und Gruppen; eine Gruppe gehört
	 * immer nur einem Bereich und wandert, wenn man sie woanders wählt.
	 */
	import Formblatt from '#lib/components/Formblatt.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { aktion } from '#lib/aktion';
	import { ansagen } from '#lib/ansage';
	import type { Bereich } from '#lib/bereiche';
	import { spuerbar } from '#lib/haptik';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { aktualisieren } from '#lib/nachladen';
	import { oeffnungen } from '#lib/oeffnung';
	import { gelesen, nachfragen } from '#lib/tippen';

	let { data } = $props();

	let offen = $state(false);
	let id = $state<string | null>(null);
	let name = $state('');
	let gewaehlt = $state<string[]>([]);
	let label_name = $state('');
	let label_wert = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let sicher = $state(false);
	/** Eine späte Antwort gehört zu der Öffnung, aus der sie kam. */
	const blatt = oeffnungen();
	$effect(() => blatt.jetzt(offen));

	const stelle = $derived(data.bereiche.findIndex((b) => b.schluessel === id));
	const woanders = $derived(new Map(data.bereiche.filter((b) => b.schluessel !== id).flatMap((b) => b.gruppen.map((g) => [g, b.name] as const))));
	const namen = $derived(new Map(data.gruppen.map((g) => [g.gruppe, g.name])));

	function oeffnen(b: Bereich | null) {
		id = b?.schluessel ?? null;
		name = b?.name ?? '';
		gewaehlt = [...(b?.gruppen ?? [])];
		label_name = b?.label?.name ?? '';
		label_wert = b?.label?.wert ?? '';
		fehler = null;
		sicher = false;
		// Hängt noch der Auftrag aus dem vorigen Blatt, hält er dieses nicht auf.
		sendet = false;
		offen = true;
	}

	function umschalten(g: string) {
		gewaehlt = gewaehlt.includes(g) ? gewaehlt.filter((x) => x !== g) : [...gewaehlt, g];
	}

	async function senden(was: string, felder: Record<string, string>, danach?: string) {
		if (sendet) return;
		sendet = true;
		fehler = null;
		const noch_hier = blatt.diese();
		const r = await aktion(`/einstellungen/bereiche?/${was}`, { ...(id ? { id } : {}), ...felder });
		if (!r.ok && noch_hier()) fehler = r.fehler;
		// Auch wenn unklar ist, ob es ankam: Die Liste zeigt dann, was gilt.
		if (r.ok || r.unklar) await aktualisieren();
		if (!noch_hier()) {
			const text = r.ok ? danach : r.fehler;
			if (text) hinweis_zeigen({ text });
			return;
		}
		sendet = false;
		if (!r.ok) return;
		if (danach) {
			offen = false;
			hinweis_zeigen({ text: danach });
		} else ansagen(`An Stelle ${stelle + 1} von ${data.bereiche.length}.`);
	}

	function sichern(e: SubmitEvent) {
		e.preventDefault();
		void senden('sichern', { name, gruppen: JSON.stringify(gewaehlt), label_name, label_wert }, `„${name.trim()}“ gesichert`);
	}

	function loeschen() {
		if (!sicher) sicher = nachfragen();
		else if (gelesen()) void senden('loeschen', {}, `„${name}“ gelöscht`);
	}

	const inhalt = (b: Bereich) =>
		[...b.gruppen.map((g) => namen.get(g) ?? g), ...(b.label ? [`${b.label.name} = ${b.label.wert}`] : [])].join(', ') || 'Noch leer';
</script>

<svelte:head><title>Bereiche – Vink</title></svelte:head>

<Seite titel="Bereiche" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	<section class="gruppe">
		<ul class="liste">
			{#each data.bereiche as b (b.schluessel)}
				<li>
					<button class="zeile" type="button" onclick={() => oeffnen(b)}>
						<div class="inhalt">
							<div class="haupt">{b.name}</div>
							<div class="neben">{inhalt(b)}</div>
						</div>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
					</button>
				</li>
			{/each}
			<li><button class="zeile knopf" type="button" onclick={() => oeffnen(null)}>Neuer Bereich …</button></li>
		</ul>
		<p class="fuss">
			Bereiche fassen Gruppen von Regeln unter einem Namen zusammen: im Tab „Regeln“ und bei „Wartung planen“.
			{#if data.bereiche.length === 0}
				Ohne eigene ist jede Gruppe ihr eigener Bereich.
			{:else if data.offen > 0}
				{data.offen === 1 ? 'Eine Gruppe steht' : `${data.offen} Gruppen stehen`} noch unter „Sonstiges“.
			{/if}
		</p>
	</section>
</Seite>

<Formblatt fragt {offen} ruht={id ? 'unveraendert' : !name.trim()} tippen={!id} titel={id ? 'Bereich' : 'Neuer Bereich'} onschliessen={() => (offen = false)}>
	{#snippet links(weg)}
		<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="bereich" class="kopfknopf fett" disabled={!name.trim()} aria-disabled={sendet}>Sichern</button>
	{/snippet}
	<form id="bereich" onsubmit={sichern} oninput={() => (fehler = null)} novalidate>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span class="nur-vorlesen">Name</span>
				<input class="blatt-feld links" type="text" bind:value={name} placeholder="Name, z. B. Netzwerk" maxlength="40" autocomplete="off" />
			</label>
		</div>
		{#if fehler}<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>{/if}

		<h3 class="blatt-kopf">Gruppen</h3>
		{#if data.gruppen.length}
			<div class="blatt-karte">
				{#each data.gruppen as g (g.gruppe)}
					{@const an = gewaehlt.includes(g.gruppe)}
					<button type="button" class="blatt-zeile blatt-knopfzeile" role="checkbox" use:spuerbar aria-checked={an} onclick={() => umschalten(g.gruppe)}>
						<span class="spalte">
							<span>{g.name}</span>
							<span class="klein">
								{g.regeln === 0 ? 'gerade keine Regeln' : g.regeln === 1 ? '1\u00a0Regel' : `${g.regeln}\u00a0Regeln`}{#if woanders.has(g.gruppe)}, jetzt in „{woanders.get(g.gruppe)}“{/if}
							</span>
						</span>
						<span class="haken" class:an aria-hidden="true"><Symbol name="haken" groesse="1.1em" /></span>
					</button>
				{/each}
			</div>
		{:else}
			<p class="blatt-fussnote">Noch keine Gruppen. Verbinde unter Einstellungen › Quellen deine Regeln oder gib unten ein Label mit Wert ein.</p>
		{/if}

		<h3 class="blatt-kopf">Alarme ohne Regel</h3>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Label</span>
				<input class="blatt-feld" type="text" bind:value={label_name} placeholder="z. B. quelle" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" />
			</label>
			<label class="blatt-zeile">
				<span>Wert</span>
				<input class="blatt-feld" type="text" bind:value={label_wert} placeholder="z. B. homeassistant" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" />
			</label>
		</div>
		<p class="blatt-fussnote">Bei einer Wartung gehören Alarme mit diesem Label zum Bereich. Eine Gruppe brauchst du dafür nicht.</p>

		{#if id}
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile" aria-disabled={sendet || stelle <= 0} onclick={() => stelle > 0 && void senden('verschieben', { um: '-1' })}>Weiter nach oben</button>
				<button type="button" class="blatt-zeile blatt-knopfzeile" aria-disabled={sendet || stelle === data.bereiche.length - 1} onclick={() => stelle < data.bereiche.length - 1 && void senden('verschieben', { um: '1' })}>
					Weiter nach unten
				</button>
			</div>
			<p class="blatt-fussnote">Steht an Stelle {stelle + 1} von {data.bereiche.length}.</p>
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile blatt-rot" aria-live={sendet ? 'off' : 'polite'} aria-disabled={sendet} onclick={loeschen}>
					{sicher ? 'Wirklich löschen?' : 'Bereich löschen'}
				</button>
			</div>
			<p class="blatt-fussnote">Die Regeln bleiben, nur die Zuordnung geht weg.</p>
		{/if}
	</form>
</Formblatt>

<style>
	button.zeile {
		cursor: pointer;
	}

	form {
		padding: var(--raum-2) 0 var(--raum-5);
	}

	.spalte {
		overflow-wrap: anywhere;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.klein {
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}

	.haken {
		color: var(--akzent);
		visibility: hidden;
	}

	.haken.an {
		visibility: visible;
	}

	.blatt-knopfzeile[aria-disabled='true'] {
		color: var(--ruhend-inhalt);
		cursor: default;
	}
</style>
