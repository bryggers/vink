<script lang="ts">
	/**
	 * Fehlerseite im Rahmen der App, mit Navigation und einem klaren Weg.
	 * feedback.md / writing.md: sagen, was los ist, und einen Weg anbieten,
	 * ohne Fachbegriffe; der Statuscode nur klein darunter.
	 *
	 * Die Texte der erwarteten Fehler (404, 502, 503) schreibt Vink selbst
	 * und zeigt sie. Unerwartete (500) bekommen einen eigenen Satz statt
	 * des englischen „Internal Error“ von SvelteKit.
	 */
	import { page } from '$app/state';
	import AdressHinweis from '#lib/components/AdressHinweis.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';

	const nicht_da = $derived(page.status === 404);
	// So endet ein Formular unter einer anderen Adresse als `ORIGIN`. AdressHinweis sagt, was fehlt.
	const abgelehnt = $derived(page.status === 403 && Boolean(page.error?.message.startsWith('Cross-site ')));
	const titel = $derived(nicht_da ? 'Das gibt es nicht mehr' : 'Das hat nicht geklappt');
	const eigener_text = $derived(page.status < 500 || page.status === 503 || page.status === 502);
	const text = $derived(
		abgelehnt
			? 'Vink hat das abgelehnt.'
			: eigener_text && page.error?.message
			? page.error.message
			: 'Vink kommt gerade nicht an seine Daten. Gleich erneut versuchen.'
	);

	/** Der Weg zurück passt zur Stelle, an der man war. */
	const ziel = $derived(
		page.url.pathname.startsWith('/regeln')
			? { href: '/regeln', text: 'Zu den Regeln' }
			: page.url.pathname.startsWith('/alarm')
				? { href: '/verlauf', text: 'Zum Verlauf' }
				: { href: '/aktiv', text: 'Zu den aktiven Alarmen' }
	);
</script>

<svelte:head><title>{titel} – Vink</title></svelte:head>

<Seite>
	<div class="fehler">
		<SchwereSymbol schwere="warning" groesse="2.6em" ohne_wort />
		<h1>{titel}</h1>
		<p>{text}</p>
		<AdressHinweis />
		<div class="wege">
			{#if !nicht_da}
				<button type="button" class="haupt" onclick={() => location.reload()}>Neu laden</button>
			{/if}
			<a class:haupt={nicht_da} href={ziel.href}>{ziel.text}</a>
		</div>
		<p class="code">Fehler {page.status}</p>
	</div>
</Seite>

<style>
	.fehler {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: var(--raum-2);
		padding: var(--raum-6) 0 var(--raum-7);
	}

	h1 {
		font-size: var(--titel-2);
		font-weight: 700;
	}

	p {
		color: var(--text-zweit);
		max-width: 24rem;
	}

	.wege {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: var(--raum-2) var(--raum-4);
		margin-top: var(--raum-3);
	}

	.wege a,
	.wege button {
		display: inline-flex;
		align-items: center;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-2);
		border: 0;
		background: none;
		color: var(--akzent);
		font: inherit;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
	}

	.wege .haupt {
		min-height: var(--zeile);
		padding: 0 var(--raum-5);
		border-radius: var(--radius-rund);
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font-weight: 600;
	}

	.code {
		margin-top: var(--raum-2);
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}
</style>
