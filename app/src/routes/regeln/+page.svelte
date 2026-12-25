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
	import Leer from '#lib/components/Leer.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import RegelZeile from '#lib/components/RegelZeile.svelte';
	import Ungewiss from '#lib/components/Ungewiss.svelte';
	import { suchfeld } from '#lib/eingabe';
	import { treffer_ansagen } from '#lib/gefunden.svelte';
	import { zweifel_ansagen } from '#lib/lage_ansage.svelte';
	import { gewissheit } from '#lib/live.svelte';
	import { nachsehen } from '#lib/nachladen';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { alle } from '#lib/uhr.svelte';
	import { bereich_pfad, regel_pfad, regel_schluessel, suchen, zusammenfassung } from '#lib/regeln';
	import { EIN_SATZ } from '#lib/vorlesen';

	let { data } = $props();
	let suche = $state('');

	alle(30_000, nachsehen);
	const gewiss = $derived(gewissheit(data.frische));
	const da = $derived(data.stand === 'da');
	neues_ansagen(() => data.stand === 'stumm' && 'Die Quelle der Regeln antwortet nicht.');
	zweifel_ansagen({ gewiss: () => (da ? gewiss : 'sicher'), frische: () => data.frische, was: 'Regeln', satz: () => (da ? zusammenfassung(data.regeln) : '') });

	const treffer = $derived(suchen(data.regeln, suche));
	treffer_ansagen(
		() => suche.trim(),
		() => (treffer.length === 0 ? 'Keine Treffer.' : treffer.length === 1 ? 'Eine Regel.' : `${treffer.length} Regeln.`)
	);
	const auffaellig = $derived(data.regeln.filter((r) => r.zustand === 'bahnt' || r.fehler));
</script>

<svelte:head><title>Regeln – Vink</title></svelte:head>

<Seite titel="Regeln">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	{#if data.stand === 'fehlt'}
		<Leer symbol="regeln" titel="Noch keine Quelle" text="Hier steht, was überwacht wird und was sich gerade anbahnt. Dafür liest Vink die Alarmregeln aus vmalert oder Prometheus.">
			<a class="knopf-voll" href="/einstellungen/quellen">Quelle verbinden</a>
		</Leer>
	{:else if data.stand === 'stumm'}
		<div class="band warnung">
			<SchwereSymbol schwere="warning" groesse="1.3em" ohne_wort />
			<p>
				Die Quelle der Regeln antwortet nicht. Ansehen geht gerade nicht, Alarme kommen trotzdem an.
				<a href="/einstellungen/quellen">Verbindung prüfen</a>
			</p>
		</div>
	{:else}
		{#if gewiss === 'sicher'}
			<p class="zusammenfassung">{zusammenfassung(data.regeln)}</p>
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
					<h2>{treffer.length === 1 ? '1 Regel' : `${treffer.length}\u00a0Regeln`}</h2>
					<ul class="liste" style:--trenner-links="52px">
						{#each treffer as r (regel_schluessel(r))}
							<li><RegelZeile regel={r} jetzt={data.jetzt} {gewiss} mit_gruppe /></li>
						{/each}
					</ul>
				</section>
			{:else}
				<Leer symbol="suche" titel="Keine Treffer" text="Keine Regel passt zu „{suche.trim()}“." />
			{/if}
		{:else}
			{#if auffaellig.length}
				<section class="gruppe">
					<h2>{auffaellig.some((r) => r.fehler) ? 'Auffällig' : 'Bahnt sich an'}</h2>
					<ul class="liste" style:--trenner-links="52px">
						{#each auffaellig as r (regel_schluessel(r))}
							<li><RegelZeile regel={r} jetzt={data.jetzt} {gewiss} mit_gruppe /></li>
						{/each}
					</ul>
					<p class="fuss">
						{#if auffaellig.some((r) => r.zustand === 'bahnt')}Bedingung erfüllt, die Wartezeit der Regel läuft noch. Hält es an, kommt ein Alarm.{/if}
						{#if auffaellig.some((r) => r.fehler)}Gestört: {data.quelle} kann die Regel nicht auswerten, sie würde nichts melden.{/if}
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
									<span class="marke" class:kritisch={b.kritisch}>{b.feuernd}&nbsp;aktiv</span>
								{:else if b.anstehend}
									<span class="marke bahnt">{b.anstehend} bahnt sich an</span>
								{:else if b.gestoert}
									<span class="marke">{b.gestoert} gestört</span>
								{:else if b.ungeprueft}
									<span class="wert">{b.ungeprueft}&nbsp;noch nicht geprüft</span>
								{:else}
									<span class="wert">{b.regeln}&nbsp;{gewiss === 'sicher' ? 'ruhig' : b.regeln === 1 ? 'Regel' : 'Regeln'}</span>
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
					<h2>Am lautesten&nbsp;· 30&nbsp;Tage</h2>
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
									<div class="zeile" {...EIN_SATZ}>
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
					<p class="fuss">Was oft aktiv ist, braucht vielleicht eine andere Schwelle oder eine längere Wartezeit.</p>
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

	.suchfeld {
		margin-bottom: var(--raum-5);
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

	.knopf-voll {
		margin-top: var(--raum-3);
		display: inline-flex;
		align-items: center;
		min-height: var(--zeile);
		padding: 0 var(--raum-5);
		border-radius: var(--radius-rund);
		background: var(--akzent);
		color: var(--text-auf-akzent);
		font-weight: 600;
		text-decoration: none;
	}

	.hinweis {
		overflow-wrap: anywhere;
		color: var(--text-zweit);
		font-size: var(--fussnote);
		text-align: center;
		padding: 0 var(--raum-4) var(--raum-4);
	}
</style>
