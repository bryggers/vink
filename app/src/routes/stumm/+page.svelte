<script lang="ts">
	/**
	 * Alle laufenden Stummschaltungen, auch die, die in Alertmanager selbst
	 * oder mit amtool angelegt wurden. Aufheben fragt einmal nach
	 * (alerts.md: destruktive Aktion bestätigen).
	 *
	 * Per Wischen: nach rechts eine Stunde länger, nach links aufheben –
	 * dort ohne Rückfrage, dafür mit Rückgängig (wie Löschen in Mail). Der
	 * Ring zeigt, wie viel noch übrig ist. Langer Druck (Rechtsklick am
	 * Mac): um 1 Stunde, 4 Stunden oder einen Tag verlängern, Aufheben.
	 *
	 * „Wartung jetzt …“: alles außer Kritischem für eine Weile stumm, mit
	 * Rückgängig – für die Zeit, in der jemand an der Anlage schraubt.
	 * „Wartung planen …“: dasselbe mit Termin und Auswahl der Bereiche,
	 * etwa für einen angekündigten Stromausfall. Bis zum Beginn unter
	 * „Geplant“, danach unter „Läuft“. Eine geplante Wartung können mehrere
	 * Stummschaltungen sein (lib/wartung.ts), die Zeile handelt für alle.
	 */
	import WartungPlanen from '#lib/components/WartungPlanen.svelte';
	import { WARTUNG_DAUERN } from '#lib/stumm';
	import Kontextmenue from '#lib/components/Kontextmenue.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import { langer_druck } from '#lib/druck';
	import { slide } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import Wischzeile from '#lib/components/Wischzeile.svelte';
	import { aktion } from '#lib/aktion';
	import { einmal } from '#lib/einmal';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { zweifel_ansagen } from '#lib/lage_ansage.svelte';
	import { gewissheit } from '#lib/live.svelte';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { aktualisieren, nachladen, nachsehen } from '#lib/nachladen';
	import { alle, laufende_zeit } from '#lib/uhr.svelte';
	import { kalendertag } from '#lib/kalender';
	import { fest } from '#lib/umbruch';
	import { uhrzeit, tag_schluessel, tag_name } from '#lib/zeit';
	import Seite from '#lib/components/Seite.svelte';
	import Leer from '#lib/components/Leer.svelte';
	import Ungewiss from '#lib/components/Ungewiss.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { dauer, zeitpunkt } from '#lib/zeit';

	let { data, form } = $props();
	const gewiss = $derived(gewissheit(data.frische));
	neues_ansagen(() => !data.erreichbar && 'Alertmanager antwortet nicht.');
	zweifel_ansagen({
		// Nur eine leere Liste verspricht etwas.
		gewiss: () => (data.erreichbar && !data.schaltungen.length ? gewiss : 'sicher'),
		frische: () => data.frische,
		was: 'Stummschaltungen',
		satz: () => (!data.erreichbar ? '' : data.schaltungen.length ? `${data.schaltungen.length} ${data.schaltungen.length === 1 ? 'Stummschaltung' : 'Stummschaltungen'}.` : 'Nichts stumm.')
	});
	type Schaltung = (typeof data.schaltungen)[number];
	type Aufzuheben = Pick<Schaltung, 'ids' | 'heisst' | 'beginn' | 'bis' | 'zustand' | 'wartung' | 'geplant' | 'bleibt_stumm'>;
	let frage = $state<Aufzuheben | null>(null);
	let frage_offen = $state(false);
	// Die Uhr läuft weiter, damit Ring und „noch …“ stimmen.
	const uhr = laufende_zeit(() => data.jetzt);
	const jetzt = $derived(new Date(uhr.ms));
	// Eine Schaltung beginnt und endet von selbst, davon meldet niemand etwas. Sonst stünde eine Wartung, die längst läuft, noch unter „Geplant“.
	alle(30_000, nachsehen);

	/** Anteil, der noch übrig ist (1 = gerade angelegt, 0 = läuft ab). */
	function rest(s: { beginn: string; bis: string }): number {
		const a = new Date(s.beginn).getTime();
		const b = new Date(s.bis).getTime();
		if (b <= a) return 0;
		return Math.min(1, Math.max(0, (b - jetzt.getTime()) / (b - a)));
	}

	const je_schaltung = einmal();
	const STUNDE = 3600_000;
	const verlaengern = (s: Schaltung, um = STUNDE) => je_schaltung(s.ids[0], () => laenger_machen(s, um));
	const sofort_aufheben = (s: Aufzuheben) => je_schaltung(s.ids[0], () => laut_machen(s));

	async function laenger_machen(s: Schaltung, um: number) {
		const r = await aktion<{ bis: string }>('/stumm?/verlaengern', { id: s.ids.join(','), bis: new Date(Date.parse(s.bis) + um).toISOString() });
		if (!r.ok) return hinweis_zeigen({ text: r.fehler });
		await nachladen();
		hinweis_zeigen({ text: `„${s.heisst}“ stumm bis ${zeitpunkt(r.daten.bis, new Date())}` });
	}

	async function laut_machen(s: Aufzuheben) {
		const r = await aktion<{ ids: string; noch_stumm: boolean }>('/stumm?/aufheben', { id: s.ids.join(',') });
		if (!r.ok) return hinweis_zeigen({ text: r.fehler });
		await nachladen();
		const { ids, noch_stumm } = r.daten;
		hinweis_zeigen({
			text:
				s.zustand === 'pending' ? `„${s.heisst}“ abgesagt`
				: !noch_stumm ? `„${s.heisst}“ meldet sich wieder`
				: s.wartung || s.geplant ? `„${s.heisst}“ aufgehoben`
				: `Stummschaltung für „${s.heisst}“ aufgehoben`,
			rueckgaengig: async () => {
				const z = await aktion('/stumm?/wiederherstellen', { id: ids, bis: s.bis, ab: s.beginn });
				if (!z.ok) return hinweis_zeigen({ text: z.fehler });
				await nachladen();
			}
		});
	}

	let menue = $state<{ s: Schaltung; anker: DOMRect } | null>(null);
	const menue_eintraege = $derived.by(() => {
		if (!menue) return [];
		const { s } = menue;
		const zu = () => (menue = null);
		if (s.zustand === 'pending') return [{ text: 'Absagen', zerstoerend: true, tun: () => (zu(), void sofort_aufheben(s)) }];
		return [
			{ text: '1\u00a0Stunde länger', tun: () => (zu(), void verlaengern(s)) },
			{ text: '4\u00a0Stunden länger', tun: () => (zu(), void verlaengern(s, 4 * STUNDE)) },
			{ text: '1\u00a0Tag länger', tun: () => (zu(), void verlaengern(s, 24 * STUNDE)) },
			{ text: 'Aufheben', zerstoerend: true, tun: () => (zu(), void sofort_aufheben(s)) }
		];
	});
	const ruhig = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	// Ohne animate:flip: Das nimmt die gehende Zeile sofort aus dem Fluss, und alles darunter springt.
	const gleiten = { duration: ruhig ? 0 : 280, easing: cubicOut };

	let planen_offen = $state(false);
	const geplant = $derived(data.schaltungen.filter((s) => s.zustand === 'pending').sort((x, y) => x.beginn.localeCompare(y.beginn)));
	const laeuft = $derived(data.schaltungen.filter((s) => s.zustand !== 'pending'));

	async function planen(p: { anlass: string; ab: string; bis: string; alle: boolean; bereiche: string[]; kritisch: boolean; trifft: string }) {
		const r = await aktion<{ ids: string; ab: string; bis: string; anlass: string }>('/stumm?/planen', {
			anlass: p.anlass,
			ab: p.ab,
			bis: p.bis,
			alle: p.alle ? '1' : '0',
			bereiche: p.bereiche.join(','),
			kritisch: p.kritisch ? '1' : '0',
			trifft: p.trifft
		});
		if (!r.ok) {
			// Haben sich die Bereiche geändert, soll das Blatt gleich die neuen zeigen.
			void aktualisieren();
			return r.fehler;
		}
		await nachladen();
		const ids = r.daten.ids;
		hinweis_zeigen({
			text: `„${p.anlass}“ geplant: ${spanne({ beginn: r.daten.ab, bis: r.daten.bis }, new Date())}`,
			rueckgaengig: async () => {
				const z = await aktion('/stumm?/aufheben', { id: ids, bis: r.daten.bis });
				if (!z.ok) return hinweis_zeigen({ text: z.fehler });
				await nachladen();
			}
		});
		return null;
	}

	/** Für Termine immer mit Tag: „Heute“, „Morgen“ oder „So., 20. Dez.“ */
	function tag_text(d: string, heute: Date): string {
		return tag_schluessel(d) === kalendertag(heute, 1) ? 'Morgen' : tag_name(d, heute);
	}

	/** „Morgen, 10:00 – 12:30“, am selben Tag ohne zweites Datum. */
	function spanne(s: { beginn: string; bis: string }, heute = jetzt): string {
		const a = `${tag_text(s.beginn, heute)}, ${uhrzeit(s.beginn)}`;
		const gleich = tag_schluessel(s.beginn) === tag_schluessel(s.bis);
		return `${a} – ${gleich ? uhrzeit(s.bis) : `${tag_text(s.bis, heute)}, ${uhrzeit(s.bis)}`}`;
	}

	let wartung_offen = $state(false);
	let wartung_sendet = $state(false);
	const wartung_laeuft = $derived(data.schaltungen.some((s) => s.wartung));
	async function wartung(dauer: string) {
		wartung_sendet = true;
		const r = await aktion<{ id: string | null; bis: string }>('/stumm?/wartung', { dauer });
		wartung_sendet = false;
		wartung_offen = false;
		if (!r.ok) return hinweis_zeigen({ text: r.fehler });
		await nachladen();
		const { id, bis } = r.daten;
		// Läuft daneben eine, in der auch Kritisches schweigt, stimmte der zweite Halbsatz nicht.
		const auch_kritisches = data.schaltungen.some((s) => s.zustand === 'active' && s.auch_kritisches);
		hinweis_zeigen({
			text: `Wartung bis ${zeitpunkt(bis, new Date())}${auch_kritisches ? '' : ': nur Kritisches meldet sich'}`,
			rueckgaengig: id
				? async () => {
						const z = await aktion('/stumm?/aufheben', { id, bis });
						if (!z.ok) return hinweis_zeigen({ text: z.fehler });
						await nachladen();
					}
				: undefined
		});
	}

	const zusatz = (s: Pick<Schaltung, 'zeile' | 'wartung' | 'umfang' | 'alle' | 'abgleicher'>) =>
		s.zeile ? fest(s.zeile) : s.umfang ? s.umfang : s.wartung ? 'Alles außer Kritischem' : s.alle ? 'Alle dieser Art' : s.abgleicher.filter((m) => m.name !== 'alertname').map((m) => (m.zeichen === '=' ? m.wert : `${m.name}${m.zeichen}${m.wert}`)).join('\u00a0· ');
</script>

<svelte:head><title>Stumm – Vink</title></svelte:head>

<Seite titel="Stumm">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	{#if form?.fehler}
		<div class="band kritisch" role="alert">
			<SchwereSymbol schwere="critical" groesse="1.3em" ohne_wort />
			<p>{form.fehler}</p>
		</div>
	{/if}

	{#if data.erreichbar}
		<section class="gruppe">
			<ul class="liste">
				{#if !wartung_laeuft}
					<li>
						<button class="zeile knopf wartung" type="button" onclick={() => (wartung_offen = true)}>
							<Symbol name="stumm" groesse="1.2em" /> Wartung jetzt …
						</button>
					</li>
				{/if}
				<li>
					<button class="zeile knopf wartung" type="button" onclick={() => (planen_offen = true)}>
						<Symbol name="kalender" groesse="1.2em" /> Wartung planen …
					</button>
				</li>
			</ul>
			<p class="fuss">
				{#if !wartung_laeuft}Jetzt: alles außer Kritischem für eine Weile stumm.{/if}
				Planen: für einen Termin, etwa einen angekündigten Stromausfall.
			</p>
		</section>
	{/if}

	{#if !data.erreichbar}
		<div class="band warnung">
			<SchwereSymbol schwere="warning" groesse="1.3em" ohne_wort />
			<p>Alertmanager antwortet nicht. Stummschaltungen lassen sich gerade weder sehen noch ändern.</p>
		</div>
	{:else if data.schaltungen.length === 0 && gewiss !== 'sicher'}
		<!-- „Jeder Alarm meldet sich“ ist auch ein Versprechen. -->
		<div class="ungewiss"><Ungewiss {gewiss} gross was="Stummschaltungen" /></div>
	{:else if data.schaltungen.length === 0}
		<Leer symbol="stumm" titel="Nichts stumm" text="Jeder Alarm meldet sich. Zum Stummschalten auf Aktiv eine Zeile nach links wischen oder lange drücken." />
	{:else}
		{#if geplant.length}
			<section class="gruppe" transition:slide={gleiten}>
				<h2 class="kopf">Geplant</h2>
				<ul class="liste" style:--trenner-links="58px">
					{#each geplant as s (s.id)}
						<li use:langer_druck={(anker) => (menue = { s, anker })} transition:slide={gleiten}>
							<Wischzeile
								doppelt
								rechts={{
									beschriftung: 'Absagen',
									zerstoerend: true,
									ausfuehren: () => sofort_aufheben(s)
								}}
							>
								<div class="zeile">
									<span class="plakette-kalender" aria-hidden="true"><Symbol name="kalender" groesse="1.05em" /></span>
									<div class="inhalt" {...EIN_SATZ}>
										<div class="haupt">{s.titel}</div>
										<div class="neben"><Kurz text={spanne(s)} /></div>
										<div class="neben"><Kurz text="in {dauer(new Date(s.beginn).getTime() - jetzt.getTime())}" />{#if zusatz(s)}&nbsp;· {zusatz(s)}{/if}</div>
										<div class="neben klein">Von {s.von}</div>
									</div>
									<button
										class="text-knopf"
										type="button"
										aria-label="Absagen: {s.heisst}"
										onclick={() => {
											frage = s;
											frage_offen = true;
										}}>Absagen</button
									>
								</div>
							</Wischzeile>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if laeuft.length}
			<section class="gruppe" transition:slide={gleiten}>
				{#if geplant.length}<h2 class="kopf">Läuft</h2>{/if}
				<ul class="liste" style:--trenner-links="58px">
					{#each laeuft as s (s.id)}
						{@const r = rest(s)}
					<li
						use:langer_druck={(anker) => (menue = { s, anker })}
						transition:slide={gleiten}
					>
						<Wischzeile
							doppelt="rechts"
							links={{
								beschriftung: '+1\u00a0Std.',
								vorlesen: `Eine Stunde länger stumm: ${s.heisst}`,
								farbe: 'var(--stumm)',
								ausfuehren: () => verlaengern(s)
							}}
							rechts={{
								beschriftung: 'Aufheben',
								zerstoerend: true,
								ausfuehren: () => sofort_aufheben(s)
							}}
						>
						<div class="zeile">
							<span class="ring" aria-hidden="true">
								<svg viewBox="0 0 36 36">
									<circle class="spur" cx="18" cy="18" r="15.5" />
									<circle
										class="rest"
										cx="18"
										cy="18"
										r="15.5"
										pathLength="100"
										stroke-dasharray="{(r * 100).toFixed(1)} 100"
									/>
								</svg>
								<span class="mond"><Symbol name="stumm" gefuellt groesse="0.95em" /></span>
							</span>
							<div class="inhalt" {...EIN_SATZ}>
								<div class="haupt">{s.titel}</div>
								{#if zusatz(s)}<div class="neben" class:worte={s.zeile}>{zusatz(s)}</div>{/if}
								<div class="neben">
									<Kurz text="{s.zustand === 'pending' ? `Ab ${zeitpunkt(s.beginn, jetzt)} bis` : 'Bis'} {zeitpunkt(s.bis, jetzt)}&nbsp;· noch&nbsp;{dauer(new Date(s.bis).getTime() - jetzt.getTime())}" />
								</div>
								<div class="neben klein">
									Von {s.von}{#if s.trifft > 0}&nbsp;· betrifft {s.trifft}&nbsp;{s.trifft === 1 ? 'aktiven Alarm' : 'aktive Alarme'}{/if}
								</div>
							</div>
							<button
								class="text-knopf"
								type="button"
								aria-label="Aufheben: {s.heisst}"
								onclick={() => {
									frage = s;
									frage_offen = true;
								}}>Aufheben</button
							>
						</div>
						</Wischzeile>
					</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</Seite>

<Kontextmenue
	offen={menue !== null}
	anker={menue?.anker ?? null}
	titel={menue?.s.zeile ?? menue?.s.titel}
	eintraege={menue_eintraege}
	onschliessen={() => (menue = null)}
/>

<!-- Rückfragen als Aktionsblatt: unten am iPhone,
     „Abbrechen“ fett und getrennt, Zerstörendes in Rot. -->
<Aktionsblatt
	offen={wartung_offen}
	nachricht="Alles außer Kritischem stumm. Wie lange?"
	aktionen={WARTUNG_DAUERN.map((d) => ({ text: d.text, tun: () => void (wartung_sendet || wartung(d.wert)) }))}
	onabbrechen={() => (wartung_offen = false)}
/>

<Aktionsblatt
	offen={frage_offen}
	nachricht={frage
		? frage.zustand === 'pending'
			? `„${frage.heisst}“ findet nicht statt. Alarme melden sich zur geplanten Zeit wie sonst.`
			: frage.bleibt_stumm
				? 'Eine andere Stummschaltung gilt danach weiter.'
				: `„${frage.heisst}“ meldet sich danach wieder.`
		: undefined}
	aktionen={[
		{
			text: frage?.zustand === 'pending' ? 'Wartung absagen' : 'Stummschaltung aufheben',
			zerstoerend: true,
			tun: () => {
				const s = frage;
				frage_offen = false;
				if (s) void sofort_aufheben(s);
			}
		}
	]}
	onabbrechen={() => (frage_offen = false)}
/>

<WartungPlanen
	bind:offen={planen_offen}
	umfeld={data.planung.umfeld}
	feuernd={data.planung.feuernd}
	onplanen={planen}
/>

<style>
	/* Wie Leer.svelte: Kommt die Antwort, springt nichts. */
	.ungewiss {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: var(--raum-5) var(--raum-4) var(--raum-7);
	}

	/* Langer Druck gehört dem Kontextmenü. */
	.liste > li {
		-webkit-touch-callout: none;
		-webkit-user-select: none;
		user-select: none;
	}

	.ring {
		position: relative;
		flex: none;
		width: 30px;
		height: 30px;
		align-self: flex-start;
		display: grid;
		place-items: center;
	}

	.ring svg {
		position: absolute;
		inset: 0;
		transform: rotate(-90deg);
		fill: none;
		stroke-width: 3;
	}

	.ring .spur {
		stroke: var(--linie);
	}

	.ring .rest {
		stroke: var(--stumm);
		stroke-linecap: round;
		transition: stroke-dasharray 0.6s ease;
	}

	.mond {
		color: var(--stumm);
		display: inline-flex;
	}

	/* Ring und Kalender wachsen mit der Schrift (app.css, `--kaestchen`). */
	.ring,
	.plakette-kalender {
		width: var(--kaestchen);
		height: var(--kaestchen);
		font-size: min(1em, 29px);
	}

	@media (prefers-reduced-motion: reduce) {
		.ring .rest {
			transition: none;
		}
	}

	.klein {
		font-size: var(--fussnote);
	}

	/* Ganz steht es auf „Aktiv“. Bei größerer Schrift auch hier: Sonst bliebe vom Namen nur der Anfang. */
	.worte {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	@container style(--ab-xl: 1px) {
		.worte {
			-webkit-line-clamp: none;
			line-clamp: none;
		}
	}

	/* Aktionen in der Liste wie in iOS links mit Symbol, nicht mittig. */
	.zeile.knopf.wartung {
		justify-content: flex-start;
		text-align: left;
		gap: var(--raum-3);
	}

	.plakette-kalender {
		flex: none;
		width: 30px;
		height: 30px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		align-self: flex-start;
		background: var(--akzent-leise);
		color: var(--akzent);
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
</style>
