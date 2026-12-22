<script lang="ts">
	/** Nach dem Abmelden: eine Seite mit einem Knopf, statt gleich wieder zum Anbieter zu leiten. */
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';

	let { data } = $props();
</script>

<svelte:head><title>Abgemeldet – Vink</title></svelte:head>

<Seite>
	<div class="mitte">
		<Symbol name="person" groesse="2.6em" />
		<h1>Abgemeldet</h1>
		<p>Vink ist auf diesem Gerät abgemeldet. Mitteilungen kommen hier nicht mehr an.</p>
		<a class="haupt" href="/anmelden" data-sveltekit-reload>{data.anbieter ? `Mit ${data.anbieter} anmelden` : 'Anmelden'}</a>
	</div>
</Seite>

<style>
	.mitte {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: var(--raum-2);
		color: var(--text-dritt);
	}

	h1 {
		font-size: var(--titel-2);
		font-weight: 700;
		color: var(--text);
	}

	p {
		font-size: var(--hinweis);
		color: var(--text-zweit);
		max-width: 24rem;
	}

	.haupt {
		margin-top: var(--raum-3);
		display: inline-flex;
		align-items: center;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-5);
		border-radius: var(--radius-rund);
		background: var(--akzent);
		color: var(--text-auf-akzent);
		font-weight: 600;
		text-decoration: none;
	}
</style>
