<script lang="ts">
	/**
	 * Bereiche: Gruppen von Regeln unter eigenen Namen (lib/bereiche.ts).
	 * Eine Zeile öffnet das Blatt mit Name und Gruppen; eine Gruppe gehört
	 * immer nur einem Bereich und wandert, wenn man sie woanders wählt.
	 */
	import { invalidateAll } from '$app/navigation';
	import Formblatt from '#lib/components/Formblatt.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { aktion } from '#lib/aktion';
	import type { Bereich } from '#lib/bereiche';
	import { spuerbar } from '#lib/haptik';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';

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
		offen = true;
	}

	function umschalten(g: string) {
		gewaehlt = gewaehlt.includes(g) ? gewaehlt.filter((x) => x !== g) : [...gewaehlt, g];
	}

	async function senden(was: string, felder: Record<string, string>, danach?: string) {
		if (sendet) return;
		sendet = true;
		fehler = null;
		const r = await aktion(`/einstellungen/bereiche?/${was}`, { ...(id ? { id } : {}), ...felder });
		sendet = false;
		if (!r.ok) {
			fehler = r.fehler;
			return;
		}
		await invalidateAll();
		if (danach) {
			offen = false;
			hinweis_zeigen({ text: danach });
		}
	}

	function sichern(e: SubmitEvent) {
		e.preventDefault();
		void senden('sichern', { name, gruppen: JSON.stringify(gewaehlt), label_name, label_wert }, `„${name.trim()}“ gesichert`);
	}

	function loeschen() {
		if (!sicher) sicher = true;
		else void senden('loeschen', {}, `„${name}“ gelöscht`);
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
					<button class="zeile" type="button" aria-haspopup="dialog" onclick={() => oeffnen(b)}>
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

<Formblatt {offen} titel={id ? 'Bereich' : 'Neuer Bereich'} onschliessen={() => (offen = false)}>
	{#snippet links()}
		<button type="button" class="kopfknopf" onclick={() => (offen = false)}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="bereich" class="kopfknopf fett" disabled={sendet || !name.trim()}>Sichern</button>
	{/snippet}
	<form id="bereich" onsubmit={sichern} oninput={() => (fehler = null)} novalidate>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span class="nur-vorlesen">Name</span>
				<input class="blatt-feld links" type="text" bind:value={name} placeholder="Name, z. B. Netzwerk" maxlength="40" autocomplete="off" />
			</label>
		</div>
		{#if fehler}<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>{/if}

		<h3 class="kopf">Gruppen</h3>
		{#if data.gruppen.length}
			<div class="blatt-karte">
				{#each data.gruppen as g (g.gruppe)}
					{@const an = gewaehlt.includes(g.gruppe)}
					<button type="button" class="blatt-zeile blatt-knopfzeile" role="checkbox" use:spuerbar aria-checked={an} onclick={() => umschalten(g.gruppe)}>
						<span class="spalte">
							<span>{g.name}</span>
							<span class="klein">
								{g.regeln === 0 ? 'gerade keine Regeln' : g.regeln === 1 ? '1 Regel' : `${g.regeln} Regeln`}{#if woanders.has(g.gruppe)}, jetzt in „{woanders.get(g.gruppe)}“{/if}
							</span>
						</span>
						<span class="haken" class:an aria-hidden="true"><Symbol name="haken" groesse="1.1em" /></span>
					</button>
				{/each}
			</div>
		{:else}
			<p class="blatt-fussnote">Noch keine. Die Gruppen kommen aus den Regeln, siehe Einstellungen › Quellen.</p>
		{/if}

		<h3 class="kopf">Alarme ohne Regel</h3>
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
		<p class="blatt-fussnote">Freiwillig: Alarme mit diesem Label gehören bei einer Wartung mit dazu, auch wenn ein anderes Programm sie schickt.</p>

		{#if id}
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile" disabled={sendet || stelle <= 0} onclick={() => void senden('verschieben', { um: '-1' })}>Weiter nach oben</button>
				<button type="button" class="blatt-zeile blatt-knopfzeile" disabled={sendet || stelle === data.bereiche.length - 1} onclick={() => void senden('verschieben', { um: '1' })}>
					Weiter nach unten
				</button>
			</div>
			<p class="blatt-fussnote">Steht an Stelle {stelle + 1} von {data.bereiche.length}.</p>
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile blatt-rot" disabled={sendet} onclick={loeschen}>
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

	.kopf {
		margin: var(--raum-5) 0 var(--raum-1);
		padding: 0 var(--raum-4);
		font-size: var(--fussnote);
		font-weight: 400;
		text-transform: uppercase;
		letter-spacing: 0.02em;
		color: var(--text-zweit);
	}

	/* Die Knopfzeilen des Blatts bringen keine eigene Trennlinie mit. */
	button.blatt-zeile + button.blatt-zeile {
		border-top: 0.5px solid var(--linie);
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

	.blatt-knopfzeile:disabled {
		color: var(--ruhend-inhalt);
		cursor: default;
	}
</style>
