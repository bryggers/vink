<script lang="ts">
	/**
	 * Schlüssel für alles, was mit Vink spricht: Alertmanager, Grafana,
	 * Apps und Skripte. Direkt nach dem Anlegen steht der Schlüssel einmal
	 * da, mit dem fertigen Eintrag zum Kopieren – das ist der Moment, in
	 * dem man ihn braucht.
	 */
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import HaFreigaben from '#lib/components/HaFreigaben.svelte';
	import { freigaben_stand } from '#lib/freigaben';
	import Formblatt from '#lib/components/Formblatt.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import { aktion } from '#lib/aktion';
	import { ansagen } from '#lib/ansage';
	import { einrichtung, WOFUER, type Wofuer } from '#lib/einrichtung';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { aktualisieren, klaeren } from '#lib/nachladen';
	import { oeffnungen } from '#lib/oeffnung';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { vor, zeitpunkt } from '#lib/zeit';

	let { data } = $props();

	let blatt = $state(false);
	let wofuer = $state<Wofuer>('alertmanager');
	let name = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	type Neu = { wofuer: Wofuer; name: string; klartext: string };
	/** Eben angelegt, und nur jetzt zu sehen. Meist einer. Kam eine Antwort so spät, dass schon der nächste begonnen war, stehen beide da. */
	let neu = $state.raw<Neu[]>([]);
	/** Was davon schon dastand, als sich das Blatt öffnete. Das macht dem nächsten Platz. */
	let gesehen: Neu[] = [];
	let zugang = $state.raw<(typeof data.schluessel)[number] | null>(null);
	let zuordnen = $state(false);
	let sichert = $state(false);
	let zugangsfehler = $state('');
	let widerrufen = $state<{ id: string; name: string; anfang: string } | null>(null);
	/** Solange nicht klar ist, ob einer angelegt wurde, ruht der Knopf. Warum, steht so lange da, auch wenn jemand weitertippt oder das Blatt inzwischen zu war. */
	let unklar = $state<string | null>(null);

	/** Eine späte Antwort gehört zu der Öffnung, aus der sie kam. */
	const oeffnung = oeffnungen();
	$effect(() => oeffnung.jetzt(blatt));

	function oeffnen() {
		wofuer = data.schluessel.length ? 'app' : 'alertmanager';
		name = '';
		fehler = null;
		sendet = false;
		gesehen = neu;
		blatt = true;
	}

	function felder(form: HTMLFormElement) {
		return Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
	}

	async function sichern(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
		e.preventDefault();
		const s = zugang;
		if (sichert || !s) return;
		sichert = true;
		const r = await aktion('/einstellungen/schluessel?/freigaben', {
			id: s.id, vorher: freigaben_stand(s.freigaben), ...felder(e.currentTarget)
		});
		sichert = false;
		if (!r.ok && zugang === s && !r.unklar) zugangsfehler = r.fehler;
		else {
			if (zugang === s) zugang = null;
			hinweis_zeigen({ text: r.ok ? 'Freigaben gesichert' : r.fehler });
		}
		await aktualisieren();
	}

	async function anlegen(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
		e.preventDefault();
		if (sendet || unklar) return;
		sendet = true;
		const n = name.trim() || WOFUER[wofuer].name;
		const bekannt = new Set(data.schluessel.map((s) => s.id));
		const fuer = wofuer;
		const noch_hier = oeffnung.diese();
		const r = await aktion<{ klartext: string }>('/einstellungen/schluessel?/anlegen', { name: n, bereich: WOFUER[fuer].bereich, wofuer: fuer, ...felder(e.currentTarget) });
		if (!r.ok) {
			if (noch_hier()) fehler = r.fehler;
			else hinweis_zeigen({ text: r.fehler });
			if (r.unklar) {
				// Vielleicht gibt es ihn schon. Bis das klar ist, legt kein zweiter Tipp ihn noch einmal an.
				unklar = r.fehler;
				await klaeren();
				unklar = null;
			}
			const da = r.unklar && data.schluessel.some((s) => s.name === n && !bekannt.has(s.id));
			const satz = `„${n}“ ist angelegt, aber der Schlüssel selbst kam nicht an. Bitte in der Liste widerrufen und neu anlegen.`;
			if (noch_hier()) {
				sendet = false;
				if (da) fehler = satz;
			} else if (da) hinweis_zeigen({ text: satz }, 8000);
			return;
		}
		neu = [{ wofuer: fuer, name: n, klartext: r.daten.klartext }, ...(noch_hier() ? neu.filter((x) => !gesehen.includes(x)) : neu)];
		if (noch_hier()) blatt = sendet = false;
		await aktualisieren();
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
		neu = neu.filter((n) => !n.klartext.startsWith(s.anfang));
		await aktualisieren();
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
	{#each neu as n (n.klartext)}
		{@const eintrag = einrichtung(n.wofuer, data.adresse, n.klartext)}
		<section class="gruppe">
			<h2>Neu: {n.name}</h2>
			<ul class="liste">
				<li><p class="zeile mono">{n.klartext}</p></li>
				<li>
					<button class="zeile knopf" type="button" onclick={() => kopieren(n.klartext, 'Schlüssel')}>Schlüssel kopieren</button>
				</li>
			</ul>
			<p class="fuss warnung">Nur jetzt zu sehen. Vink merkt sich davon nur eine Prüfsumme.</p>
		</section>

		<section class="gruppe">
			<h2>{eintrag.titel}</h2>
			<ul class="liste">
				<li><pre class="eintrag"><code>{eintrag.text}</code></pre></li>
				<li><button class="zeile knopf" type="button" onclick={() => kopieren(eintrag.text, 'Eintrag')}>Eintrag kopieren</button></li>
			</ul>
			<p class="fuss">{eintrag.hinweis}</p>
		</section>
	{/each}

	<section class="gruppe">
		{#if neu.length}<h2>Alle</h2>{/if}
		<ul class="liste">
			{#each data.schluessel as s (s.id)}
				<li>
					<div class="zeile">
						<div class="inhalt" {...EIN_SATZ}>
							<div class="haupt">{s.name}</div>
							<div class="neben">
								{s.freigaben ? 'Eingeschränkt' : s.bereich === 'melden' ? 'Meldet Alarme' : s.bereich === 'lesen' ? 'Liest nur' : 'Voller Zugriff'}&nbsp;· {s.anfang}…&nbsp;·
								<Kurz text={s.zuletztBenutztAm ? `zuletzt ${vor(s.zuletztBenutztAm)}` : `noch nie benutzt, seit ${zeitpunkt(s.angelegtAm)}`} />
							</div>
						</div>
						{#if s.fuer}
							<a class="text-knopf" href="/einstellungen/apps">Apps</a>
						{:else}
							<button class="text-knopf" type="button" aria-label="Widerrufen: {s.name}" onclick={() => (widerrufen = s)}>Widerrufen</button>
						{/if}
					</div>
					{#if s.bereich === 'haushalt' && !s.fuer}
						<button class="zeile knopf" type="button" aria-label="Freigaben für {s.name}, {s.anfang}" aria-disabled={sichert}
							onclick={() => {
								if (sichert) return;
								zugangsfehler = '';
								zuordnen = data.alter_ersatzweg && !s.freigaben;
								zugang = s;
							}}>{s.freigaben ? 'Freigaben ändern' : 'Zugriff einschränken'} …</button>
					{/if}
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

<Formblatt offen={blatt} ruht={!name.trim()} tippen titel="Schlüssel" klein={wofuer !== 'home_assistant'} onschliessen={() => (blatt = false)}>
	{#snippet links()}
		<button type="button" class="kopfknopf" onclick={() => (blatt = false)}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="neuer-schluessel" class="kopfknopf fett" aria-disabled={sendet || !!unklar}>Anlegen</button>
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
		{#if wofuer === 'home_assistant'}
			<HaFreigaben ruht={sendet} />
		{/if}
		{#if fehler ?? unklar}
			<p class="blatt-fussnote blatt-fehler" role="alert">{fehler ?? unklar}</p>
		{:else}
			<p class="blatt-fussnote">{WOFUER[wofuer].erklaerung}</p>
		{/if}
	</form>
</Formblatt>

<Formblatt fragt offen={zugang !== null} titel="Freigaben" onschliessen={() => (zugang = null)}>
	{#snippet links(weg)}
		<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="freigaben" class="kopfknopf fett" aria-disabled={sichert}>Sichern</button>
	{/snippet}
	{#if zugang}
		<form id="freigaben" onsubmit={sichern}>
			<h3>{zugang.name} · {zugang.anfang}…</h3>
			{#if !zugang.freigaben}
				<p class="blatt-fussnote">Mit „Sichern“ gilt dieser Schlüssel nur noch für Home Assistant. Webhooks an Vink und der Abruf von Metriken brauchen dann einen eigenen Schlüssel.</p>
			{/if}
			{#if zuordnen}
				<input type="hidden" name="zuordnen" value="ja" />
				<p class="blatt-fussnote">Der bisherige Ersatzweg von Home Assistant hat noch keinen zugeordneten Schlüssel. Beim Sichern gehört er zu diesem Schlüssel. Lässt du den Ersatzweg aus, trennt Vink ihn.</p>
			{/if}
			<HaFreigaben auswahl={zugang.freigaben ?? undefined} ruht={sichert} />
			{#if zugangsfehler}<p role="alert" class="blatt-fussnote blatt-fehler">{zugangsfehler}</p>{/if}
		</form>
	{/if}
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
