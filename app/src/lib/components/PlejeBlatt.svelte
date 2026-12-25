<script lang="ts">
	/**
	 * Verbindung zu Pleje: Adresse und Schlüssel. „Verbinden“ prüft beides,
	 * sichert erst, wenn Pleje antwortet, und meldet Vink dabei auch dort
	 * an. Der gesicherte Schlüssel kommt nie zurück in den Browser.
	 * Aufgebaut wie das Blatt „Verbindungen“ in Pleje und Styr.
	 */
	import Formblatt from './Formblatt.svelte';
	import Schalter from './Schalter.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { nach_safari } from '#lib/nach_safari';
	import { adresse_glatt } from '#lib/verbund';

	let {
		offen,
		url,
		meldet,
		onschliessen,
		ongeaendert
	}: { offen: boolean; url: string | null; meldet: boolean | null; onschliessen: () => void; ongeaendert: () => Promise<unknown> } = $props();

	let adresse = $state('');
	let schluessel = $state('');
	let melden = $state(true);
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let sicher = $state(false);

	/** Führt direkt auf die richtige Seite drüben, sobald die Adresse steht. */
	const ziel = $derived.by(() => {
		const a = adresse_glatt(adresse);
		return a ? `${a}/einstellungen` : null;
	});

	let war_offen = false;
	$effect.pre(() => {
		if (offen && !war_offen) {
			adresse = url ?? '';
			schluessel = '';
			melden = meldet ?? true;
			fehler = null;
			sicher = false;
		}
		war_offen = offen;
	});

	async function senden(was: 'verbinden' | 'trennen', felder: Record<string, string>) {
		if (sendet) return;
		sendet = true;
		fehler = null;
		const r = await aktion<{ gegenseitig?: boolean; grund?: string }>(`/einstellungen/apps?/${was}`, felder);
		if (r.ok) {
			await ongeaendert();
			onschliessen();
			hinweis_zeigen({
				text:
					was === 'trennen' ? 'Pleje getrennt' : r.daten.gegenseitig ? 'Verbunden. Pleje kennt Vink jetzt auch.' : `Verbunden, nur in eine Richtung: ${r.daten.grund}`
			});
		} else fehler = r.fehler;
		sendet = false;
	}

	function verbinden(e: SubmitEvent) {
		e.preventDefault();
		void senden('verbinden', { url: adresse, schluessel, melden: melden ? '1' : '' });
	}

	function trennen() {
		if (!sicher) sicher = true;
		else void senden('trennen', { app: 'pleje' });
	}
</script>

<Formblatt {offen} titel="Pleje" {onschliessen}>
	{#snippet links()}
		<button type="button" class="kopfknopf" onclick={onschliessen}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="pleje-verbinden" class="kopfknopf fett" disabled={sendet || !adresse.trim()}>{sendet ? 'Prüft …' : 'Verbinden'}</button>
	{/snippet}

	<form id="pleje-verbinden" onsubmit={verbinden} oninput={() => (fehler = null)} novalidate>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Server</span>
				<input
					class="blatt-feld"
					type="url"
					inputmode="url"
					bind:value={adresse}
					placeholder="https://pleje.example.net"
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					autocomplete="off"
				/>
			</label>
			<label class="blatt-zeile">
				<span>Schlüssel</span>
				<input class="blatt-feld" type="password" bind:value={schluessel} placeholder={url ? 'unverändert' : 'pleje_…'} autocomplete="off" />
			</label>
		</div>
		<p class="blatt-fussnote" class:blatt-fehler={!!fehler} aria-live="polite">
			{fehler ?? '„Verbinden“ prüft beides und sichert erst, wenn es passt.'}
		</p>

		<div class="blatt-karte">
			<Schalter text="Überfälliges als Alarm" bind:checked={melden} />
		</div>
		<p class="blatt-fussnote">
			Wichtige Aufgaben, die überfällig sind, und leere Batterien ohne Ersatz meldet Pleje dann hierher. Ausschalten, wenn sie schon auf anderem
			Weg ankommen, etwa über Alertmanager.
		</p>

		<h3>So geht’s</h3>
		<div class="blatt-karte">
			<ol class="anleitung">
				<li>Oben die Adresse eintragen, unter der du Pleje öffnest.</li>
				<li>In Pleje auf dein Profilbild tippen, dann auf <strong>Schlüssel</strong>.</li>
				<li>Einen Schlüssel „Vink“ anlegen, der <strong>alles</strong> darf, und kopieren. Pleje zeigt ihn nur dieses eine Mal.</li>
				<li>Oben einsetzen und auf <strong>Verbinden</strong> tippen.</li>
			</ol>
			{#if ziel}
				<a class="blatt-zeile" href={ziel} target="_blank" rel="noopener noreferrer external" onclick={nach_safari}><span>Einstellungen von Pleje</span><span class="auf">Öffnen ↗</span></a>
			{/if}
		</div>
		<p class="blatt-fussnote">Einmal genügt: Vink meldet sich dabei auch bei Pleje an, dort musst du nichts eintragen.</p>

		{#if url}
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile blatt-rot" disabled={sendet} onclick={trennen}>
					{sicher ? 'Wirklich trennen?' : 'Verbindung trennen'}
				</button>
			</div>
		{/if}
	</form>
</Formblatt>

<style>
	form {
		padding-top: var(--raum-2);
	}

	h3 {
		margin: var(--raum-5) 0 var(--raum-2);
		padding: 0 var(--raum-4);
		font-size: var(--fussnote);
		font-weight: 400;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--text-zweit);
	}

	.anleitung {
		margin: 0;
		padding: var(--raum-3) var(--raum-4) var(--raum-3) calc(var(--raum-4) + 1.4em);
		display: grid;
		gap: var(--raum-2);
	}

	.anleitung li::marker {
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}

	a.blatt-zeile {
		color: var(--text);
		text-decoration: none;
	}

	.auf {
		flex: none;
		white-space: nowrap;
		color: var(--akzent);
	}
</style>
