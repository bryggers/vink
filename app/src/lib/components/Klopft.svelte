<script lang="ts">
	/**
	 * Es klopft: Pleje möchte sich verbinden (lib/server/klopfen.ts). Die Frage kommt mit dem Rahmen jeder Seite und steht
	 * deshalb da, egal wo man Vink öffnet, meist nach einem Tipp auf die Mitteilung. Wer sie beiseite legt, wird zu dieser Zahl nicht
	 * noch einmal gefragt.
	 */
	import Klopfblatt from './Klopfblatt.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { TEXTE } from '#lib/klopfen';
	import { NAMEN } from '#lib/nachbar';
	import { aktualisieren, nachladen } from '#lib/nachladen';
	import type { Gast } from '#lib/server/klopfen';

	/* Mit Vorgabe: Nach dem Zurückspielen einer älteren Fassung fragt eine offene Seite noch einen Server, der das nicht kennt. */
	let { gaeste = [] }: { gaeste?: Gast[] } = $props();

	/** Was gerade dasteht, auch noch beim Hinausfahren. */
	let frage = $state<Gast | null>(null);
	let offen = $state(false);
	let fertig = $state(false);
	let sendet = $state(false);
	/** Beiseitegelegt. */
	const weg = new Set<number>();

	/* Solange eine Frage dasteht, tritt keine andere an ihre Stelle: „Erlauben“ träfe sonst die falsche App. Erst geht das Blatt ganz zu. */
	$effect(() => {
		if (offen) {
			if (!sendet && !fertig && !gaeste.some((g) => g.nr === frage?.nr)) offen = false;
		} else if (!frage) {
			const naechste = gaeste.find((g) => !weg.has(g.nr));
			if (naechste) [frage, offen] = [naechste, true];
		}
	});

	async function antworten(was: 'erlauben' | 'ablehnen') {
		if (sendet || !frage) return;
		sendet = true;
		const { app, nr } = frage;
		const r = await aktion(`/einstellungen/apps?/klopfen_${was}`, { app, nr: String(nr) });
		if (!r.ok) hinweis_zeigen({ text: r.fehler }, 5000);
		else if (was === 'erlauben') fertig = true;
		// Ging es nicht, bleibt die Frage, solange der Server sie noch hat.
		await nachladen();
		sendet = false;
		// Ist gerade „Apps“ offen, steht dort dann auch, dass sie verbunden sind.
		if (fertig) void aktualisieren();
	}
	function schliessen() {
		if (sendet) return;
		if (frage) weg.add(frage.nr);
		offen = false;
	}
</script>

{#if frage}
	{@const name = NAMEN[frage.app]}
	<Klopfblatt
		{offen}
		von={frage.app}
		bei="vink"
		titel={fertig ? `${name} und Vink kennen sich` : `${name} möchte sich verbinden`}
		satz={fertig ? TEXTE[frage.app].danach : `Steht diese Zahl auch in ${name}?`}
		zahl={fertig ? null : frage.zahl}
		klopft={!fertig}
		{fertig}
		onschliessen={schliessen}
		onweg={() => ([frage, fertig] = [null, false])}
	>
		{#if fertig}
			<button type="button" class="erlauben" onclick={schliessen}>Fertig</button>
		{:else}
			<ul>
				<li><span>{name} darf hier</span><span class="neben">{TEXTE[frage.app].hier}</span></li>
				<li><span>Vink darf dort</span><span class="neben">{TEXTE[frage.app].dort}</span></li>
			</ul>
			<p class="ort">{frage.ort}</p>
			<button type="button" class="erlauben" aria-disabled={sendet} onclick={() => void antworten('erlauben')}>{sendet ? 'Einen Augenblick …' : 'Erlauben'}</button>
			<button type="button" class="leise" aria-disabled={sendet} onclick={() => void antworten('ablehnen')}>Nicht erlauben</button>
		{/if}
	</Klopfblatt>
{/if}

<style>
	li {
		position: relative;
		display: grid;
		gap: 2px;
		padding: var(--raum-3) var(--raum-4);
	}

	li + li::before {
		content: '';
		position: absolute;
		top: 0;
		right: var(--raum-4);
		left: var(--raum-4);
		border-top: 0.5px solid var(--linie);
	}

	.neben {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}

	.ort {
		margin: var(--raum-2) 0 0;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		/* Kein Trennstrich: Er sähe aus, als gehörte er zur Adresse. */
		hyphens: none;
		overflow-wrap: anywhere;
	}
</style>
