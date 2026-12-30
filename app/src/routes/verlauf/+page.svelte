<script lang="ts" module>
	type Filter = 'critical' | 'warning' | 'info';
	/** Wer einen Treffer öffnet und zurückkommt, soll die Suche so vorfinden, wie sie war. */
	let vorige: { suche: string; filter: Filter | null; gezeigt: { zu: string; zahl: number } } | null = null;
</script>

<script lang="ts">
	/**
	 * Was war: die Alarme der letzten 30 Tage nach Tagen, oder – zweites
	 * Segment – jede Mitteilung, so wie sie aufs Handy ging (und ob sie
	 * ankam oder über den Ersatzweg lief).
	 *
	 * Oben ein Streifen mit den Alarmen je Tag und ein Suchfeld, das beide
	 * Ansichten sofort filtert (Name, Text, Labels). Die Suche bleibt beim
	 * Wechsel der Ansicht stehen.
	 *
	 * Die Liste kommt beim Rollen nach. Gesucht wird trotzdem in allen
	 * 30 Tagen: Mit dem ersten Buchstaben kommt einmal der ganze Rest.
	 */
	import { untrack } from 'svelte';
	import TageStreifen from '#lib/components/TageStreifen.svelte';
	import { kreuz, suchfeld } from '#lib/eingabe';
	import { treffer_ansagen } from '#lib/gefunden.svelte';
	import { SCHWERE, schwere as schwere_von } from '#lib/schwere';
	import Seite from '#lib/components/Seite.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import Leer from '#lib/components/Leer.svelte';
	import ListenEnde from '#lib/components/ListenEnde.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import { ueberschrift, zeile } from '#lib/alarm';
	import { Nachschub, kommt_zurueck, type Nachkommend } from '#lib/nachschub.svelte';
	import { fest } from '#lib/umbruch';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { nach_tagen } from '#lib/tage';
	import { laufende_zeit } from '#lib/uhr.svelte';
	import { dauer, uhrzeit } from '#lib/zeit';

	let { data } = $props();

	// Die Uhr läuft weiter: Bleibt der Verlauf über Nacht offen, hieße am Morgen sonst noch „Heute“, was gestern war.
	const uhr = laufende_zeit(() => data.jetzt);
	const jetzt = $derived(new Date(uhr.ms));

	const nachschub = <Z extends { id: number; stelle: string }>(ansicht: string, erste: () => Z[]) =>
		new Nachschub<Z>({
			zu: () => ansicht,
			erstes: () => ({ zeilen: erste(), weiter: ansicht === data.ansicht ? data.weiter : null }),
			stelle: (z) => z.stelle,
			schluessel: (z) => z.id,
			async holen(vor, bis) {
				const r = await fetch(`/verlauf/mehr?${new URLSearchParams({ ansicht, vor, ...(bis === undefined ? {} : { bis: bis ?? '' }) })}`);
				if (!r.ok) throw new Error(String(r.status));
				return r.json();
			}
		});
	const alarm_liste = nachschub('alarme', () => data.alarme);
	const mitteilung_liste = nachschub('mitteilungen', () => data.mitteilungen);
	const liste = $derived(data.ansicht === 'alarme' ? alarm_liste : mitteilung_liste);

	const war = kommt_zurueck() ? vorige : null;
	let suche = $state(war?.suche ?? '');
	const begriffe = $derived(
		suche
			.toLocaleLowerCase('de')
			.split(/\s+/)
			.filter(Boolean)
	);
	const passt = (heu: string) => begriffe.every((b) => heu.includes(b));

	/* Filter nach Schwere: ein Tipp auf eine Kapsel, noch einer hebt ihn auf. */
	let filter = $state<Filter | null>(war?.filter ?? null);
	const FILTER: Filter[] = ['critical', 'warning', 'info'];
	const nach_schwere = (s: string) => filter === null || schwere_von(s) === filter;

	const gesucht = $derived(begriffe.length > 0 || filter !== null);
	$effect(() => {
		// Nach jedem Versuch noch einmal, bis wirklich alles da ist.
		void liste.runde;
		if (gesucht && liste.mehr) void untrack(() => liste.nachladen(null));
	});

	const alarme = $derived(
		begriffe.length === 0
			? alarm_liste.zeilen.filter((a) => nach_schwere(a.schwere))
			: alarm_liste.zeilen.filter((a) => nach_schwere(a.schwere)).filter((a) =>
					passt(
						[ueberschrift(a), zeile(a), a.name, ...Object.values(a.labels)].join(' ').toLocaleLowerCase('de')
					)
				)
	);
	const mitteilungen = $derived(
		begriffe.length === 0
			? mitteilung_liste.zeilen.filter((m) => nach_schwere(m.schwere))
			: mitteilung_liste.zeilen.filter((m) => nach_schwere(m.schwere)).filter((m) => passt(`${m.titel} ${m.text}`.toLocaleLowerCase('de')))
	);
	const treffer = $derived(data.ansicht === 'alarme' ? alarme.length : mitteilungen.length);
	// „Nichts gefunden“ erst, wenn alles durchsucht ist.
	const treffer_satz = $derived(treffer === 0 ? (liste.mehr ? '\u00a0' : 'Nichts gefunden') : treffer === 1 ? 'Ein Treffer' : `${treffer.toLocaleString('de-DE')} Treffer`);
	const frage = $derived(`${begriffe.join(' ')}|${filter}|${data.ansicht}`);
	treffer_ansagen(
		() => (gesucht && !liste.mehr ? frage : ''),
		() => `${treffer_satz}.`
	);

	/** So viele Zeilen stehen da, beim Rollen werden es mehr. Auch von tausend Treffern baut die Seite nur die ersten. */
	const SCHRITT = 60;
	let gezeigt = $state.raw(war?.gezeigt ?? { zu: '', zahl: SCHRITT });
	const zahl = $derived(gezeigt.zu === frage ? gezeigt.zahl : SCHRITT);
	const ende: Nachkommend = {
		get mehr() {
			return treffer > zahl || liste.mehr;
		},
		get laedt() {
			return liste.laedt;
		},
		get runde() {
			return liste.runde + zahl;
		},
		async nachladen() {
			if (treffer <= zahl) await liste.nachladen();
			if (treffer > zahl) gezeigt = { zu: frage, zahl: zahl + SCHRITT };
		}
	};
	$effect(() => {
		vorige = { suche, filter, gezeigt };
	});
	const alarm_tage = $derived(nach_tagen(alarme.slice(0, zahl), (a) => a.beginn, jetzt));
	const mitteilung_tage = $derived(nach_tagen(mitteilungen.slice(0, zahl), (m) => m.empfangenAm, jetzt));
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
			<button type="button" class="leeren" aria-label="Suche leeren" use:kreuz onclick={() => (suche = '')}>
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

	{#if gesucht}
		<p class="treffer">{treffer_satz}</p>
	{/if}

	{#if data.ansicht === 'alarme'}
		{#if !gesucht && Object.keys(data.je_tag).length > 0}
			<section class="gruppe">
				<div class="liste streifen-karte">
					<TageStreifen je_tag={data.je_tag} jetzt={uhr.ms} tage={data.tage} beschriftung="Alarme" />
				</div>
			</section>
		{/if}
		{#if alarm_tage.length === 0 && !gesucht}
			<Leer titel="Kein Alarm" text="In den letzten {data.tage}&nbsp;Tagen gab es keinen." />
		{/if}
		{#each alarm_tage as t (t.schluessel)}
			<section class="gruppe">
				<h2 class="kopf"><Kurz text={t.name} /></h2>
				<ul class="liste" style:--trenner-links="52px">
					{#each t.eintraege as a (a.id)}
						{@const feuert = a.zustand === 'feuert'}
						<li>
							<a class="zeile" href="/alarm/{a.id}?von=/verlauf">
								<SchwereSymbol schwere={feuert ? a.schwere : 'behoben'} groesse="1.4em" />
								<div class="inhalt">
									<div class="haupt">{ueberschrift(a)}</div>
									<div class="neben">{fest(zeile(a))}</div>
								</div>
								<div class="zeit">
									<span>{uhrzeit(a.beginn)}</span>
									<span class="dauer">
										{#if feuert}aktiv{:else if a.ende}<Kurz text={dauer(new Date(a.ende).getTime() - new Date(a.beginn).getTime())} />{/if}
									</span>
								</div>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{:else}
		{#if mitteilung_tage.length === 0 && !gesucht}
			<Leer symbol="aktiv" titel="Keine Mitteilung" text="In den letzten {data.tage}&nbsp;Tagen gab es keine." />
		{/if}
		{#each mitteilung_tage as t (t.schluessel)}
			<section class="gruppe">
				<h2 class="kopf"><Kurz text={t.name} /></h2>
				<ul class="liste" style:--trenner-links="52px">
					{#each t.eintraege as m (m.id)}
						<li>
							<div class="zeile" {...EIN_SATZ}>
								<!-- „Behoben: …“ steht schon im Titel, und „Vorbei: …“ sagt dasselbe. -->
								<SchwereSymbol schwere={m.schwere} groesse="1.4em" ohne_wort={/^(Behoben|Vorbei): /.test(m.titel)} />
								<div class="inhalt">
									<div class="haupt">{m.titel}</div>
									<div class="neben mehrzeilig">{fest(m.text)}</div>
									<div class="weg">
										{#if m.still}
											Bei der Übernahme schon bekannt, nicht gemeldet
										{:else if m.stumm}
											Stummgeschaltet, nicht gemeldet
										{:else if m.ersatz}
											{data.ersatz_name === 'Ersatzweg' ? 'Über den Ersatzweg' : `Über ${data.ersatz_name}`}
										{:else if m.zugestellt > 0}
											An {m.zugestellt}&nbsp;{m.zugestellt === 1 ? 'Gerät' : 'Geräte'}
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

	<ListenEnde liste={ende} />
	<p class="fuss"><Symbol name="verlauf" groesse="1em" /> Die letzten {data.tage}&nbsp;Tage</p>
</Seite>

<style>
	.suchfeld {
		margin-bottom: var(--raum-3);
	}

	.filter {
		display: flex;
		gap: var(--raum-2);
		/* Bis an den Rand des Schirms, damit nichts mitten auf der Seite abgeschnitten ist. Die Reihe rollt seitlich und klemmt deshalb auch oben
		   und unten: Der Platz für die Treffflächen liegt in ihr, der Abstand nach außen wird um dasselbe Maß kleiner. */
		margin: -5px calc(-1 * var(--seitenrand)) calc(var(--raum-4) - 7px);
		padding: 5px var(--seitenrand) 7px;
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

	.fuss {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		margin-top: var(--raum-2);
	}
</style>
