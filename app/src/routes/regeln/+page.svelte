<script lang="ts">
	/**
	 * Regeln: was überhaupt überwacht wird. Alle Alarmregeln aus vmalert
	 * oder Prometheus nach Bereichen, oben, was sich anbahnt (Bedingung
	 * erfüllt, Wartezeit läuft) oder gestört ist, unten die lautesten der
	 * letzten 30 Tage.
	 *
	 * „Bahnt sich an“ kommt nie bei Alertmanager an und löst darum kein
	 * Live-Ereignis aus: Solange die Seite offen ist, fragt sie alle 30
	 * Sekunden nach, dazu Ziehen zum Aktualisieren.
	 *
	 * Mit Suche: über alle Regeln, dann eine flache Liste statt Bereichen.
	 */
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import RegelZeile from '#lib/components/RegelZeile.svelte';
	import Ungewiss from '#lib/components/Ungewiss.svelte';
	import { suchfeld } from '#lib/eingabe';
	import { gewissheit } from '#lib/live.svelte';
	import { nachsehen } from '#lib/nachladen';
	import { alle } from '#lib/uhr.svelte';
	import { bereich_pfad, regel_pfad, regel_schluessel, suchen, zusammenfassung } from '#lib/regeln';

	let { data } = $props();
	let suche = $state('');

	alle(30_000, nachsehen);
	const gewiss = $derived(gewissheit(data.frische));

	const treffer = $derived(suchen(data.regeln, suche));
	const auffaellig = $derived(data.regeln.filter((r) => r.zustand === 'bahnt' || r.fehler));
</script>

<svelte:head><title>Regeln – Vink</title></svelte:head>

<Seite titel="Regeln">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	{#if data.stand === 'fehlt'}
		<div class="leer">
			<span class="symbol"><Symbol name="regeln" groesse="3em" /></span>
			<h2>Noch keine Quelle</h2>
			<p>Hier steht, was überwacht wird und was sich gerade anbahnt. Dafür liest Vink die Alarmregeln aus vmalert oder Prometheus.</p>
			<a class="knopf-voll" href="/einstellungen/quellen">Quelle verbinden</a>
		</div>
	{:else if data.stand === 'stumm'}
		<div class="band warnung" role="status">
			<SchwereSymbol schwere="warning" groesse="1.3em" />
			<p>
				Die Quelle der Regeln antwortet nicht. Ansehen geht gerade nicht, Alarme kommen trotzdem an.
				<a href="/einstellungen/quellen">Verbindung prüfen</a>
			</p>
		</div>
	{:else}
		{#if gewiss === 'sicher'}
			<p class="zusammenfassung" role="status">{zusammenfassung(data.regeln)}</p>
		{:else}
			<!-- „Alle 82 Regeln ruhig“ gilt nicht mehr, wenn niemand nachgefragt hat. -->
			<div class="zusammenfassung"><Ungewiss {gewiss} was="Regeln" /></div>
		{/if}

		<search class="suchfeld">
			<Symbol name="suche" groesse="1.05em" />
			<input
				type="search"
				bind:value={suche}
				placeholder="Regeln durchsuchen"
				aria-label="Regeln durchsuchen"
				autocomplete="off"
				autocorrect="off"
				spellcheck="false"
				autocapitalize="none"
				enterkeyhint="search"
				use:suchfeld={() => (suche = '')}
			/>
			{#if suche}
				<button type="button" class="leeren" aria-label="Suche leeren" onclick={() => (suche = '')}>
					<Symbol name="leeren" groesse="1.05em" />
				</button>
			{/if}
		</search>

		{#if suche.trim()}
			{#if treffer.length}
				<section class="gruppe">
					<h2>{treffer.length === 1 ? '1 Regel' : `${treffer.length} Regeln`}</h2>
					<ul class="liste" style:--trenner-links="52px">
						{#each treffer as r (regel_schluessel(r))}
							<li><RegelZeile regel={r} jetzt={data.jetzt} mit_gruppe /></li>
						{/each}
					</ul>
				</section>
			{:else}
				<p class="nichts">Keine Regel passt zu „{suche.trim()}“.</p>
			{/if}
		{:else}
			{#if auffaellig.length}
				<section class="gruppe">
					<h2>{auffaellig.some((r) => r.fehler) ? 'Auffällig' : 'Bahnt sich an'}</h2>
					<ul class="liste" style:--trenner-links="52px">
						{#each auffaellig as r (regel_schluessel(r))}
							<li><RegelZeile regel={r} jetzt={data.jetzt} mit_gruppe /></li>
						{/each}
					</ul>
					<p class="fuss">
						{#if auffaellig.some((r) => r.zustand === 'bahnt')}Bedingung erfüllt, die Wartezeit der Regel läuft noch. Hält es an, kommt ein Alarm.{/if}
						{#if auffaellig.some((r) => r.fehler)}Gestört: {data.quelle} kann die Regel nicht auswerten, sie würde nicht feuern.{/if}
					</p>
				</section>
			{/if}

			{#if data.bereiche.length}
			<section class="gruppe">
				<h2>Bereiche</h2>
				<ul class="liste">
					{#each data.bereiche as b (b.schluessel)}
						<li>
							<a class="zeile" href={bereich_pfad(b.schluessel)}>
								<span class="haupt">{b.name}</span>
								{#if b.feuernd}
									<span class="marke" class:kritisch={b.kritisch}>{b.feuernd} {b.feuernd === 1 ? 'feuert' : 'feuern'}</span>
								{:else if b.anstehend}
									<span class="marke bahnt">{b.anstehend} bahnt sich an</span>
								{:else if b.gestoert}
									<span class="marke">{b.gestoert} gestört</span>
								{:else}
									<span class="wert">{b.regeln} ruhig</span>
								{/if}
								<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
							</a>
						</li>
					{/each}
				</ul>
				<p class="fuss">
					{#if data.eigene}<a href="/einstellungen/bereiche">Bereiche ordnen</a>{:else}Jede Gruppe ist ein Bereich.
						<a href="/einstellungen/bereiche">Eigene Bereiche anlegen</a>{/if}
				</p>
			</section>
			{/if}

			{#if data.lautest.length}
				<section class="gruppe">
					<h2>Am lautesten · 30 Tage</h2>
					<ul class="liste">
						{#each data.lautest as l (`${l.gruppe}/${l.name}`)}
							<li>
								{#if l.gibt_es}
									<a class="zeile" href={regel_pfad(l)}>
										<span class="haupt">{l.titel}</span>
										<span class="wert">{l.n}-mal</span>
										<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
									</a>
								{:else}
									<div class="zeile">
										<div class="inhalt">
											<div class="haupt">{l.titel}</div>
											<div class="neben">Regel gibt es nicht mehr</div>
										</div>
										<span class="wert">{l.n}-mal</span>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
					<p class="fuss">Regeln, die oft feuern, sind Kandidaten für eine andere Schwelle oder längere Wartezeit.</p>
				</section>
			{/if}

			<p class="hinweis">Alarme, die eine App direkt schickt, haben keine Regel in {data.quelle} und stehen hier nicht.</p>
		{/if}
	{/if}
</Seite>

<style>
	.zusammenfassung {
		margin: calc(-1 * var(--raum-3)) 0 var(--raum-4);
		color: var(--text-zweit);
		font-size: var(--unterzeile);
	}

	.marke {
		flex: none;
		font-size: var(--fussnote);
		font-weight: 600;
		padding: 2px 8px;
		border-radius: var(--radius-rund);
		background: var(--schwere-warnung-leise);
		color: var(--text);
	}

	.marke.kritisch {
		background: var(--schwere-kritisch-leise);
	}

	/* Steht sie unter dem Namen, dann links. */
	@container style(--ab-ax1: 1px) {
		.zeile > .marke {
			margin: 0 auto 0 0;
		}
	}

	.marke.bahnt {
		background: color-mix(in srgb, var(--text) 8%, transparent);
		color: var(--text-zweit);
	}

	.leer {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: var(--raum-2);
		padding: var(--raum-7) var(--raum-4);
	}

	.leer .symbol {
		color: var(--text-dritt);
	}

	.leer h2 {
		font-size: var(--titel-2);
		font-weight: 700;
		margin-top: var(--raum-2);
	}

	.leer p {
		color: var(--text-zweit);
		font-size: var(--hinweis);
		max-width: 24rem;
	}

	.knopf-voll {
		margin-top: var(--raum-3);
		display: inline-flex;
		align-items: center;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-5);
		border-radius: var(--radius-rund);
		background: var(--akzent);
		color: var(--text-auf-akzent);
		font-weight: 600;
		text-decoration: none;
	}

	.nichts,
	.hinweis {
		overflow-wrap: anywhere;
		color: var(--text-zweit);
		font-size: var(--fussnote);
		text-align: center;
		padding: var(--raum-4);
	}

	.hinweis {
		padding-top: 0;
	}

	/* Suchfeld wie im Verlauf: Kapsel, Lupe links, Leeren rechts. */
	.suchfeld {
		display: flex;
		align-items: center;
		gap: var(--raum-2);
		height: 38px;
		margin-bottom: var(--raum-5);
		padding: 0 var(--raum-2) 0 var(--raum-3);
		border-radius: var(--radius-rund);
		background: color-mix(in srgb, var(--text) 8%, transparent);
		color: var(--text-zweit);
	}

	.suchfeld input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: none;
		background: none;
		color: var(--text);
		/* 16 px: darunter zoomt Safari beim Antippen hinein. */
		font: inherit;
		font-size: max(16px, 1em);
		outline: none;
		-webkit-appearance: none;
		appearance: none;
	}

	.suchfeld input::-webkit-search-cancel-button {
		display: none;
	}

	.leeren {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border: none;
		background: none;
		color: var(--text-dritt);
		cursor: pointer;
	}
</style>
