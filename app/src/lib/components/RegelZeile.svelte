<script lang="ts">
	/**
	 * Eine Regel als Zeile: Zustand als Symbol (nie Farbe
	 * allein), Titel, darunter was gerade los ist und wann sie meldet.
	 * Führt zur Regel.
	 */
	import Kurz from './Kurz.svelte';
	import Symbol from './Symbol.svelte';
	import SchwereSymbol from './SchwereSymbol.svelte';
	import { regel_pfad, wartezeit_text, type RegelKurz } from '#lib/regeln';
	import type { Gewissheit } from '#lib/frische';
	import { SCHWERE, schwere } from '#lib/schwere';
	import { dauer, zeitpunkt } from '#lib/zeit';

	let {
		regel: r,
		jetzt,
		gewiss,
		mit_gruppe = false
	}: { regel: RegelKurz; jetzt: string; /** „Ruhig“ ist sie nur, solange das belegt ist. */ gewiss: Gewissheit; mit_gruppe?: boolean } = $props();

	const ruhe = $derived(gewiss === 'unbekannt' ? 'Stand unbekannt' : gewiss === 'prueft' ? 'Wird geprüft' : r.ungeprueft ? 'Noch nicht geprüft' : 'Ruhig');
	const seit = $derived(r.seit ? dauer(new Date(jetzt).getTime() - new Date(r.seit).getTime()) : null);
	const neben = $derived.by(() => {
		const teile: string[] = [];
		if (r.fehler) teile.push('Gestört');
		if (r.zustand === 'feuert') {
			teile.push(`${r.feuernd > 1 ? `${r.feuernd}\u00a0Alarme aktiv` : 'Aktiv'}${seit ? ` seit ${seit}` : ''}`);
		} else if (r.zustand === 'bahnt') {
			teile.push(`Seit ${seit ?? 'eben'}, meldet ${wartezeit_text(r.wartezeit)}`);
		} else {
			if (r.ungeprueft) teile.push('Noch nicht geprüft');
			teile.push(`${SCHWERE[schwere(r.schwere)].wort}, meldet ${wartezeit_text(r.wartezeit)}`);
		}
		if (r.stumm_bis) teile.push(`stumm bis ${zeitpunkt(r.stumm_bis, new Date(jetzt))}`);
		if (mit_gruppe) teile.push(r.gruppe);
		return teile.join('\u00a0· ');
	});
</script>

<a class="zeile" href={regel_pfad(r)}>
	<span class="zustand">
		{#if r.fehler}
			<span class="gestoert" role="img" aria-label="Gestört"><Symbol name="warnung" groesse="1.35em" /></span>
		{:else if r.zustand === 'feuert'}
			<SchwereSymbol schwere={r.schwere} groesse="1.35em" />
		{:else if r.zustand === 'bahnt'}
			<span class="bahnt" role="img" aria-label="Bahnt sich an"><Symbol name="sanduhr" groesse="1.25em" /></span>
		{:else}
			<span class="ruhig" role="img" aria-label={ruhe}><Symbol name="regeln" groesse="1.25em" /></span>
		{/if}
	</span>
	<div class="inhalt">
		<div class="haupt">{r.titel}</div>
		<div class="neben">
			{#if r.stumm_bis}<span class="mond"><Symbol name="stumm" gefuellt groesse="0.95em" /></span>{/if}<Kurz text={neben} />
		</div>
	</div>
	<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
</a>

<style>
	.zustand {
		flex: none;
		width: max(24px, 1.41em);
		font-size: min(1em, 37px);
		display: grid;
		place-items: center;
		align-self: flex-start;
		padding-top: 1px;
	}

	.bahnt {
		display: inline-flex;
		color: var(--schwere-warnung);
	}

	.gestoert {
		display: inline-flex;
		color: var(--schwere-kritisch);
	}

	.mond {
		color: var(--stumm);
		display: inline-flex;
		vertical-align: -0.12em;
		margin-right: 3px;
	}

	.ruhig {
		display: inline-flex;
		color: var(--text-dritt);
	}
</style>
