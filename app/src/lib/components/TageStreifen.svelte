<script lang="ts">
	/**
	 * 30 kleine Säulen, eine je Tag, heute rechts: wie oft etwas aktiv
	 * war. Auf der Detailseite für eine Alarmart, im Verlauf
	 * für alle. Ein Blick genügt, ob etwas „immer mal wieder“ kommt.
	 *
	 * Barrierefrei als ein Bild mit Zusammenfassung; die Säulen selbst
	 * liest VoiceOver nicht einzeln vor.
	 */
	import { letzte_tage } from '#lib/kalender';

	let {
		je_tag,
		jetzt,
		tage = 30,
		farbe = 'var(--akzent)',
		beschriftung
	}: {
		je_tag: Record<string, number>;
		jetzt: string | number;
		tage?: number;
		farbe?: string;
		/** Was gezählt wird, für VoiceOver: „Alarme je Tag“. */
		beschriftung: string;
	} = $props();

	const saeulen = $derived(letzte_tage(new Date(jetzt), tage).map((tag) => ({ tag, n: je_tag[tag] ?? 0 })));
	const hoechst = $derived(Math.max(1, ...saeulen.map((s) => s.n)));
	const tage_mit = $derived(saeulen.filter((s) => s.n > 0).length);
	const summe = $derived(saeulen.reduce((n, s) => n + s.n, 0));
	const vorlesen = $derived(
		summe === 0
			? `${beschriftung}: nie`
			: `${beschriftung}: ${summe}-mal an ${tage_mit} von ${tage} Tagen`
	);
</script>

<figure class="streifen" role="img" aria-label={vorlesen} style:--farbe={farbe} style:--tage={tage}>
	<div class="saeulen" aria-hidden="true">
		{#each saeulen as s (s.tag)}
			<span class="saeule" class:leer={s.n === 0} style:--h={s.n / hoechst} title="{s.tag}: {s.n}"></span>
		{/each}
	</div>
	<figcaption aria-hidden="true">
		<span>vor {tage}&nbsp;Tagen</span>
		<span>heute</span>
	</figcaption>
</figure>

<style>
	.streifen {
		margin: 0;
		padding: var(--raum-3) var(--raum-4) var(--raum-2);
	}

	.saeulen {
		display: grid;
		grid-template-columns: repeat(var(--tage), 1fr);
		align-items: end;
		gap: 2px;
		height: 36px;
	}

	.saeule {
		height: calc(6px + var(--h) * 30px);
		border-radius: 2px;
		background: var(--farbe);
		transform-origin: bottom;
	}

	.saeule.leer {
		height: 3px;
		background: var(--linie);
	}

	@media (prefers-reduced-motion: no-preference) {
		.saeule:not(.leer) {
			animation: wachsen 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
		}
	}

	@keyframes wachsen {
		from {
			transform: scaleY(0);
		}
	}

	figcaption {
		display: flex;
		justify-content: space-between;
		margin-top: var(--raum-1);
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}
</style>
