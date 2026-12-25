<script lang="ts">
	/**
	 * Was war: die Alarme der letzten 30 Tage nach Tagen, oder – zweites
	 * Segment – jede Mitteilung, so wie sie aufs Handy ging (und ob sie
	 * ankam oder über den Ersatzweg lief).
	 *
	 * Oben ein Streifen mit den Alarmen je Tag und ein Suchfeld, das beide
	 * Ansichten sofort filtert (Name, Text, Labels). Die Suche bleibt beim
	 * Wechsel der Ansicht stehen.
	 */
	import TageStreifen from '#lib/components/TageStreifen.svelte';
	import { suchfeld } from '#lib/eingabe';
	import { SCHWERE, schwere as schwere_von } from '#lib/schwere';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import { ueberschrift, zeile } from '#lib/alarm';
	import { dauer, tag_name, tag_schluessel, uhrzeit } from '#lib/zeit';

	let { data } = $props();

	function nach_tagen<T>(liste: T[], zeit: (x: T) => string) {
		const tage: { schluessel: string; name: string; eintraege: T[] }[] = [];
		const jetzt = new Date(data.jetzt);
		for (const x of liste) {
			const k = tag_schluessel(zeit(x));
			let t = tage.at(-1);
			if (!t || t.schluessel !== k) {
				t = { schluessel: k, name: tag_name(zeit(x), jetzt), eintraege: [] };
				tage.push(t);
			}
			t.eintraege.push(x);
		}
		return tage;
	}

	let suche = $state('');
	const begriffe = $derived(
		suche
			.toLocaleLowerCase('de')
			.split(/\s+/)
			.filter(Boolean)
	);
	const passt = (heu: string) => begriffe.every((b) => heu.includes(b));

	/* Filter nach Schwere: ein Tipp auf eine Kapsel, noch einer hebt ihn auf. */
	type Filter = 'critical' | 'warning' | 'info';
	let filter = $state<Filter | null>(null);
	const FILTER: Filter[] = ['critical', 'warning', 'info'];
	const nach_schwere = (s: string) => filter === null || schwere_von(s) === filter;

	const alarme = $derived(
		begriffe.length === 0
			? data.alarme.filter((a) => nach_schwere(a.schwere))
			: data.alarme.filter((a) => nach_schwere(a.schwere)).filter((a) =>
					passt(
						[ueberschrift(a), zeile(a), a.name, ...Object.values(a.labels)].join(' ').toLocaleLowerCase('de')
					)
				)
	);
	const mitteilungen = $derived(
		begriffe.length === 0
			? data.mitteilungen.filter((m) => nach_schwere(m.schwere))
			: data.mitteilungen.filter((m) => nach_schwere(m.schwere)).filter((m) => passt(`${m.titel} ${m.text}`.toLocaleLowerCase('de')))
	);
	const alarm_tage = $derived(nach_tagen(alarme, (a) => a.beginn));
	const mitteilung_tage = $derived(nach_tagen(mitteilungen, (m) => m.empfangenAm));
	const treffer = $derived(data.ansicht === 'alarme' ? alarme.length : mitteilungen.length);
</script>

<svelte:head><title>Verlauf – Vink</title></svelte:head>

<Seite titel="Verlauf">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	<nav class="segmente" aria-label="Ansicht">
		<a href="/verlauf" aria-current={data.ansicht === 'alarme' ? 'page' : undefined} data-sveltekit-replacestate>
			Alarme
		</a>
		<a
			href="/verlauf?ansicht=mitteilungen"
			aria-current={data.ansicht === 'mitteilungen' ? 'page' : undefined}
			data-sveltekit-replacestate
		>
			Mitteilungen
		</a>
	</nav>

	<search class="suchfeld">
		<Symbol name="suche" groesse="1.05em" />
		<input
			type="search"
			bind:value={suche}
			placeholder="Suchen"
			aria-label="Im Verlauf suchen"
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

	<div class="filter" role="group" aria-label="Nach Schwere filtern">
		{#each FILTER as f (f)}
			<button
				type="button"
				aria-pressed={filter === f}
				style:--farbe={SCHWERE[f].farbe}
				onclick={() => (filter = filter === f ? null : f)}
			>
				<span class="punkt" aria-hidden="true"></span>{SCHWERE[f].mehrzahl}
			</button>
		{/each}
	</div>

	{#if begriffe.length > 0 || filter}
		<p class="treffer" role="status">
			{treffer === 0 ? 'Nichts gefunden' : treffer === 1 ? 'Ein Treffer' : `${treffer} Treffer`}
		</p>
	{/if}

	{#if data.ansicht === 'alarme'}
		{#if begriffe.length === 0 && !filter && data.alarme.length > 0}
			<section class="gruppe">
				<div class="liste streifen-karte">
					<TageStreifen je_tag={data.je_tag} jetzt={data.jetzt} tage={data.tage} beschriftung="Alarme je Tag" />
				</div>
			</section>
		{/if}
		{#if alarm_tage.length === 0 && begriffe.length === 0 && !filter}
			<p class="leer">In den letzten {data.tage} Tagen hat nichts gefeuert.</p>
		{/if}
		{#each alarm_tage as t (t.schluessel)}
			<section class="gruppe">
				<h2>{t.name}</h2>
				<ul class="liste" style:--trenner-links="52px">
					{#each t.eintraege as a (a.id)}
						{@const feuert = a.zustand === 'feuert'}
						<li>
							<a class="zeile" href="/alarm/{a.id}?von=/verlauf">
								<SchwereSymbol schwere={feuert ? a.schwere : 'behoben'} groesse="1.4em" />
								<div class="inhalt">
									<div class="haupt">{ueberschrift(a)}</div>
									<div class="neben">{zeile(a)}</div>
								</div>
								<div class="zeit">
									<span>{uhrzeit(a.beginn)}</span>
									<span class="dauer">
										{#if feuert}feuert{:else if a.ende}{dauer(new Date(a.ende).getTime() - new Date(a.beginn).getTime())}{/if}
									</span>
								</div>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{:else}
		{#if mitteilung_tage.length === 0 && begriffe.length === 0 && !filter}
			<p class="leer">In den letzten {data.tage} Tagen gab es keine Mitteilung.</p>
		{/if}
		{#each mitteilung_tage as t (t.schluessel)}
			<section class="gruppe">
				<h2>{t.name}</h2>
				<ul class="liste" style:--trenner-links="52px">
					{#each t.eintraege as m (m.id)}
						<li>
							<div class="zeile">
								<SchwereSymbol schwere={m.schwere} groesse="1.4em" />
								<div class="inhalt">
									<div class="haupt">{m.titel}</div>
									<div class="neben mehrzeilig">{m.text}</div>
									<div class="weg">
										{#if m.still}
											Bei der Übernahme schon bekannt, nicht gemeldet
										{:else if m.stumm}
											Stummgeschaltet, nicht gemeldet
										{:else if m.ersatz}
											{data.ersatz_name === 'Ersatzweg' ? 'Über den Ersatzweg' : `Über ${data.ersatz_name}`}
										{:else if m.zugestellt > 0}
											An {m.zugestellt} {m.zugestellt === 1 ? 'Gerät' : 'Geräte'}
										{:else}
											<span class="nicht">Nicht zugestellt</span>
										{/if}
									</div>
								</div>
								<div class="zeit"><span>{uhrzeit(m.empfangenAm)}</span></div>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{/if}

	<p class="fuss"><Symbol name="verlauf" groesse="1em" /> Die letzten {data.tage} Tage</p>
</Seite>

<style>
	.filter {
		display: flex;
		gap: var(--raum-2);
		/* Die Reihe rollt seitlich und klemmt deshalb auch oben und unten: Der Platz für die Treffflächen liegt in ihr, der Abstand nach außen wird um dasselbe Maß kleiner. Oben 5 px, darüber fängt schon das Suchfeld an. */
		margin: calc(-1 * var(--raum-2) - 5px) 0 calc(var(--raum-4) - 7px);
		padding-block: 5px 7px;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.filter button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		min-height: 32px;
		padding: 0 var(--raum-3);
		border: 0;
		border-radius: var(--radius-rund);
		background: color-mix(in srgb, var(--text) 8%, transparent);
		color: var(--text);
		font: inherit;
		font-size: var(--unterzeile);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		transition: background-color 0.15s ease, color 0.15s ease;
	}

	/* Trefffläche 44 pt, auch wenn die Kapsel kleiner aussieht. */
	.filter button {
		position: relative;
	}
	.filter button::after {
		content: '';
		position: absolute;
		inset: -5px 0 -7px;
	}

	.filter .punkt {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--farbe);
	}

	.filter button[aria-pressed='true'] {
		background: var(--farbe);
		color: var(--flaeche);
		font-weight: 600;
	}

	.filter button[aria-pressed='true'] .punkt {
		background: var(--flaeche);
	}

	/* Suchfeld wie in iOS: Kapsel, Lupe links, Leeren rechts. */
	.suchfeld {
		display: flex;
		align-items: center;
		gap: var(--raum-2);
		height: 38px;
		margin-bottom: var(--raum-4);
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

	.treffer {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		margin: calc(-1 * var(--raum-2)) var(--raum-1) var(--raum-3);
	}

	.streifen-karte {
		padding-top: var(--raum-1);
	}

	.zeit {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		align-self: flex-start;
		flex: none;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}

	.dauer {
		color: var(--text-zweit);
	}

	/* Unter dem Text stehen Uhrzeit und Dauer nebeneinander. */
	@container style(--ab-ax1: 1px) {
		.zeit {
			flex-flow: row wrap;
			column-gap: 0.6em;
		}
	}

	.mehrzeilig {
		white-space: pre-line;
	}

	.weg {
		margin-top: var(--raum-1);
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}

	.nicht {
		color: var(--schwere-kritisch);
	}

	.leer {
		text-align: center;
		color: var(--text-zweit);
		padding: var(--raum-7) var(--raum-4);
	}

	.fuss {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-dritt);
		margin-top: var(--raum-2);
	}
</style>
