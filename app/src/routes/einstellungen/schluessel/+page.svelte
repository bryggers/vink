<script lang="ts">
	/**
	 * Schlüssel für alles, was mit Vink spricht: Alertmanager, Grafana,
	 * Apps und Skripte. Direkt nach dem Anlegen steht der Schlüssel einmal
	 * da, mit dem fertigen Eintrag zum Kopieren – das ist der Moment, in
	 * dem man ihn braucht.
	 */
	import { invalidateAll } from '$app/navigation';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import Formblatt from '#lib/components/Formblatt.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import { aktion } from '#lib/aktion';
	import { ansagen } from '#lib/ansage';
	import { einrichtung, WOFUER, type Wofuer } from '#lib/einrichtung';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { vor, zeitpunkt } from '#lib/zeit';

	let { data } = $props();

	let blatt = $state(false);
	let wofuer = $state<Wofuer>('alertmanager');
	let name = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let neu = $state<{ wofuer: Wofuer; name: string; klartext: string } | null>(null);
	let widerrufen = $state<{ id: string; name: string } | null>(null);

	const eintrag = $derived(neu ? einrichtung(neu.wofuer, data.adresse, neu.klartext) : null);

	function oeffnen() {
		wofuer = data.schluessel.length ? 'app' : 'alertmanager';
		name = '';
		fehler = null;
		blatt = true;
	}

	async function anlegen(e: SubmitEvent) {
		e.preventDefault();
		if (sendet) return;
		sendet = true;
		const n = name.trim() || WOFUER[wofuer].name;
		const r = await aktion<{ klartext: string }>('/einstellungen/schluessel?/anlegen', { name: n, bereich: WOFUER[wofuer].bereich });
		sendet = false;
		if (!r.ok) {
			fehler = r.fehler;
			return;
		}
		neu = { wofuer, name: n, klartext: r.daten.klartext };
		blatt = false;
		await invalidateAll();
		window.scrollTo({ top: 0 });
		ansagen(`Schlüssel „${n}“ angelegt. Er steht oben, nur dieses eine Mal.`);
	}

	async function weg() {
		const s = widerrufen;
		widerrufen = null;
		if (!s) return;
		const r = await aktion('/einstellungen/schluessel?/widerrufen', { id: s.id });
		hinweis_zeigen({ text: r.ok ? `„${s.name}“ gilt nicht mehr` : r.fehler });
		if (!r.ok) return;
		if (neu?.name === s.name) neu = null;
		await invalidateAll();
	}

	async function kopieren(text: string, was: string) {
		try {
			await navigator.clipboard.writeText(text);
			hinweis_zeigen({ text: `${was} kopiert` });
		} catch {
			hinweis_zeigen({ text: 'Kopieren ging nicht. Zum Markieren lange drücken.' });
		}
	}
</script>

<svelte:head><title>Schlüssel – Vink</title></svelte:head>

<Seite titel="Schlüssel" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	{#if neu && eintrag}
		<section class="gruppe">
			<h2>Neu: {neu.name}</h2>
			<ul class="liste">
				<li><p class="zeile mono">{neu.klartext}</p></li>
				<li>
					<button class="zeile knopf" type="button" onclick={() => kopieren(neu!.klartext, 'Schlüssel')}>Schlüssel kopieren</button>
				</li>
			</ul>
			<p class="fuss warnung">Nur jetzt zu sehen. Vink merkt sich davon nur eine Prüfsumme.</p>
		</section>

		<section class="gruppe">
			<h2>{eintrag.titel}</h2>
			<ul class="liste">
				<li><pre class="eintrag"><code>{eintrag.text}</code></pre></li>
				<li><button class="zeile knopf" type="button" onclick={() => kopieren(eintrag!.text, 'Eintrag')}>Eintrag kopieren</button></li>
			</ul>
			<p class="fuss">{eintrag.hinweis}</p>
		</section>
	{/if}

	<section class="gruppe">
		{#if neu}<h2>Alle</h2>{/if}
		<ul class="liste">
			{#each data.schluessel as s (s.id)}
				<li>
					<div class="zeile">
						<div class="inhalt" {...EIN_SATZ}>
							<div class="haupt">{s.name}</div>
							<div class="neben">
								{s.bereich === 'melden' ? 'Meldet Alarme' : s.bereich === 'lesen' ? 'Liest nur' : 'Voller Zugriff'}&nbsp;· {s.anfang}…&nbsp;·
								<Kurz text={s.zuletztBenutztAm ? `zuletzt ${vor(s.zuletztBenutztAm)}` : `noch nie benutzt, seit ${zeitpunkt(s.angelegtAm)}`} />
							</div>
						</div>
						{#if s.fuer}
							<a class="text-knopf" href="/einstellungen/apps">Apps</a>
						{:else}
							<button class="text-knopf" type="button" aria-label="Widerrufen: {s.name}" onclick={() => (widerrufen = { id: s.id, name: s.name })}>Widerrufen</button>
						{/if}
					</div>
				</li>
			{/each}
			{#if data.fester}
				<li>
					<div class="zeile">
						<div class="inhalt" {...EIN_SATZ}>
							<div class="haupt">EINGANG_SCHLUESSEL</div>
							<div class="neben">Meldet Alarme&nbsp;· fest in der Umgebung</div>
						</div>
					</div>
				</li>
			{/if}
			<li><button class="zeile knopf" type="button" onclick={oeffnen}>Neuer Schlüssel …</button></li>
		</ul>
		<p class="fuss">
			Für jeden Absender einen eigenen: Dann lässt sich einer widerrufen, ohne die anderen zu stören. Ein Schlüssel öffnet keine Seite von Vink.
		</p>
	</section>
</Seite>

<Formblatt offen={blatt} ruht={!name.trim()} tippen titel="Schlüssel" klein onschliessen={() => (blatt = false)}>
	{#snippet links()}
		<button type="button" class="kopfknopf" onclick={() => (blatt = false)}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="neuer-schluessel" class="kopfknopf fett" aria-disabled={sendet}>Anlegen</button>
	{/snippet}
	<form id="neuer-schluessel" onsubmit={anlegen}>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Wofür</span>
				<select bind:value={wofuer}>
					{#each Object.entries(WOFUER) as [k, w] (k)}<option value={k}>{w.wort}</option>{/each}
				</select>
			</label>
			<label class="blatt-zeile">
				<span>Name</span>
				<input class="blatt-feld" type="text" bind:value={name} placeholder={WOFUER[wofuer].name} maxlength="60" autocomplete="off" />
			</label>
		</div>
		{#if fehler}
			<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>
		{:else}
			<p class="blatt-fussnote">{WOFUER[wofuer].erklaerung}</p>
		{/if}
	</form>
</Formblatt>

<Aktionsblatt
	offen={widerrufen !== null}
	nachricht={`„${widerrufen?.name ?? ''}“ hört sofort auf zu gelten. Was darüber noch aktiv ist, gilt als behoben.`}
	aktionen={[{ text: 'Schlüssel widerrufen', zerstoerend: true, tun: () => void weg() }]}
	onabbrechen={() => (widerrufen = null)}
/>

<style>
	.mono,
	.eintrag code {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: var(--unterzeile);
	}

	.mono {
		word-break: break-all;
		user-select: all;
		-webkit-user-select: all;
	}

	/* Code bricht nicht um, er scrollt seitlich. */
	.eintrag {
		margin: 0;
		padding: var(--raum-3) var(--raum-4);
		overflow-x: auto;
		line-height: 1.45;
	}

	.warnung {
		color: var(--signal-knapp) !important;
	}

	.text-knopf {
		border: 0;
		background: none;
		color: var(--schwere-kritisch);
		font-size: var(--unterzeile);
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-1);
		cursor: pointer;
		flex: none;
	}
</style>
