<script lang="ts">
	/**
	 * Formblatt „Wartung planen“. Wie „Neues Ereignis“ im Kalender: Anlass
	 * oben, Beginn und Ende als Zeilen mit Datum und Uhrzeit rechts; das
	 * Ende rückt mit, wenn der Beginn sich verschiebt. „Planen“ bleibt
	 * grau, bis alles stimmt. Wer etwas eingegeben hat und das Blatt
	 * wegzieht, wird gefragt (sheets.md: „If people have unsaved changes …
	 * use an action sheet“).
	 *
	 * Die Vorschau rechnet im Browser mit denselben Abgleichern, die der
	 * Server anlegt.
	 */
	import { abgleicher_fuer, passt, pruefen, type Umfeld } from '#lib/wartung';
	import { dauer } from '#lib/zeit';
	import { tick } from '#lib/haptik';
	import Formblatt from './Formblatt.svelte';
	import Aktionsblatt from './Aktionsblatt.svelte';
	import Schalter from './Schalter.svelte';

	let {
		offen = $bindable(false),
		umfeld,
		feuernd,
		onplanen
	}: {
		offen?: boolean;
		/** Bereiche, Regeln und woran die Alarme ihre Gruppe tragen. */
		umfeld: Umfeld;
		feuernd: { titel: string; labels: Record<string, string> }[];
		/** Liefert eine Fehlermeldung oder `null`, wenn es geklappt hat. */
		onplanen: (p: { anlass: string; ab: string; bis: string; alle: boolean; bereiche: string[]; kritisch: boolean }) => Promise<string | null>;
	} = $props();

	let anlass = $state('');
	let ab_tag = $state('');
	let ab_zeit = $state('');
	let bis_tag = $state('');
	let bis_zeit = $state('');
	let alle = $state(true);
	let gewaehlt = $state<string[]>([]);
	let kritisch = $state(false);
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let verwerfen_fragen = $state(false);

	const zwei = (n: number) => String(n).padStart(2, '0');
	const tag = (d: Date) => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
	const zeit = (d: Date) => `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
	const stand = () => JSON.stringify([anlass.trim(), ab_tag, ab_zeit, bis_tag, bis_zeit, alle, gewaehlt, kritisch]);

	/** Vorgabe: morgen 10 bis 12 Uhr – meist kündigt man einen Termin für einen anderen Tag an. */
	let vorgabe = '';
	let letzter_ab = '';
	function zuruecksetzen() {
		const morgen = new Date();
		morgen.setDate(morgen.getDate() + 1);
		anlass = '';
		ab_tag = bis_tag = tag(morgen);
		ab_zeit = '10:00';
		bis_zeit = '12:00';
		alle = true;
		gewaehlt = [];
		kritisch = false;
		fehler = null;
		letzter_ab = `${ab_tag}T${ab_zeit}`;
		vorgabe = stand();
	}

	let war_offen = false;
	$effect.pre(() => {
		if (offen && !war_offen) zuruecksetzen();
		war_offen = offen;
	});

	// Wer den Beginn verschiebt, will meist dieselbe Dauer behalten.
	$effect(() => {
		const neu = `${ab_tag}T${ab_zeit}`;
		const vorher = letzter_ab;
		letzter_ab = neu;
		if (!vorher || vorher === neu || !ab_tag || !ab_zeit) return;
		const ms = new Date(`${bis_tag}T${bis_zeit}`).getTime() - new Date(vorher).getTime();
		if (!(ms > 0)) return;
		const ende = new Date(new Date(neu).getTime() + ms);
		bis_tag = tag(ende);
		bis_zeit = zeit(ende);
	});

	const ab = $derived(new Date(`${ab_tag}T${ab_zeit}`));
	const bis = $derived(new Date(`${bis_tag}T${bis_zeit}`));
	const umfang = $derived({ alle, bereiche: gewaehlt, kritisch });
	const saetze = $derived(abgleicher_fuer(umfang, umfeld));
	const regeln = $derived(umfeld.regeln);
	const problem = $derived(pruefen({ anlass, ab, bis, umfang }));
	/* Ein leerer Anlass wird nicht vorgehalten – „Planen“ bleibt nur grau. */
	const problem_zeigen = $derived(pruefen({ anlass: anlass.trim() || 'x', ab, bis, umfang }));
	/* Steht unter den Zeiten, was die Zeiten betrifft, sonst unter dem Umfang. */
	const problem_zeit = $derived(problem_zeigen && /Beginn|Ende|Tage/.test(problem_zeigen) ? problem_zeigen : null);
	const problem_umfang = $derived(problem_zeigen && !problem_zeit ? problem_zeigen : null);

	const vorschau = $derived.by(() => {
		// Ohne Kenntnis der Schwere zählt jede Regel einmal.
		const getroffen = regeln.filter((r) =>
			saetze.some((s) => passt(s.filter((m) => m.name !== 'severity'), { alertname: r.name, alertgroup: r.gruppe }))
		).length;
		const jetzt_stumm = feuernd.filter((a) => saetze.some((s) => passt(s, a.labels)));
		return { getroffen, jetzt_stumm };
	});
	const laenge = $derived(bis.getTime() - ab.getTime());

	function umschalten(schluessel: string) {
		tick();
		gewaehlt = gewaehlt.includes(schluessel) ? gewaehlt.filter((s) => s !== schluessel) : [...gewaehlt, schluessel];
	}

	function schliessen() {
		if (sendet) return;
		if (stand() !== vorgabe) verwerfen_fragen = true;
		else offen = false;
	}

	async function planen(e: SubmitEvent) {
		e.preventDefault();
		if (problem || sendet) return;
		sendet = true;
		fehler = await onplanen({ anlass: anlass.trim(), ab: ab.toISOString(), bis: bis.toISOString(), alle, bereiche: gewaehlt, kritisch });
		sendet = false;
		if (!fehler) offen = false;
	}

	const heute = tag(new Date());
</script>

<Formblatt {offen} titel="Wartung planen" onschliessen={schliessen}>
	{#snippet links()}
		<button type="button" class="kopfknopf" onclick={schliessen}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="wartung-planen" class="kopfknopf fett" disabled={!!problem || sendet}>
			{sendet ? 'Plant …' : 'Planen'}
		</button>
	{/snippet}

	<form id="wartung-planen" onsubmit={planen} novalidate>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span class="nur-vorlesen">Anlass</span>
				<input
					class="blatt-feld links"
					type="text"
					bind:value={anlass}
					maxlength="80"
					placeholder="Anlass, z. B. Stromausfall"
					autocomplete="off"
					enterkeyhint="done"
				/>
			</label>
		</div>
		<p class="blatt-fussnote">Steht in der Liste und als Kommentar an der Stummschaltung.</p>

		<div class="blatt-karte">
			<div class="blatt-zeile">
				<span id="ab-text">Beginn</span>
				<span class="wann">
					<input type="date" bind:value={ab_tag} min={heute} aria-labelledby="ab-text" />
					<input type="time" bind:value={ab_zeit} step="300" aria-label="Uhrzeit Beginn" />
				</span>
			</div>
			<div class="blatt-zeile">
				<span id="bis-text">Ende</span>
				<span class="wann">
					<input type="date" bind:value={bis_tag} min={ab_tag || heute} aria-labelledby="bis-text" />
					<input type="time" bind:value={bis_zeit} step="300" aria-label="Uhrzeit Ende" />
				</span>
			</div>
		</div>
		<p class="blatt-fussnote" class:blatt-fehler={!!problem_zeit}>
			{#if problem_zeit}{problem_zeit}{:else if laenge > 0}Dauer: {dauer(laenge)}{/if}
		</p>

		<h3 class="blatt-kopf" id="umfang-text">Was stumm ist</h3>
		<div class="blatt-karte">
			<div class="blatt-zeile block">
				<div class="segmente" role="group" aria-labelledby="umfang-text">
					<button type="button" aria-pressed={alle} onclick={() => (alle = true)}>Alle Bereiche</button>
					<button type="button" aria-pressed={!alle} disabled={umfeld.bereiche.length === 0} onclick={() => (alle = false)}>Auswahl</button>
				</div>
				{#if !alle}
					<div class="chips" role="group" aria-label="Bereiche">
						{#each umfeld.bereiche as b (b.schluessel)}
							{@const an = gewaehlt.includes(b.schluessel)}
							<button type="button" role="checkbox" aria-checked={an} class="chip" class:wahl={an} onclick={() => umschalten(b.schluessel)}>
								{b.name}
							</button>
						{/each}
					</div>
				{/if}
			</div>
			<Schalter text="Auch Kritisches" bind:checked={kritisch} />
		</div>
		<p class="blatt-fussnote" class:blatt-fehler={!!fehler || !!problem_umfang} aria-live="polite">
			{#if fehler}
				{fehler}
			{:else if problem_umfang}
				{problem_umfang}
			{:else}
				{#if regeln.length}Trifft {vorschau.getroffen} von {regeln.length} Regeln{#if !kritisch}, Kritisches meldet sich weiter{/if}.{:else if !kritisch}Kritisches
					meldet sich weiter.{/if}
				{#if vorschau.jetzt_stumm.length}
					Gerade feuert davon: {vorschau.jetzt_stumm.map((a) => a.titel).slice(0, 3).join(', ')}{vorschau.jetzt_stumm.length > 3 ? ` und ${vorschau.jetzt_stumm.length - 3} weitere` : ''}.
				{/if}
				Alarme über Vink selbst bleiben laut.
			{/if}
		</p>
	</form>
</Formblatt>

<Aktionsblatt
	offen={verwerfen_fragen}
	nachricht="Diese Wartung ist noch nicht geplant."
	abbrechen_text="Weiter bearbeiten"
	aktionen={[
		{
			text: 'Verwerfen',
			zerstoerend: true,
			tun: () => {
				verwerfen_fragen = false;
				offen = false;
			}
		}
	]}
	onabbrechen={() => (verwerfen_fragen = false)}
/>

<style>
	form {
		padding-top: var(--raum-2);
	}

	.wann {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--raum-3);
		min-width: 0;
	}

	/* Datum und Uhrzeit: Wert in der Akzentfarbe, ohne Kasten – Tippen
	   öffnet die Auswahl des Systems. */
	#wartung-planen .wann input {
		border: none;
		background: none;
		color: var(--akzent);
		font: inherit;
		font-size: var(--koerper);
		font-variant-numeric: tabular-nums;
		text-align: right;
		padding: 0;
		min-width: 0;
		min-height: var(--treffflaeche-eng);
	}

	#wartung-planen .wann input::-webkit-calendar-picker-indicator {
		display: none;
	}

	.blatt-kopf {
		margin: var(--raum-5) 0 var(--raum-1);
		padding: 0 var(--raum-4);
		font-size: var(--fussnote);
		font-weight: 400;
		text-transform: uppercase;
		letter-spacing: 0.02em;
		color: var(--text-zweit);
	}

	/* Eine Zeile, die Segment und Kapseln untereinander trägt. */
	#wartung-planen .block {
		flex-direction: column;
		align-items: stretch;
		gap: 0;
		padding-top: var(--raum-3);
		padding-bottom: var(--raum-3);
	}

	.block .segmente {
		margin: 0;
	}

	/* Kapseln zum An- und Abwählen. */
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--raum-2);
		margin-top: var(--raum-3);
	}

	.chip {
		min-height: var(--treffflaeche-eng);
		padding: 0 var(--raum-3);
		border-radius: var(--radius-rund);
		border: 1px solid var(--linie-stark);
		background: var(--flaeche);
		color: var(--text);
		font-size: var(--unterzeile);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.chip.wahl {
		border: 1.5px solid var(--akzent);
		color: var(--akzent);
		background: var(--akzent-leise);
		font-weight: 600;
	}

	.chip:active {
		opacity: 0.6;
	}
</style>
