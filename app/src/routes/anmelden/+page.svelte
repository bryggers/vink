<script lang="ts">
	/**
	 * Anmelden mit Benutzername und Passwort (lokale Konten). Ist OIDC
	 * eingerichtet, steht darunter der Knopf dafür. Gibt es nur OIDC,
	 * kommt niemand hierher: Der Server leitet gleich weiter.
	 */
	import { enhance } from '$app/forms';
	import { eingabe } from '#lib/eingabe';
	import { befristen } from '#lib/frist';
	import { am_netz, keine_verbindung } from '#lib/netz';
	import Anmeldeseite from '#lib/components/Anmeldeseite.svelte';
	import Feld from '#lib/components/Feld.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let sendet = $state(false);
</script>

<Anmeldeseite titel="Anmelden">
	{#if data.lokal}
		<form
			method="POST"
			use:eingabe
			use:enhance={({ cancel, controller }) => {
				if (sendet) return cancel();
				sendet = true;
				befristen({ controller });
				return async ({ result, update }) => {
					if (result.type === 'error' && am_netz(result.error)) keine_verbindung();
					else await update({ reset: false });
					sendet = false;
				};
			}}
		>
			<input type="hidden" name="weiter" value={data.weiter} />
			<Feld
				label="Benutzername"
				name="benutzername"
				wert={form?.name ?? ''}
				autocomplete="username"
				autocapitalize="none"
				autocorrect="off"
				spellcheck="false"
				required
			/>
			<Feld label="Passwort" name="passwort" type="password" autocomplete="current-password" enterkeyhint="go" required />
			{#if form?.fehler}
				<p class="meldung" role="alert">{form.fehler}</p>
				<p class="klein">Vergessen? Jemand anders kann dir unter Einstellungen › Personen einen Link zum neuen Passwort erzeugen. Sonst hilft die <a href="https://github.com/bryggers/vink/blob/main/docs/anmeldung.md#niemand-kommt-mehr-hinein" target="_blank" rel="noopener noreferrer external">Anleitung</a>.</p>
			{/if}
			<button type="submit" class="haupt" aria-disabled={sendet}>Anmelden</button>
		</form>
	{/if}
	{#if data.oidc}
		<a class="neben" href={data.oidc.weg} data-sveltekit-reload>Mit {data.oidc.name} anmelden</a>
	{/if}
</Anmeldeseite>
