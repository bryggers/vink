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
	import { EIN_SATZ } from '#lib/vorlesen';
	import { nach_safari } from '#lib/nach_safari';
	import { gelesen, nachfragen } from '#lib/tippen';
	import { adresse_glatt, im_browser_erreichbar } from '#lib/verbund';

	let {
		offen,
		url,
		vorschlag = null,
		meldet,
		onschliessen,
		ongeaendert
	}: { offen: boolean; url: string | null; /** Dort antwortet es, nur verbunden ist es noch nicht. */ vorschlag?: string | null; meldet: boolean | null; onschliessen: () => void; ongeaendert: () => Promise<unknown> } = $props();

	let adresse = $state('');
	let schluessel = $state('');
	let melden = $state(true);
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let sicher = $state(false);

	/** Führt direkt auf die richtige Seite drüben, sobald die Adresse steht. */
	const ziel = $derived.by(() => {
		const a = adresse_glatt(adresse);
		return a && im_browser_erreichbar(a) ? `${a}/einstellungen` : null;
	});

	let war_offen = false;
	$effect.pre(() => {
		if (offen && !war_offen) {
			adresse = url ?? vorschlag ?? '';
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
					was === 'trennen' ? (r.daten.grund ?? 'Pleje getrennt') : r.daten.gegenseitig ? 'Verbunden. Pleje kennt Vink jetzt auch.' : `Verbunden, nur in eine Richtung: ${r.daten.grund}`
			});
		} else fehler = r.fehler;
		sendet = false;
	}

	function verbinden(e: SubmitEvent) {
		e.preventDefault();
		void senden('verbinden', { url: adresse, schluessel, melden: melden ? '1' : '' });
	}

	/** Jeder Schritt ist ein Halt, sonst wäre es auch jede Nummer. Bricht die Zeile vor dem fetten Wort um, läse Safari „aufVerbinden“, deshalb steht der Satz noch einmal als Name da. */
	const schritt = (li: HTMLElement) => li.setAttribute('aria-label', li.textContent!.replace(/\s+/g, ' ').trim());

	function trennen() {
		if (!sicher) sicher = nachfragen();
		else if (gelesen()) void senden('trennen', { app: 'pleje' });
	}
</script>

<Formblatt fragt {offen} titel="Pleje" {onschliessen}>
	{#snippet links(weg)}
		<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="pleje-verbinden" class="kopfknopf fett" disabled={!adresse.trim()} aria-disabled={sendet}>{sendet ? 'Prüft …' : 'Verbinden'}</button>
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
		{#if fehler}
			<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>
		{:else}
			<p class="blatt-fussnote">„Verbinden“ prüft beides und sichert erst, wenn es passt.</p>
		{/if}

		<div class="blatt-karte">
			<Schalter text="Überfälliges als Alarm" bind:checked={melden} />
		</div>
		<p class="blatt-fussnote">
			Wichtige Aufgaben, die überfällig sind, und leere Batterien ohne Ersatz meldet Pleje dann hierher. Ausschalten, wenn sie schon auf anderem
			Weg ankommen, etwa über Alertmanager.
		</p>

		<h3 class="blatt-kopf">So geht’s</h3>
		<div class="blatt-karte">
			<ol class="anleitung">
				<li {...EIN_SATZ} use:schritt>Die Adresse eintragen, unter der Vink Pleje erreicht. Bei der Home-Assistant-App den freigegebenen Port verwenden, etwa http://192.168.1.20:3100.</li>
				<li {...EIN_SATZ} use:schritt>In Pleje auf dein Profilbild tippen, dann auf <strong>Schlüssel</strong>.</li>
				<li {...EIN_SATZ} use:schritt>Einen Schlüssel „Vink“ anlegen, der <strong>alles</strong> darf, und kopieren. Pleje zeigt ihn nur dieses eine Mal.</li>
				<li {...EIN_SATZ} use:schritt>Oben einsetzen und auf <strong>Verbinden</strong> tippen.</li>
			</ol>
			{#if ziel}
				<a class="blatt-zeile" href={ziel} target="_blank" rel="noopener noreferrer external" onclick={nach_safari}><span>Einstellungen von Pleje</span><span class="auf">Öffnen <span aria-hidden="true">↗</span></span></a>
			{/if}
		</div>
		<p class="blatt-fussnote">Einmal genügt: Vink meldet sich dabei auch bei Pleje an, dort musst du nichts eintragen.</p>

		{#if url}
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile blatt-rot" aria-live={sendet ? 'off' : 'polite'} aria-disabled={sendet} onclick={trennen}>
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
