<script lang="ts">
	/**
	 * Eine Regel: was sie prüft, ab wann sie meldet, was davon gerade aktiv
	 * ist oder sich anbahnt, wie oft das in 30 Tagen war und ihre letzten
	 * Male. Aktive Alarme führen in ihre Detailseite (mit Verlaufskurve und
	 * Stummschalten).
	 *
	 * Der Ausdruck steht als Code da und lässt sich per Tipp kopieren.
	 */
	import { tick } from 'svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import TageStreifen from '#lib/components/TageStreifen.svelte';
	import { ansagen } from '#lib/ansage';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { zweifel_ansagen } from '#lib/lage_ansage.svelte';
	import { gewissheit } from '#lib/live.svelte';
	import { nachladen, nachsehen } from '#lib/nachladen';
	import { nur_fuer } from '#lib/nur_fuer.svelte';
	import { alle, laufende_zeit } from '#lib/uhr.svelte';
	import { fest } from '#lib/umbruch';
	import { nach_safari } from '#lib/nach_safari';
	import { SCHWERE, schwere } from '#lib/schwere';
	import { bereich_pfad, ohne_vorlagen, regel_pfad, wartezeit_text } from '#lib/regeln';
	import { wert_text } from '#lib/ausdruck';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { ausgeschrieben, dauer, tag_ausgeschrieben, uhrzeit, vor, zeitpunkt } from '#lib/zeit';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import { aktion } from '#lib/aktion';
	import { einmal } from '#lib/einmal';
	import { DAUERN } from '#lib/stumm';
	import { eingabe_einheit, eingabe_lesen, eingabe_wert, type Ergebnis, type Probe } from '#lib/schwelle';

	let { data } = $props();
	const r = $derived(data.regel);
	const hier = $derived(regel_pfad(r));

	const uhr = laufende_zeit(() => data.jetzt);
	const jetzt = $derived(uhr.ms);
	alle(30_000, nachsehen);

	/** „Ruhig“ gilt nur, solange die Quelle antwortet. Was aktiv ist oder sich anbahnt, bleibt stehen. */
	const gewiss = $derived(r.fehler || r.zustand !== 'ruhig' ? 'sicher' : gewissheit(data.frische));
	const art = $derived(
		r.fehler ? 'Gestört'
		: r.zustand === 'feuert' ? SCHWERE[schwere(r.schwere)].wort
		: r.zustand === 'bahnt' ? 'Bahnt sich an'
		: gewiss === 'prueft' ? 'Prüfe Regel …'
		: gewiss === 'unbekannt' ? 'Stand unbekannt'
		: r.ungeprueft ? 'Noch nicht geprüft'
		: 'Ruhig'
	);
	zweifel_ansagen({ gewiss: () => gewiss, frische: () => data.frische, was: 'Regel', satz: () => `${r.titel}: ${art}.` });
	const ZEICHEN: Record<string, string> = { '>': '>', '<': '<', '>=': '≥', '<=': '≤', '==': '=', '!=': '≠' };
	const schwelle = $derived(
		r.schwelle !== null && r.vergleich ? `${ZEICHEN[r.vergleich] ?? r.vergleich} ${wert_text(r.schwelle, r.art, r.einheit)}` : null
	);
	const labels = $derived(Object.entries(r.labels));

	/* Stummschalten der ganzen Regel, mit Rückgängig wie auf Stumm. */
	// Nicht die Adresse: Unter derselben steht eine andere Regel, wenn jemand in der Quelle eine Zeile verschiebt.
	const diese = $derived([r.gruppe, r.name, r.schwere].join('/'));
	const wahl = nur_fuer(() => diese);
	let auch_kritisches = $state(false);
	const benannt = (l: typeof data.trifft_auch) =>
		new Intl.ListFormat('de').format([...new Set(l.map((x) => `„${x.titel}“ (${SCHWERE[schwere(x.schwere)].wort}${x.gruppe === r.gruppe ? '' : `, ${x.gruppe}`})`))]);
	const bleibt_laut = $derived(data.kritisch_moeglich ? data.trifft_auch.filter((x) => x.schwere === 'critical') : []);
	const auch_stumm = $derived(data.trifft_auch.filter((x) => !bleibt_laut.includes(x)));
	let sendet = $state(false);
	const eigene = $derived(data.stumm?.some((s) => s.art === 'Diese Regel') ?? false);

	async function stummschalten(dauer_wert: string) {
		if (sendet || !wahl.offen) return;
		sendet = true;
		// „Rückgängig“ tippt man vielleicht erst auf einer anderen Seite. Es gehört trotzdem zu dieser Regel.
		const [ziel, titel, fuer] = [hier, r.titel, diese];
		const r_ = await aktion<{ id: string | null; bis: string }>(`${ziel}?/stummschalten`, { dauer: dauer_wert, schwere: r.schwere, kritisch: auch_kritisches ? '1' : '0' });
		sendet = false;
		wahl.fertig(fuer);
		if (!r_.ok) return hinweis_zeigen({ text: r_.fehler });
		await nachladen();
		const { id, bis } = r_.daten;
		hinweis_zeigen({
			text: `„${titel}“ stumm bis ${zeitpunkt(bis, new Date())}`,
			rueckgaengig: id
				? async () => {
						const z = await aktion(`${ziel}?/aufheben`, { id, bis });
						if (!z.ok) return hinweis_zeigen({ text: z.fehler });
						await nachladen();
					}
				: undefined
		});
	}

	const je_schaltung = einmal();
	const aufheben = (s: { id: string; bis: string; art: string }) => je_schaltung(s.id, () => laut_machen(s));

	async function laut_machen(s: { id: string; bis: string; art: string }) {
		const [ziel, titel] = [hier, r.titel];
		const z = await aktion<{ ids: string; noch_stumm: boolean }>(`${ziel}?/aufheben`, { id: s.id });
		if (!z.ok) return hinweis_zeigen({ text: z.fehler });
		await nachladen();
		const { ids, noch_stumm } = z.daten;
		hinweis_zeigen({
			text: s.art.startsWith('Wartung') ? `${s.art} aufgehoben` : noch_stumm ? `Stummschaltung für „${titel}“ aufgehoben` : `„${titel}“ meldet sich wieder`,
			rueckgaengig: async () => {
				const w = await aktion(`${ziel}?/wiederherstellen`, { id: ids, bis: s.bis });
				if (!w.ok) return hinweis_zeigen({ text: w.fehler });
				await nachladen();
			}
		});
	}

	/* Schwelle ausprobieren: nur lesend, über sieben Tage nachgerechnet. */
	const eingabe_e = $derived(r.schwelle !== null ? eingabe_einheit(r.art, r.schwelle, r.einheit) : null);
	let eingabe = $state('');
	let probe = $state<Probe | null>(null);
	let ergebnis: HTMLElement | undefined = $state();
	let probe_fehler = $state<string | null>(null);
	let rechnet = $state(false);
	// Nur bei einer anderen Regel zurücksetzen, nicht beim Nachladen alle 30 s.
	const regel_schluessel = $derived(`${r.gruppe}/${r.name}/${r.nr}/${r.schwelle}`);
	let fuer: string | null = null;
	$effect.pre(() => {
		if (regel_schluessel === fuer) return;
		fuer = regel_schluessel;
		eingabe = r.schwelle !== null && eingabe_e ? eingabe_wert(r.schwelle, eingabe_e.faktor) : '';
		probe = null;
		probe_fehler = null;
	});

	async function ausprobieren(e: SubmitEvent) {
		e.preventDefault();
		if (!eingabe_e || rechnet) return;
		const zahl = eingabe_lesen(eingabe);
		if (zahl === null) {
			probe_fehler = 'Bitte eine Zahl eingeben.';
			return;
		}
		// Das Ergebnis kommt darunter, hinter der Tastatur sah es niemand. Lag er auf dem Knopf, bleibt er dort.
		if (document.activeElement?.matches('input')) (document.activeElement as HTMLElement).blur();
		rechnet = true;
		probe_fehler = null;
		// Steht inzwischen eine andere Regel da, gehört die Antwort nicht zu ihr.
		const gerechnet_fuer = fuer;
		try {
			const antwort = await fetch(`${hier}/probe?schwelle=${encodeURIComponent(String(zahl * eingabe_e.faktor))}`);
			const j = await antwort.json();
			if (fuer !== gerechnet_fuer) return;
			if (!antwort.ok) {
				probe = null;
				probe_fehler = j.fehler ?? 'Das ging nicht.';
			} else {
				probe = j as Probe;
				await tick();
				ansagen(ausgeschrieben(`${vergleich_text} Heute ${mal(probe.heute)}, mit ${mit(probe.schwelle)} ${mal(probe.neu)}.`));
				ergebnis?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
			}
		} catch {
			if (fuer === gerechnet_fuer) probe_fehler = 'Keine Verbindung zu Vink.';
		} finally {
			rechnet = false;
		}
	}

	const mit = (wert: number) => (r.vergleich ? `${ZEICHEN[r.vergleich] ?? r.vergleich} ${wert_text(wert, r.art, r.einheit)}` : '');
	const mal = (e: Ergebnis) => (e.alarme === 0 ? 'nie' : `${e.alarme}-mal`);
	const neben = (e: Ergebnis) =>
		e.alarme === 0 ? 'kein Alarm' : `${e.serien === 1 ? '1 Serie' : `${e.serien} Serien`}, zusammen ${dauer(e.dauer * 1000)}`;
	const vergleich_text = $derived.by(() => {
		if (!probe) return '';
		const a = probe.heute.alarme;
		const b = probe.neu.alarme;
		if (a === b) return 'Gleich oft wie heute.';
		if (b === 0) return 'Wäre nie aktiv gewesen.';
		if (a === 0) return `Wäre ${b}-mal aktiv gewesen, heute nie.`;
		return b < a ? `${a - b}-mal seltener als heute.` : `${b - a}-mal öfter als heute.`;
	});

	async function kopieren(wert: string, was: string) {
		try {
			await navigator.clipboard.writeText(wert);
			hinweis_zeigen({ text: `${was} kopiert` });
		} catch {
			hinweis_zeigen({ text: 'Kopieren ging nicht.' });
		}
	}
</script>

<svelte:head><title>{r.titel} – Regeln – Vink</title></svelte:head>

<Seite zurueck={data.bereich ? { href: bereich_pfad(data.bereich.schluessel), text: data.bereich.name } : { href: '/regeln', text: 'Regeln' }}>
	<header class="kopf">
		{#if r.fehler}
			<span class="gross gestoert" aria-hidden="true"><Symbol name="warnung" gefuellt groesse="2.6em" /></span>
		{:else if r.zustand === 'feuert'}
			<SchwereSymbol schwere={r.schwere} groesse="2.6em" ohne_wort />
		{:else if r.zustand === 'bahnt'}
			<span class="gross bahnt" aria-hidden="true"><Symbol name="sanduhr" groesse="2.4em" /></span>
		{:else}
			<span class="gross ruhig" aria-hidden="true"><Symbol name="regeln" gefuellt={gewiss === 'sicher' && !r.ungeprueft} groesse="2.6em" /></span>
		{/if}
		<div>
			<p class="art">{art}{#if data.stumm?.length}{' · stumm'}{/if}</p>
			<h1>{r.titel}</h1>
		</div>
	</header>

	<!-- Nur ohne Vorlagen: „… ist seit … stumm“ sagt nichts. Die gefüllten Texte stehen an den Alarmen. -->
	{#if r.beschreibung && !r.beschreibung.includes('{{')}
		<p class="beschreibung">{fest(r.beschreibung)}</p>
	{/if}

	{#if r.fehler}
		<div class="band kritisch" role="alert">
			<SchwereSymbol schwere="critical" groesse="1.3em" ohne_wort />
			<p>{r.quelle} kann diese Regel nicht auswerten, sie würde nichts melden: {r.fehler}</p>
		</div>
	{/if}

	{#if r.link}
		<a class="verweis" href={r.link} target="_blank" rel="noreferrer" onclick={nach_safari}>
			In {r.quelle} ansehen <Symbol name="winkel-rechts" groesse="0.85em" />
		</a>
	{/if}

	{#if data.alarme.length}
		<section class="gruppe">
			<h2>{r.zustand === 'feuert' ? 'Gerade aktiv' : 'Bahnt sich an'}</h2>
			<ul class="liste" style:--trenner-links="52px">
				{#each data.alarme as a, i (i)}
					{@const text = a.text ? fest(ohne_vorlagen(a.text)) : null}
					{@const zeile_neben = `${a.zustand === 'feuert' ? 'Aktiv' : 'Bahnt sich an'} seit ${dauer(jetzt - new Date(a.seit).getTime())}\u00a0· Wert ${wert_text(a.wert, r.art, r.einheit)}`}
					<li>
						{#if a.id}
							<a class="zeile" href="/alarm/{a.id}?von={encodeURIComponent(hier)}">
								<span class="zustand"><SchwereSymbol schwere={r.schwere} groesse="1.35em" /></span>
								<div class="inhalt">
									<div class="haupt">{text ?? r.titel}</div>
									<div class="neben"><Kurz text={zeile_neben} /></div>
								</div>
								<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
							</a>
						{:else}
							<div class="zeile" {...EIN_SATZ}>
								<span class="zustand">
									{#if a.zustand === 'feuert'}
										<SchwereSymbol schwere={r.schwere} groesse="1.35em" />
									{:else}
										<span class="bahnt" role="img" aria-label="Bahnt sich an"><Symbol name="sanduhr" groesse="1.25em" /></span>
									{/if}
								</span>
								<div class="inhalt">
									<div class="haupt">{text ?? r.titel}</div>
									<div class="neben"><Kurz text={zeile_neben} /></div>
								</div>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			{#if r.zustand === 'bahnt'}
				<p class="fuss"><Kurz text="Hält die Bedingung {wartezeit_text(r.wartezeit).replace('nach ', '')} an, wird daraus ein Alarm." /></p>
			{/if}
		</section>
	{/if}

	<section class="gruppe">
		<h2>Stumm</h2>
		{#if data.stumm === null}
			<p class="fuss">Alertmanager antwortet gerade nicht, Stummschalten geht nicht.</p>
		{:else}
			{#if data.stumm.length || (data.stummbar && !eigene)}
				<ul class="liste" style:--trenner-links="52px">
					{#each data.stumm as s (s.id)}
						<li>
							<div class="zeile">
								<span class="zustand mond"><Symbol name="stumm" gefuellt groesse="1.25em" /></span>
								<div class="inhalt" {...EIN_SATZ}>
									<div class="haupt"><Kurz text="Stumm bis {zeitpunkt(s.bis, new Date(jetzt))}" /></div>
									<div class="neben"><Kurz text="{s.art}&nbsp;· noch {dauer(new Date(s.bis).getTime() - jetzt)}&nbsp;· von {s.von}" /></div>
								</div>
								<button class="text-knopf" type="button" aria-label="Aufheben: {s.art}" onclick={() => void aufheben(s)}>Aufheben</button>
							</div>
						</li>
					{/each}
					{#if data.stummbar && !eigene}
						<li>
							<button class="zeile knopf links" type="button" onclick={() => ((auch_kritisches = false), (wahl.offen = true))}>
								<span class="zustand"><Symbol name="stumm" groesse="1.2em" /></span> Regel stummschalten …
							</button>
						</li>
						{#if data.kritisch_moeglich}
							<li>
								<button class="zeile knopf links" type="button" onclick={() => ((auch_kritisches = true), (wahl.offen = true))}>
									<span class="zustand"><Symbol name="stumm" groesse="1.2em" /></span> Auch Kritisches stummschalten …
								</button>
							</li>
						{/if}
					{/if}
				</ul>
			{/if}
			<p class="fuss">
				{#if data.stummbar}
					Keine Mitteilung von dieser Regel, bis die Zeit um ist, auch wenn sie erst währenddessen aktiv wird. Die Alarme bleiben sichtbar.
					{#if auch_stumm.length}Das gilt auch für {benannt(auch_stumm)}.{/if}
					{#if data.kritisch_moeglich}{bleibt_laut.length ? benannt(bleibt_laut) : 'Kritisches'} bleibt laut.{/if}
				{:else}
					Die Regeln über Vink selbst bleiben immer laut.
				{/if}
			</p>
		{/if}
	</section>

	<section class="gruppe">
		<h2>Bedingung</h2>
		<ul class="liste">
			{#if schwelle}
				<li>
					<div class="zeile" {...EIN_SATZ}>
						<span class="haupt">Schwelle</span>
						<span class="wert"><Kurz text={schwelle} /></span>
					</div>
				</li>
			{/if}
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">Meldet</span>
					<span class="wert"><Kurz text={wartezeit_text(r.wartezeit)} /></span>
				</div>
			</li>
			{#if r.halten > 0}
				<li>
					<div class="zeile" {...EIN_SATZ}>
						<span class="haupt">Hält nach</span>
						<span class="wert"><Kurz text={wartezeit_text(r.halten).replace('nach ', '')} /></span>
					</div>
				</li>
			{/if}
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">Schwere</span>
					<span class="wert">{SCHWERE[schwere(r.schwere)].wort}</span>
				</div>
			</li>
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">Geprüft</span>
					<span class="wert"><Kurz text="alle {r.intervall < 120 ? `${r.intervall}\u00a0Sek.` : `${Math.round(r.intervall / 60)}\u00a0Min.`}{r.zuletzt ? `, zuletzt ${vor(r.zuletzt, new Date(jetzt))}` : ''}" /></span>
				</div>
			</li>
		</ul>
	</section>

	{#if r.schwelle !== null && eingabe_e && data.messwerte}
		<section class="gruppe">
			<h2>Schwelle ausprobieren</h2>
			<form class="probe" onsubmit={ausprobieren}>
				<ul class="liste">
					<li>
						<label class="zeile feld">
							<span class="haupt" aria-hidden="true">{r.vergleich ? ZEICHEN[r.vergleich] ?? r.vergleich : 'Schwelle'}</span>
							<input
								type="text"
								inputmode="decimal"
								enterkeyhint="go"
								autocomplete="off"
								bind:value={eingabe}
								aria-label="Neue Schwelle{eingabe_e.text ? `, Einheit ${eingabe_e.text}` : ''}"
								aria-invalid={probe_fehler === 'Bitte eine Zahl eingeben.'}
								oninput={() => probe_fehler === 'Bitte eine Zahl eingeben.' && (probe_fehler = null)}
							/>
							{#if eingabe_e.text}<span class="einheit" aria-hidden="true">{eingabe_e.text}</span>{/if}
						</label>
					</li>
					<li><button class="zeile knopf" type="submit" aria-disabled={rechnet}>{rechnet ? 'Rechnet …' : 'Nachrechnen'}</button></li>
				</ul>
			</form>
			{#if probe_fehler}
				<p class="fuss fehler" role="alert">{probe_fehler}</p>
			{/if}
			{#if probe}
				<ul class="liste ergebnis" bind:this={ergebnis}>
					<li>
						<div class="zeile" {...EIN_SATZ}>
							<div class="inhalt">
								<div class="haupt"><Kurz text="Heute ({mit(r.schwelle)})" /></div>
								<div class="neben"><Kurz text={neben(probe.heute)} /></div>
							</div>
							<span class="wert">{mal(probe.heute)}</span>
						</div>
					</li>
					<li>
						<div class="zeile" {...EIN_SATZ}>
							<div class="inhalt">
								<div class="haupt"><Kurz text="Mit {mit(probe.schwelle)}" /></div>
								<div class="neben"><Kurz text={neben(probe.neu)} /></div>
							</div>
							<span class="wert stark">{mal(probe.neu)}</span>
						</div>
					</li>
					{#if probe.neu.alarme > 0}
						<li>
							<TageStreifen
								je_tag={probe.neu.je_tag}
								jetzt={data.jetzt}
								tage={probe.tage}
								farbe={SCHWERE[schwere(r.schwere)].farbe}
								beschriftung={ausgeschrieben(`Mit ${mit(probe.schwelle)} in ${probe.tage} Tagen`)}
							/>
						</li>
					{/if}
				</ul>
				<p class="fuss">
					<strong>{vergleich_text}</strong> Nachgerechnet über die letzten {probe.tage}&nbsp;Tage im {probe.schritt === 60 ? '1-Minuten' : '5-Minuten'}-Raster,
					mit der Wartezeit der Regel. An der Regel ändert sich nichts; geändert wird sie in der Datei {r.datei}.
				</p>
			{:else if !probe_fehler}
				<p class="fuss">Wie oft wäre die Regel in den letzten 7&nbsp;Tagen mit einer anderen Schwelle aktiv gewesen? Ändert nichts an der Regel.</p>
			{/if}
		</section>
	{/if}

	<section class="gruppe">
		<h2>Ausdruck</h2>
		<button class="ausdruck" type="button" onclick={() => kopieren(r.ausdruck, 'Ausdruck')} aria-label="Kopieren: {r.ausdruck}">
			<code>{r.ausdruck}</code>
		</button>
		<p class="fuss">Tippen kopiert den Ausdruck. Gruppe {r.gruppe}, Datei {r.datei}.</p>
	</section>

	{#if labels.length}
		<section class="gruppe">
			<h2>Labels</h2>
			<ul class="liste">
				{#each labels as [k, v] (k)}
					<li>
						<div class="zeile" {...EIN_SATZ}>
							<span class="haupt schluessel">{k}</span>
							<span class="wert">{v}</span>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section class="gruppe">
		<h2>30&nbsp;Tage</h2>
		<ul class="liste">
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">Aktiv</span>
					<span class="wert">{data.haeufigkeit === 0 ? 'nie' : `${data.haeufigkeit}-mal`}</span>
				</div>
			</li>
			{#if data.haeufigkeit > 1}
				<li>
					<TageStreifen
						je_tag={data.je_tag}
						jetzt={data.jetzt}
						farbe={SCHWERE[schwere(r.schwere)].farbe}
						beschriftung="{r.titel} in 30 Tagen"
					/>
				</li>
			{/if}
		</ul>
	</section>

	{#if data.letzte.length}
		<section class="gruppe">
			<h2>Letzte Male</h2>
			<ul class="liste">
				{#each data.letzte as f (f.id)}
					<li>
						<a class="zeile" href="/alarm/{f.id}?von={encodeURIComponent(hier)}">
							<div class="inhalt">
								<div class="haupt">{tag_ausgeschrieben(f.beginn)}, {uhrzeit(f.beginn)}</div>
								<div class="neben">
									{#if f.zustand === 'feuert'}noch aktiv{:else if f.ende}<Kurz text={dauer(new Date(f.ende).getTime() - new Date(f.beginn).getTime())} />{/if}{#if f.text}&nbsp;· {fest(f.text)}{/if}
								</div>
							</div>
							<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</Seite>

<Aktionsblatt
	offen={wahl.offen}
	nachricht="„{r.titel}“ stumm{data.kritisch_moeglich ? (auch_kritisches ? ', auch Kritisches' : ', Kritisches bleibt laut') : ''}. Wie lange?"
	aktionen={DAUERN.map((d) => ({ text: d.text, tun: () => void stummschalten(d.wert) }))}
	onabbrechen={() => (wahl.offen = false)}
/>

<style>
	.kopf {
		display: flex;
		gap: var(--raum-3);
		align-items: flex-start;
		margin: var(--raum-2) 0 var(--raum-3);
	}

	.gross {
		display: inline-flex;
		flex: none;
	}

	.art {
		font-size: var(--unterzeile);
		font-weight: 600;
		color: var(--text-zweit);
	}

	h1 {
		font-size: var(--titel-1);
		font-weight: 700;
		line-height: 1.2;
		overflow-wrap: anywhere;
	}

	/* Bei großer Schrift nähme das Zeichen davor dem Titel den Platz. */
	.kopf > :global(:first-child) {
		font-size: min(1em, 24px);
	}

	.kopf > div {
		min-width: 0;
	}

	/* Fehler der Quelle und Dateinamen sind oft ein einziges langes Wort. */
	.band p,
	.fuss {
		overflow-wrap: anywhere;
	}

	.beschreibung {
		font-size: var(--koerper);
		margin: 0 0 var(--raum-5);
		overflow-wrap: anywhere;
	}

	.verweis {
		display: inline-flex;
		align-items: center;
		gap: var(--raum-1);
		margin: calc(-1 * var(--raum-2)) 0 var(--raum-5);
		font-size: var(--unterzeile);
		color: var(--akzent);
		text-decoration: none;
	}

	.zustand {
		flex: none;
		width: max(24px, 1.41em);
		font-size: min(1em, 37px);
		display: grid;
		place-items: center;
		align-self: flex-start;
		padding-top: 1px;
	}

	.bahnt {
		display: inline-flex;
		color: var(--schwere-warnung);
	}

	.gestoert {
		color: var(--schwere-kritisch);
	}

	.ruhig {
		color: var(--text-dritt);
	}

	.mond {
		color: var(--stumm);
	}

	.probe .feld {
		gap: var(--raum-2);
		cursor: text;
	}

	.probe .feld .haupt {
		flex: none;
		color: var(--text-zweit);
		min-width: 1.2em;
	}

	.probe input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		/* 16 px: darunter zoomt Safari beim Antippen hinein. */
		font-size: max(16px, 1em);
		text-align: right;
		outline: none;
		font-variant-numeric: tabular-nums;
	}

	.probe input[aria-invalid='true'] {
		color: var(--schwere-kritisch);
	}

	.probe .einheit {
		flex: none;
		color: var(--text-zweit);
	}

	.ergebnis {
		margin-top: var(--raum-3);
	}

	.wert.stark {
		color: var(--text);
		font-weight: 600;
	}

	.fuss.fehler {
		color: var(--schwere-kritisch);
	}

	.zeile.knopf.links {
		justify-content: flex-start;
		text-align: left;
		gap: var(--raum-3);
	}

	/* Text und Trennlinie auf der Achse der Zeilen darüber. */
	.zeile.knopf > .zustand {
		align-self: center;
		padding-top: 0;
	}

	.text-knopf {
		border: 0;
		background: none;
		color: var(--akzent);
		font-size: var(--koerper);
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-1);
		cursor: pointer;
		flex: none;
	}

	.ausdruck {
		display: block;
		width: 100%;
		margin: 0;
		padding: var(--raum-3) var(--raum-4);
		border: 0;
		border-radius: var(--radius);
		background: var(--flaeche);
		text-align: left;
		cursor: copy;
		-webkit-tap-highlight-color: transparent;
	}

	.ausdruck:active {
		background: var(--flaeche-gedrueckt);
	}

	/* Code bricht nicht um, er scrollt seitlich (wie in Xcode). */
	.ausdruck {
		overflow-x: auto;
	}

	.ausdruck code {
		display: block;
		white-space: pre;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: var(--unterzeile);
		line-height: 1.45;
		color: var(--text);
	}

	.schluessel {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}

	/* Treffbar 44 px hoch, zu sehen ist nur die Zeile. */
	.verweis {
		position: relative;
	}

	.verweis::after {
		content: '';
		position: absolute;
		inset: -12px -8px;
	}
</style>
