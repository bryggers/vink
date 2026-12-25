<script lang="ts">
	/**
	 * Verlaufskurve eines Alarms: Messwert aus Prometheus oder VictoriaMetrics,
	 * Schwelle der Regel gestrichelt, die Zeit, in der der Alarm aktiv ist,
	 * getönt. Darunter der Zeitbereich als Segment.
	 *
	 * Eigenes SVG ohne Bibliothek, wie der Tagesstreifen. Für VoiceOver
	 * ein Bild mit einer Zusammenfassung in Worten; Farbe trägt nichts
	 * allein (Schwelle beschriftet, Tönung zusätzlich durch die senkrechte
	 * Linie am Beginn).
	 */
	import { untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { TZ } from '$app/env/public';
	import { wert_text } from '#lib/ausdruck';
	import { BEREICHE_ZEIT, ZEITBEREICHE, type Kurve, type Zeitbereich } from '#lib/kurve';
	import { keine_verbindung } from '#lib/netz';
	import { uhrzeit, tag_schluessel } from '#lib/zeit';

	let {
		id,
		anfang,
		beginn,
		ende,
		farbe
	}: {
		id: number;
		/** `null`, solange sie unterwegs ist: Der Rahmen steht dann schon in seiner vollen Höhe da. */
		anfang: Kurve | null;
		/** Beginn und Ende des Alarms (ISO), für die Tönung. */
		beginn: string;
		ende: string | null;
		farbe: string;
	} = $props();

	let k = $state<Kurve | null>(null);
	let bereich = $state<Zeitbereich>('24h');
	let laedt = $state(false);
	let leer = $state(false);
	$effect.pre(() => {
		const neu = anfang;
		untrack(() => {
			if (!neu) k = null;
			else if (bereich === neu.bereich) {
				k = neu;
				bereich = neu.bereich;
				leer = false;
			}
			// Nachgeladen, während ein anderer Zeitraum gewählt ist: Der bleibt gewählt.
			else void holen(bereich);
		});
	});

	/** Die Kurve für einen Zeitraum. `false`, wenn der Server nicht antwortete; dann bleibt stehen, was da ist. */
	async function holen(b: Zeitbereich): Promise<boolean> {
		try {
			const antwort = await fetch(`/alarm/${id}/kurve?bereich=${b}`);
			if (!antwort.ok) return false;
			const neu = (await antwort.json()) as Kurve | null;
			if (bereich !== b) return true;
			leer = neu === null;
			if (neu) k = neu;
			return true;
		} catch {
			return false;
		}
	}

	async function waehlen(b: Zeitbereich) {
		if (b === bereich || laedt) return;
		const vorher = bereich;
		bereich = b;
		laedt = true;
		if (!(await holen(b))) {
			// „Keine Werte“ wäre gelogen: Niemand hat geantwortet.
			bereich = vorher;
			keine_verbindung();
		}
		laedt = false;
	}

	let breite = $state(340);
	const HOEHE = 150;
	/** Schrift der Achsen in Pixeln. Sie wächst mit der des Systems, aber nur bis 17, und der Rand für sie wächst mit. */
	let achsenschrift = $state(11);
	/** Ändert sich mit der Schrift, also auch, wenn jemand sie bei offener App umstellt. */
	let hoehe = $state(0);
	$effect(() => {
		void hoehe;
		achsenschrift = Math.min(17, Math.max(11, 0.64 * parseFloat(getComputedStyle(document.documentElement).fontSize)));
	});
	const RAND = $derived({ links: 4, rechts: (46 * achsenschrift) / 11, oben: 10, unten: 2 * achsenschrift });

	const werte = $derived(k ? (k.punkte.map(([, v]) => v).filter((v) => v !== null) as number[]) : []);
	const skala = $derived.by(() => {
		if (!k || werte.length === 0) return { min: 0, max: 1 };
		let min = Math.min(...werte);
		let max = Math.max(...werte);
		if (k.schwelle !== null) {
			min = Math.min(min, k.schwelle);
			max = Math.max(max, k.schwelle);
		}
		if (max === min) {
			const d = Math.abs(max) > 0 ? Math.abs(max) * 0.1 : 1;
			return { min: min - d, max: max + d };
		}
		const luft = (max - min) * 0.08;
		// Werte, die nie unter null gehen, nicht unter null ziehen.
		return { min: min >= 0 && min - luft < 0 ? 0 : min - luft, max: max + luft };
	});

	const w = $derived(Math.max(120, breite - RAND.links - RAND.rechts));
	const h = $derived(HOEHE - RAND.oben - RAND.unten);
	const x = (t: number) => (k ? RAND.links + ((t - k.von) / (k.bis - k.von)) * w : 0);
	const y = (v: number) => RAND.oben + h - ((v - skala.min) / (skala.max - skala.min)) * h;

	const linie = $derived.by(() => {
		if (!k) return '';
		let d = '';
		let neu = true;
		for (const [t, v] of k.punkte) {
			if (v === null) {
				neu = true;
				continue;
			}
			d += `${neu ? 'M' : 'L'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`;
			neu = false;
		}
		return d;
	});
	const flaeche = $derived.by(() => {
		if (!k) return '';
		const boden = RAND.oben + h;
		let d = '';
		let segment: [number, number][] = [];
		const schliessen = () => {
			if (segment.length > 1)
				d += `M${segment[0][0].toFixed(1)} ${boden}` + segment.map(([a, b]) => `L${a.toFixed(1)} ${b.toFixed(1)}`).join('') + `L${segment.at(-1)![0].toFixed(1)} ${boden}Z`;
			segment = [];
		};
		for (const [t, v] of k.punkte) {
			if (v === null) schliessen();
			else segment.push([x(t), y(v)]);
		}
		schliessen();
		return d;
	});

	const ton = $derived.by(() => {
		if (!k) return null;
		const a = Math.max(k.von, new Date(beginn).getTime() / 1000);
		const e = Math.min(k.bis, ende ? new Date(ende).getTime() / 1000 : k.bis);
		if (e <= a) return null;
		return { x: x(a), breite: x(e) - x(a), beginn_sichtbar: new Date(beginn).getTime() / 1000 > k.von };
	});

	const letzter = $derived.by(() => {
		if (!k) return null;
		for (let i = k.punkte.length - 1; i >= 0; i--) {
			const [t, v] = k.punkte[i];
			if (v !== null) return { t, v };
		}
		return null;
	});
	const ist_jetzt = $derived(!ende && letzter !== null && k !== null && k.bis - letzter.t < 15 * 60);

	const gitter = $derived([0, 0.5, 1].map((f) => skala.min + f * (skala.max - skala.min)));

	// Dieselbe Zone wie lib/zeit.ts, sonst passt der Wochentag nicht zur Uhrzeit daneben.
	const ZONE = TZ || 'Europe/Berlin';
	const wt_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: ZONE, weekday: 'short' });
	const tag_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: ZONE, day: 'numeric' });
	/** „Fr“ statt „Fr.“, damit „Fr 12.“ nicht zwei Punkte hat. */
	const wt = (d: Date) => wt_fmt.format(d).replace('.', '');
	function achse(t: number, letzte: boolean): string {
		if (letzte && !ende) return 'jetzt';
		const d = new Date(t * 1000);
		if (bereich === '7d') return `${wt(d)} ${tag_fmt.format(d).replace('.', '')}.`;
		return tag_schluessel(d) === tag_schluessel(new Date()) ? uhrzeit(d) : `${wt(d)} ${uhrzeit(d)}`;
	}
	const achsen = $derived(k ? [k.von, (k.von + k.bis) / 2, k.bis] : []);

	const vorlesen = $derived.by(() => {
		if (!k || werte.length === 0) return 'Verlauf ohne Werte';
		const erst = werte[0];
		const hoechst = Math.max(...werte);
		const teile = [
			`Verlauf über ${BEREICHE_ZEIT[bereich].vorlesen}: von ${wert_text(erst, k.art, k.einheit)} auf ${wert_text(letzter?.v ?? erst, k.art, k.einheit)}`,
			`höchster Wert ${wert_text(hoechst, k.art, k.einheit)}`
		];
		if (k.schwelle !== null) teile.push(`Schwelle ${wert_text(k.schwelle, k.art, k.einheit)}`);
		const satz = teile.join(', ');
		return satz.endsWith('.') ? satz : `${satz}.`;
	});
</script>

<div class="kurve" class:laedt aria-busy={!k} bind:clientHeight={hoehe}>
	{#if !k}
		<p class="jetzt"><span class="zahl">&nbsp;</span></p>
	{:else if letzter}
		<p class="jetzt" in:fade={{ duration: 200 }}>
			<span class="zahl">{wert_text(letzter.v, k.art, k.einheit)}</span>
			<span class="dazu">{ist_jetzt ? 'jetzt' : 'zuletzt'}{#if k.schwelle !== null}&nbsp;· Schwelle {wert_text(k.schwelle, k.art, k.einheit)}{/if}</span>
		</p>
	{/if}
	<div class="flaeche" bind:clientWidth={breite}>
		{#if leer}
			<p class="keine">Für diesen Zeitraum gibt es keine Werte.</p>
		{:else if k}
			<svg width={breite} height={HOEHE} viewBox="0 0 {breite} {HOEHE}" role="img" aria-label={vorlesen} style:font-size="{achsenschrift}px" in:fade={{ duration: 200 }}>
				{#if ton}
					<rect x={ton.x} y={RAND.oben} width={ton.breite} height={h} fill={farbe} opacity="0.1" />
					{#if ton.beginn_sichtbar}
						<line x1={ton.x} x2={ton.x} y1={RAND.oben} y2={RAND.oben + h} stroke={farbe} stroke-width="1" stroke-dasharray="2 2" />
					{/if}
				{/if}
				{#each gitter as v, i (i)}
					<line class="gitter" x1={RAND.links} x2={RAND.links + w} y1={y(v)} y2={y(v)} />
					<text class="beschriftung" x={RAND.links + w + 6} y={y(v) + 4}>{wert_text(v, k.art, k.einheit)}</text>
				{/each}
				<path d={flaeche} fill={farbe} opacity="0.12" />
				<path d={linie} fill="none" stroke={farbe} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
				{#if k.schwelle !== null}
					{@const ys = y(k.schwelle)}
					<line class="schwelle" x1={RAND.links} x2={RAND.links + w} y1={ys} y2={ys} />
					<text class="schwelle-text" x={RAND.links + 4} y={ys - 5 < RAND.oben + 8 ? ys + 14 : ys - 5}>Schwelle {wert_text(k.schwelle, k.art, k.einheit)}</text>
				{/if}
				{#if letzter}
					<circle cx={x(letzter.t)} cy={y(letzter.v)} r="4" fill={farbe} stroke="var(--flaeche)" stroke-width="2" />
				{/if}
				{#each achsen as t, i (i)}
					<text
						class="beschriftung"
						x={i === 0 ? RAND.links : i === 2 ? RAND.links + w : RAND.links + w / 2}
						y={HOEHE - 6}
						text-anchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>{achse(t, i === 2)}</text
					>
				{/each}
			</svg>
		{/if}
	</div>
	<div class="segmente" role="group" aria-label="Zeitraum">
		{#each ZEITBEREICHE as b (b)}
			<button type="button" aria-pressed={bereich === b} onclick={() => waehlen(b)}>{BEREICHE_ZEIT[b].text}</button>
		{/each}
	</div>
</div>

<style>
	.kurve {
		background: var(--flaeche);
		border-radius: var(--radius);
		padding: var(--raum-3) var(--raum-3) var(--raum-2);
	}

	.jetzt {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 0 var(--raum-2);
		margin: 0 var(--raum-1) var(--raum-1);
	}

	.zahl {
		font-family: var(--schrift-menge);
		font-size: var(--titel-1);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.dazu {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}

	.flaeche {
		min-height: 150px;
		transition: opacity 0.2s ease;
	}

	.laedt .flaeche {
		opacity: 0.45;
	}

	svg {
		display: block;
		overflow: visible;
	}

	.gitter {
		stroke: var(--linie);
		stroke-width: 0.5;
	}

	.beschriftung,
	.schwelle-text {
		font-family: var(--schrift);
		fill: var(--text-zweit);
	}

	.schwelle {
		stroke: var(--text-zweit);
		stroke-width: 1.2;
		stroke-dasharray: 4 3;
	}

	.schwelle-text {
		font-weight: 600;
	}

	.keine {
		min-height: 150px;
		display: grid;
		place-items: center;
		color: var(--text-zweit);
		font-size: var(--hinweis);
		text-align: center;
	}

	.segmente {
		margin: var(--raum-2) 0 var(--raum-1);
	}

	@media (prefers-reduced-motion: reduce) {
		.flaeche {
			transition: none;
		}
	}
</style>
