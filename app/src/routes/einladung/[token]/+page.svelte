<script lang="ts">
	import Anmeldeseite from '#lib/components/Anmeldeseite.svelte';
	import Kontoformular from '#lib/components/Kontoformular.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

{#if data.meldung}
	<Anmeldeseite titel="Einladung gilt nicht" text={data.meldung}>
		<a class="neben" href="/anmelden" data-sveltekit-reload>Zur Anmeldung</a>
	</Anmeldeseite>
{:else if data.angemeldet}
	<Anmeldeseite
		titel="Einladung zu Vink"
		text="Du bist schon als {data.angemeldet} angemeldet. Die Einladung ist für eine neue Person: Gib den Link weiter, statt ihn hier zu öffnen."
	>
		<a class="neben" href="/">Zu Vink</a>
	</Anmeldeseite>
{:else}
	<Anmeldeseite
		titel="Einladung zu Vink"
		text={data.lokal
			? 'Leg dein Konto an. Mit Benutzername und Passwort meldest du dich danach an.'
			: `Melde dich mit ${data.oidc?.name} an, um die Einladung anzunehmen.`}
	>
		{#if data.lokal}
			<Kontoformular {form} />
		{/if}
		{#if data.oidc}
			<a class={data.lokal ? 'neben' : 'haupt'} href={data.oidc.weg} data-sveltekit-reload>
				Mit {data.oidc.name} annehmen
			</a>
		{/if}
	</Anmeldeseite>
{/if}
