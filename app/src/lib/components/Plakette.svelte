<script lang="ts">
	/**
	 * Rundes Profilbild mit Rückfall auf die Initiale. Das
	 * Bild kommt aus Vinks eigener Datenbank (/benutzerbild/[id]).
	 * Lädt es nicht, zeigt die Plakette still die Initiale statt eines
	 * kaputten Bildes.
	 */
	let {
		anzeigename,
		bildUrl = null,
		groesse = 32
	}: { anzeigename?: string; bildUrl?: string | null; groesse?: number } = $props();

	let gescheitert = $state<string | null>(null);
	const initiale = $derived((anzeigename ?? '?').trim().charAt(0).toUpperCase() || '?');
	const zeige_bild = $derived(Boolean(bildUrl) && gescheitert !== bildUrl);
</script>

<span class="plakette" style:--mass="{groesse}px">
	{#if zeige_bild}
		<img src={bildUrl} alt="" onerror={() => (gescheitert = bildUrl ?? null)} />
	{:else}
		<!-- Die Initiale steht für das fehlende Foto, deshalb aus CSS
		     statt als Text (WCAG 2.5.3). -->
		<span class="initiale" aria-hidden="true" data-initiale={initiale}></span>
	{/if}
</span>

<style>
	.plakette {
		display: grid;
		place-items: center;
		flex: none;
		width: var(--mass);
		height: var(--mass);
		border-radius: var(--radius-rund);
		background: var(--akzent);
		overflow: hidden;
		box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 0.08);
	}

	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.initiale {
		color: var(--text-auf-akzent, #fff);
		font-size: calc(var(--mass) * 0.42);
		font-weight: 600;
		line-height: 1;
	}

	.initiale::before {
		content: attr(data-initiale);
		content: attr(data-initiale) / '';
	}
</style>
