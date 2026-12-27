<script lang="ts">
	/**
	 * Profilbild oben rechts. Am iPhone öffnet es die Einstellungen als
	 * Blatt (EinstellungenBlatt.svelte) und schließt es beim zweiten Tipp
	 * wieder. Ab 768 px führt es auf die Seite.
	 */
	import { navigating, page } from '$app/state';
	import { preloadData, pushState } from '$app/navigation';
	import { als_blatt, blatt_schliessen, frische_adresse } from '#lib/einstellungen';
	import Plakette from './Plakette.svelte';

	const b = $derived(page.data.benutzer as { anzeigename: string; bild: string | null } | null);
	const offen = $derived(!!page.state.einstellungen);

	/** Schon beim Aufsetzen des Fingers laden, damit das Blatt sofort kommt. */
	function vorladen() {
		if (als_blatt()) void preloadData(frische_adresse()).catch(() => {});
	}

	async function tippen(e: MouseEvent) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || !als_blatt()) return;
		e.preventDefault();
		// Schon gewünscht, aber die Daten sind noch unterwegs: Der zweite Tipp nähme es sonst zurück, ehe etwas zu sehen war.
		if (offen) return document.documentElement.classList.contains('einstellungen-offen') ? blatt_schliessen() : undefined;
		// Geht gerade noch eine Seite auf, erst sie: Sonst läge das Blatt unter ihrer Adresse über der davor. Kam sie nicht oder tippte jemand weiter, hat sich der Wunsch erledigt.
		const ging = (await navigating.complete?.then(() => true, () => false)) ?? true;
		if (ging && !navigating.to && !page.state.einstellungen) pushState('', { einstellungen: true });
	}
</script>

<a
	class="knopf"
	class:offen
	href="/einstellungen"
	data-avatar
	data-sveltekit-preload-data="false"
	aria-label={offen ? 'Einstellungen schließen' : `Angemeldet als ${b?.anzeigename ?? ''}. Einstellungen`}
	aria-expanded={offen}
	onpointerdown={vorladen}
	onclick={tippen}
>
	<Plakette anzeigename={b?.anzeigename} bildUrl={b?.bild ?? null} groesse={32} />
</a>

<style>
	.knopf {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: var(--treffflaeche);
		height: var(--treffflaeche);
		border-radius: var(--radius-rund);
		-webkit-tap-highlight-color: transparent;
		transition: transform 0.15s ease;
	}

	.knopf:active {
		transform: scale(0.9);
	}

	/* Über dem Blatt, mit Ring: Es gehört jetzt zum Kopf des Blatts. */
	.knopf.offen {
		z-index: 32;
	}

	/* Zieht man das Blatt hinaus, geht der Ring erst, wenn es weg ist. Allein dort oben fiele das auf. */
	.knopf > :global(:first-child) {
		transition: box-shadow 0.2s ease;
	}

	.knopf.offen > :global(:first-child) {
		box-shadow:
			0 0 0 2px var(--flaeche-tief),
			0 0 0 4px var(--akzent);
	}

	/* iPad und Mac: Das Profil steht unten in der Seitenleiste (Layout). */
	@media (min-width: 768px) and (min-height: 500px) {
		.knopf {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.knopf,
		.knopf > :global(:first-child) {
			transition: none;
		}
	}
</style>
