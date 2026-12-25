<script lang="ts">
	/**
	 * Profil: ein eigenes Bild (im Browser auf 512 px verkleinert) und, bei
	 * einem lokalen Konto, das Passwort. Ohne eigenes Bild zeigt Vink das vom
	 * Anbieter, wenn es eins gibt.
	 */
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import Feld from '#lib/components/Feld.svelte';
	import Plakette from '#lib/components/Plakette.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import { bild_verkleinern } from '#lib/bild';
	import { am_netz, keine_verbindung } from '#lib/netz';

	let { data, form } = $props();
	const ich = $derived(data.benutzer);

	let datei: HTMLInputElement | undefined = $state();
	let laedt = $state(false);
	let bild_fehler = $state<string | null>(null);
	let sendet = $state(false);

	async function bild_senden(methode: 'POST' | 'DELETE', koerper?: Blob, wer = ich?.id) {
		if (!wer) return;
		laedt = true;
		bild_fehler = null;
		try {
			const antwort = await fetch(`/benutzerbild/${wer}`, { method: methode, headers: koerper ? { 'content-type': 'image/jpeg' } : {}, body: koerper });
			if (!antwort.ok) throw new Error();
			await invalidateAll();
		} catch {
			bild_fehler = methode === 'POST' ? 'Das Foto ließ sich nicht sichern.' : 'Das Foto ließ sich nicht entfernen.';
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
	const fehler_bei = (feld: string) => (form && 'fehler' in form && form.feld === feld ? form.fehler : null);
</script>

<svelte:head><title>Profil – Vink</title></svelte:head>

<Seite titel="Profil" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	<section class="gruppe">
		<div class="liste bild">
			<Plakette anzeigename={ich?.anzeigename} bildUrl={ich?.bild ?? null} groesse={72} />
			<div class="knoepfe">
				<button type="button" class="text-knopf" disabled={laedt} onclick={() => datei?.click()}>{data.eigenes_bild ? 'Anderes Foto …' : 'Foto wählen …'}</button>
				{#if data.eigenes_bild}
					<button type="button" class="text-knopf rot" disabled={laedt} onclick={() => void bild_senden('DELETE')}>Foto entfernen</button>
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
				use:enhance={({ formElement }) => {
					sendet = true;
					return async ({ result, update }) => {
						if (result.type === 'error' && am_netz(result.error)) keine_verbindung('das Passwort');
						else await update({ reset: false });
						if (result.type === 'success') formElement.reset();
						// Erst jetzt: Mit den alten Eingaben hieße es sonst, das bisherige Passwort stimme nicht.
						sendet = false;
					};
				}}
			>
				<input type="text" name="benutzername" value={ich?.benutzername ?? ''} autocomplete="username" hidden readonly />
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
				<button type="submit" class="haupt" disabled={sendet}>Passwort ändern</button>
			</form>
			<p class="fuss" role="status">
				{#if fertig !== null}
					Passwort geändert.{fertig === 1 ? ' Ein anderes Gerät wurde abgemeldet.' : fertig > 1 ? ` ${fertig} andere Geräte wurden abgemeldet.` : ''}
				{:else}
					Alle anderen Geräte werden dabei abgemeldet, dieses bleibt angemeldet.
				{/if}
			</p>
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

	.text-knopf:disabled {
		opacity: 0.5;
	}

	.text-knopf.rot {
		color: var(--zerstoerend);
	}

	form {
		display: flex;
		flex-direction: column;
		gap: var(--raum-3);
	}

	.haupt {
		min-height: var(--treffflaeche);
		border: none;
		border-radius: var(--radius-rund);
		background: var(--akzent);
		color: var(--text-auf-akzent);
		font-weight: 600;
		cursor: pointer;
	}

	.fuss.frei {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: 0 var(--raum-4);
	}

	.fuss.fehler {
		color: var(--zerstoerend);
	}
</style>
