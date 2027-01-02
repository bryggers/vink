<script lang="ts">
	/**
	 * Profil: ein eigenes Bild (im Browser auf 512 px verkleinert) und, bei
	 * einem lokalen Konto, das Passwort. Ohne eigenes Bild zeigt Vink das vom
	 * Anbieter, wenn es eins gibt.
	 */
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { ansagen } from '#lib/ansage';
	import Feld from '#lib/components/Feld.svelte';
	import Plakette from '#lib/components/Plakette.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import { bild_verkleinern } from '#lib/bild';
	import { aktualisieren } from '#lib/nachladen';
	import { befristen } from '#lib/frist';
	import { am_netz, keine_verbindung } from '#lib/netz';
	import { endpunkt_hier } from '#lib/push';

	let { data, form } = $props();
	const ich = $derived(data.benutzer);

	let datei: HTMLInputElement | undefined = $state();
	let laedt = $state(false);
	let bild_fehler = $state<string | null>(null);
	let sendet = $state(false);
	let endpunkt = $state('');
	onMount(async () => (endpunkt = await endpunkt_hier()));

	async function bild_senden(methode: 'POST' | 'DELETE', koerper?: Blob, wer = ich?.id) {
		if (!wer || laedt) return;
		laedt = true;
		bild_fehler = null;
		try {
			const antwort = await fetch(`/benutzerbild/${wer}`, { method: methode, headers: koerper ? { 'content-type': 'image/jpeg' } : {}, body: koerper });
			if (!antwort.ok) throw new Error();
			await aktualisieren();
			ansagen(methode === 'POST' ? 'Foto gesichert.' : 'Foto gelöscht.');
		} catch {
			bild_fehler = methode === 'POST' ? 'Das Foto ließ sich nicht sichern.' : 'Das Foto ließ sich nicht löschen.';
		} finally {
			laedt = false;
			if (datei) datei.value = '';
		}
	}

	async function gewaehlt() {
		const f = datei?.files?.[0];
		const wer = ich?.id;
		if (!f) return;
		let klein: Blob;
		try {
			klein = await bild_verkleinern(f, 512, 0.85);
		} catch {
			bild_fehler = 'Dieses Bild kann Vink nicht lesen.';
			return;
		}
		await bild_senden('POST', klein, wer);
	}

	const fertig = $derived(form && 'beendet' in form ? (form.beendet ?? 0) : null);
	const geaendert_satz = $derived(`Passwort geändert.${fertig === 1 ? ' Ein anderes Gerät wurde abgemeldet.' : fertig ? ` ${fertig} andere Geräte wurden abgemeldet.` : ''}`);
	const fehler_bei = (feld: string) => (form && 'fehler' in form && form.feld === feld ? form.fehler : null);
</script>

<svelte:head><title>Profil – Vink</title></svelte:head>

<Seite titel="Profil" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	<section class="gruppe">
		<div class="liste bild">
			<Plakette anzeigename={ich?.anzeigename} bildUrl={ich?.bild ?? null} groesse={72} />
			<div class="knoepfe">
				<button type="button" class="text-knopf" aria-disabled={laedt} onclick={() => laedt || datei?.click()}>{data.eigenes_bild ? 'Anderes Foto …' : 'Foto wählen …'}</button>
				{#if data.eigenes_bild}
					<button type="button" class="text-knopf rot" aria-disabled={laedt} onclick={() => void bild_senden('DELETE')}>Foto löschen</button>
				{/if}
			</div>
			<input bind:this={datei} type="file" accept="image/*" hidden onchange={() => void gewaehlt()} />
		</div>
		{#if bild_fehler}
			<p class="fuss fehler" role="alert">{bild_fehler}</p>
		{:else if data.anbieter}
			<p class="fuss">Ohne eigenes Foto zeigt Vink das Bild aus {data.anbieter}, wenn es dort eins gibt.</p>
		{/if}
	</section>

	{#if data.lokal}
		<section class="gruppe">
			<h2>Passwort</h2>
			<form
				method="POST"
				action="/einstellungen/profil?/passwort"
				use:enhance={({ formElement, cancel, controller }) => {
					if (sendet) return cancel();
					sendet = true;
					befristen({ controller });
					return async ({ result, update }) => {
						const hier = document.activeElement;
						if (result.type === 'error' && am_netz(result.error)) keine_verbindung('das Passwort');
						// Neu laden muss danach nichts. Ohne Netz ersetzte SvelteKit dabei die Seite, und niemand läse, dass es geklappt hat.
						else await update({ reset: false, refreshAll: false });
						// SvelteKit setzt den Fokus dabei an den Anfang der Seite. Mit Tab ginge es sonst wieder von oben los.
						if (document.activeElement === document.body && hier instanceof HTMLElement && hier.isConnected) hier.focus({ preventScroll: true });
						if (result.type === 'success') formElement.reset();
						// Hinter dem Formular steht es auch. Bis dahin ist es noch weit.
						if (result.type === 'success') ansagen(geaendert_satz);
						// Erst jetzt: Mit den alten Eingaben hieße es sonst, das bisherige Passwort stimme nicht.
						sendet = false;
					};
				}}
			>
				<input type="text" name="benutzername" value={ich?.benutzername ?? ''} autocomplete="username" hidden readonly />
				<input type="hidden" name="endpunkt" value={endpunkt} />
				<Feld label="Bisheriges Passwort" name="alt" type="password" autocomplete="current-password" fehler={fehler_bei('alt')} required />
				<Feld
					label="Neues Passwort"
					name="neu"
					type="password"
					autocomplete="new-password"
					minlength={10}
					hinweis="Mindestens 10 Zeichen."
					fehler={fehler_bei('neu')}
					required
				/>
				<button type="submit" class="haupt" aria-disabled={sendet}>Passwort ändern</button>
			</form>
			<p class="fuss">{fertig !== null ? geaendert_satz : 'Alle anderen Geräte werden dabei abgemeldet und bekommen keine Mitteilungen mehr. Dieses bleibt angemeldet.'}</p>
		</section>
	{:else if data.anbieter}
		<p class="fuss frei">Name, E-Mail und Passwort verwaltet {data.anbieter}. Vink übernimmt Änderungen von dort.</p>
	{/if}
</Seite>

<style>
	.bild {
		display: flex;
		align-items: center;
		gap: var(--raum-4);
		padding: var(--raum-4);
	}

	.knoepfe {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
	}

	.text-knopf {
		border: 0;
		background: none;
		color: var(--akzent);
		font-size: var(--koerper);
		min-height: 36px;
		padding: 0;
		cursor: pointer;
	}

	/* Treffbar 44 px hoch. */
	.text-knopf {
		position: relative;
	}

	.text-knopf::after {
		content: '';
		position: absolute;
		inset: -4px 0;
	}

	.text-knopf.rot {
		color: var(--schwere-kritisch);
	}

	.text-knopf[aria-disabled='true'] {
		color: var(--text-zweit);
		cursor: default;
	}

	form {
		display: flex;
		flex-direction: column;
		gap: var(--raum-3);
	}

	.haupt {
		min-height: var(--zeile);
		border: none;
		border-radius: var(--radius-rund);
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font-weight: 600;
		cursor: pointer;
	}

	.haupt[aria-disabled='true'] {
		background: var(--ruhend);
		color: var(--text-zweit);
		cursor: default;
	}

	.fuss.frei {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: 0 var(--raum-4);
	}

	.fuss.fehler {
		color: var(--schwere-kritisch);
	}
</style>
