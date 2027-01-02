<script lang="ts">
	import { dort_oeffnen } from '#lib/adresse';

	/**
	 * Steht Vink unter einer anderen Adresse als der, unter der es
	 * aufgerufen wird (ORIGIN fehlt oder ist falsch), lehnt SvelteKit
	 * jedes Formular mit 403 ab, schon beim ersten Konto. Der Server
	 * schreibt seine Adresse in <html data-adresse>; weicht der Browser
	 * ab, sagt dieser Hinweis, welche Zeile fehlt und wohin sie gehört.
	 * Steht auf den Seiten vor der Anmeldung und auf der Fehlerseite,
	 * auf der ein abgelehntes Formular landet. Ohne Abweichung nichts.
	 */
	let falsch = $state<{ erwartet: string; hier: string } | null>(null);
	$effect(() => {
		const erwartet = document.documentElement.dataset.adresse;
		if (erwartet && !erwartet.startsWith('%') && erwartet !== location.origin) {
			falsch = { erwartet, hier: location.origin };
		}
	});
</script>

{#if falsch}
	<p class="warnung" role="alert">
		Vink ist auf {falsch.erwartet} eingestellt, du hast {falsch.hier} geöffnet. Unter dieser Adresse
		klappt das Anmelden nicht.
		{#if dort_oeffnen(falsch.erwartet, falsch.hier)}
			Öffne stattdessen <a href={falsch.erwartet}>{falsch.erwartet}</a>.
		{:else}
			Trag <code>ORIGIN={falsch.hier}</code> in die .env neben der docker-compose.yml ein und starte Vink
			mit <code>docker compose up -d</code> neu.
		{/if}
	</p>
{/if}

<style>
	.warnung {
		font-size: var(--unterzeile);
		color: var(--schwere-warnung);
		max-width: 26rem;
		overflow-wrap: anywhere;
	}
</style>
