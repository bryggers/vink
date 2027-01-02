<script lang="ts">
	/**
	 * Ein Alarm: was, seit wann, alle Labels, frühere Male – und
	 * Stummschalten über Alertmanager, für diesen einen oder für alle
	 * seiner Art. Aufheben fragt hier nach, weil es kein Rückgängig gibt.
	 * Kommt man über eine Mitteilung, landet man hier.
	 */
	import { slide } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { navigating, page } from '$app/state';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import Blatt from '#lib/components/Blatt.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import PlejeKarte from '#lib/components/PlejeKarte.svelte';
	import TageStreifen from '#lib/components/TageStreifen.svelte';
	import Verlaufskurve from '#lib/components/Verlaufskurve.svelte';
	import { aktion } from '#lib/aktion';
	import { ansagen } from '#lib/ansage';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { alarm_ansagen } from '#lib/lage_ansage.svelte';
	import { erneut, gewissheit } from '#lib/live.svelte';
	import { nachgereicht } from '#lib/nachgereicht.svelte';
	import { nur_fuer } from '#lib/nur_fuer.svelte';
	import { nachladen } from '#lib/nachladen';
	import { nach_safari } from '#lib/nach_safari';
	import { laufende_zeit } from '#lib/uhr.svelte';
	import { anmerkung_name, ist_adresse, LEISE_LABELS, ueberschrift, zeile } from '#lib/alarm';
	import { SCHWERE, schwere } from '#lib/schwere';
	import { DAUERN, WARTUNG_KOMMENTAR } from '#lib/stumm';
	import { kommentar_lesen } from '#lib/wartung';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import { fest, schlicht } from '#lib/umbruch';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { ausgeschrieben, dauer, tag_ausgeschrieben, uhrzeit, zeitpunkt } from '#lib/zeit';

	let { data } = $props();
	const a = $derived(data.alarm);
	const feuert = $derived(a.zustand === 'feuert');
	/** Auch „Behoben“ entwarnt. Bekommt Vink nichts mehr heraus, etwa ohne Netz, steht das statt dessen da. Einen Alarm, der feuert, zeigt die Seite immer. */
	const unbelegt = $derived(!feuert && gewissheit(data.frische) === 'unbekannt');
	alarm_ansagen(() => ({
		id: a.id,
		titel: ueberschrift(a),
		feuert,
		gewiss: gewissheit(data.frische),
		frische: data.frische,
		kritisch: a.schwere === 'critical' && !a.unterdrueckt
	}));
	const kurve = nachgereicht(() => data.alarm.id, () => data.kurve);
	const pleje = nachgereicht(() => data.alarm.id, () => data.pleje);
	/** Kommt sie nach, gilt bis dahin, was Pleje zuletzt sagte. */
	const karte = $derived(pleje.unterwegs ? (data.pleje_vorerst ?? null) : pleje.wert);
	const ruhig = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	/** Kommt doch nichts, klappt der freigehaltene Platz zu, statt zu verschwinden. */
	const klappen = { duration: ruhig ? 0 : 280, easing: cubicOut };
	// Woher: Aktiv, Verlauf oder eine Regel; nur eigene Pfade.
	const von = $derived.by(() => {
		const v = page.url.searchParams.get('von') ?? '';
		return v === '/verlauf' || v.startsWith('/regeln/regel/') ? v : '/aktiv';
	});
	const von_text = $derived(von === '/verlauf' ? 'Verlauf' : von.startsWith('/regeln/') ? 'Regel' : 'Aktiv');
	const regel = $derived(a.regel);

	/**
	 * Was eine Schaltung umfasst, erkannt am Kommentar, mit dem Vink sie
	 * anlegt. „Nur diesen“ wäre bei einer Wartung falsch: „Aufheben“ beendet
	 * sie ganz. Was jemand anders anlegte, sagt sein eigener Kommentar.
	 */
	function umfasst(s: { kommentar: string; alle: boolean }): string {
		if (s.kommentar === WARTUNG_KOMMENTAR) return 'Wartung';
		const geplant = kommentar_lesen(s.kommentar);
		if (geplant) return `Wartung „${geplant.anlass}“`;
		if (s.kommentar.startsWith('Vink: Regel ')) return 'Die ganze Regel';
		if (!s.kommentar.startsWith('Vink: ')) return s.kommentar || 'Stummschaltung';
		return s.alle ? `Alle ${a.name}` : 'Nur diesen';
	}

	/** Geht dieselbe Zeile wieder auf, ist es ein anderes Mal: Das Blatt von vorhin meinte das davor. */
	const dieses = $derived(`${a.id}/${a.mal}`);
	const blatt = nur_fuer(() => dieses);
	let umfang = $state<'dieser' | 'alle'>('dieser');
	/** An welchen Alarmen gerade etwas unterwegs ist. Eine Mitteilung kann dazwischen zu einem anderen führen, dort geht alles weiter. */
	let unterwegs = $state.raw<number[]>([]);
	const sendet = $derived(unterwegs.includes(a.id));

	const labels = $derived(Object.entries(a.labels).filter(([k]) => !LEISE_LABELS.has(k)));
	const in_ha = $derived(ist_adresse(a.annotationen.home_assistant ?? '') ? a.annotationen.home_assistant : null);
	const weitere = $derived(
		Object.entries(a.annotationen)
			.filter(([k, v]) => !['summary', 'description', 'title', 'message'].includes(k) && anmerkung_name(k) && v)
			// Dorthin führen schon die Karte und der Link oben.
			.filter(([k, v]) => !(k === 'pleje' && data.pleje) && !(k === 'home_assistant' && ist_adresse(v)))
			.map(([k, v]) => ({ k, name: anmerkung_name(k), v }))
	);
	const uhr = laufende_zeit(() => data.jetzt);
	const jetzt = $derived(uhr.ms);
	const laenge = $derived((a.ende ? new Date(a.ende).getTime() : jetzt) - new Date(a.beginn).getTime());
	const aufheben = nur_fuer(() => dieses);
	let frage = $state.raw<{ id: string; formular: HTMLFormElement } | null>(null);
	const gewaehlt = $derived(data.stumm?.find((s) => s.id === frage?.id));
	const beenden = nur_fuer(() => dieses);
	let beenden_form: HTMLFormElement | undefined = $state();
	// Endet der Alarm, während ein Blatt offen ist, gibt es nichts mehr stummzuschalten oder zu beenden.
	$effect(() => {
		if (!feuert) blatt.offen = false;
		if (!feuert || !gewaehlt) aufheben.offen = false;
		if (!a.von_hand) beenden.offen = false;
	});

	/** Was dabei schiefging, und an welchem Alarm. */
	let fehler = $state.raw<{ alarm: number; text: string } | null>(null);

	const GETAN = {
		aufheben: (titel: string) => `Stummschaltung für ${titel} aufgehoben`,
		stummschalten: (titel: string) => `${titel} ist stumm`,
		beenden: (titel: string) => `${titel} ist behoben`
	};
	/** Auf dieser Seite sieht man es an der Zeile, deshalb ist es nur zu hören. Dass er behoben ist, sagt `alarm_ansagen`. */
	const HIER_GETAN = {
		// Vielleicht hat ihn noch jemand stummgeschaltet.
		aufheben: (titel: string) => (a.unterdrueckt ? `Stummschaltung für ${titel} aufgehoben.` : `${titel} meldet sich wieder.`),
		stummschalten: (titel: string, { bis }: { bis?: string }) => ausgeschrieben(`${titel} ist stumm${bis ? ` bis ${zeitpunkt(bis, new Date())}` : ''}.`)
	};
	/**
	 * Schickt ein Formular ab, auch wenn es gerade schon zurück zur Liste geht:
	 * Der Alarm steht dann noch da, die Adresse ist aber schon ihre, und ein
	 * `?/aufheben` ginge an sie. Deshalb nennt jedes Formular seinen Alarm. Ist
	 * man danach nicht mehr hier, steht unten im Hinweis, was daraus wurde.
	 * Solange es läuft, tut ein zweiter Tipp nichts.
	 */
	const absenden = (was: keyof typeof GETAN, nur_diesen = true) => async (e: SubmitEvent) => {
		e.preventDefault();
		if (sendet || (was === 'stummschalten' && !blatt.offen)) return;
		const [{ id }, fuer] = [a, dieses];
		unterwegs = [...unterwegs, id];
		fehler = null;
		const titel = `„${nur_diesen ? a.heisst : ueberschrift(a)}“`;
		const hier = () => page.url.pathname === `/alarm/${id}` && !navigating.to;
		const f = e.target as HTMLFormElement;
		const r = await aktion<{ bis?: string }>(f.action, Object.fromEntries(new FormData(f, e.submitter)) as Record<string, string>);
		if (r.ok) {
			await nachladen();
			if (!hier()) hinweis_zeigen({ text: GETAN[was](titel) });
			else if (was !== 'beenden') ansagen(HIER_GETAN[was](titel, r.daten));
		} else if (hier()) fehler = { alarm: id, text: r.fehler };
		else hinweis_zeigen({ text: `${titel}: ${r.fehler}` });
		unterwegs = unterwegs.filter((x) => x !== id);
		blatt.fertig(fuer);
	};

	async function kopieren(wert: string) {
		try {
			await navigator.clipboard.writeText(wert);
			hinweis_zeigen({ text: `„${wert.length > 40 ? wert.slice(0, 39) + '…' : wert}“ kopiert` });
		} catch {
			hinweis_zeigen({ text: 'Kopieren ging nicht.' });
		}
	}

	/** Teilen-Blatt von iOS (Nachricht an jemanden, Notiz); sonst kopieren. */
	async function teilen() {
		const text = [
			`${feuert ? SCHWERE[schwere(a.schwere)].wort : unbelegt ? 'Zuletzt behoben' : 'Behoben'}: ${ueberschrift(a)}`,
			zeile(a),
			schlicht(`${feuert ? 'Aktiv seit' : 'Dauerte'} ${dauer(laenge)} (Beginn ${zeitpunkt(a.beginn, new Date(jetzt))})`)
		].join('\n');
		const url = `${location.origin}/alarm/${a.id}`;
		if (navigator.share) {
			try {
				await navigator.share({ title: ueberschrift(a), text, url });
			} catch {
				/* abgebrochen */
			}
			return;
		}
		try {
			await navigator.clipboard.writeText(`${text}\n${url}`);
			hinweis_zeigen({ text: 'Text und Link kopiert' });
		} catch {
			hinweis_zeigen({ text: 'Kopieren ging nicht.' });
		}
	}
</script>

<svelte:head><title>{ueberschrift(a)} – Vink</title></svelte:head>

<Seite zurueck={{ href: von, text: von_text }}>
	{#snippet rechts()}
		<button class="teilen" type="button" onclick={teilen} aria-label="Teilen">
			<Symbol name="teilen" groesse="1.35em" />
		</button>
	{/snippet}
	<header class="kopf">
		{#if unbelegt}<span class="ungewiss"><Symbol name="ohne-netz" groesse="2.6em" /></span>{:else}<SchwereSymbol schwere={feuert ? a.schwere : 'behoben'} groesse="2.6em" ohne_wort />{/if}
		<div>
			<p class="art">
				{feuert ? SCHWERE[schwere(a.schwere)].wort : unbelegt ? 'Stand unbekannt' : 'Behoben'}{#if a.unterdrueckt}{' · stumm'}{/if}
			</p>
			<h1>{ueberschrift(a)}</h1>
		</div>
	</header>

	<p class="beschreibung">{fest(zeile(a))}</p>
	{#if unbelegt}
		<p class="beschreibung">Zuletzt war er behoben. <button class="nochmal" type="button" onclick={erneut}>Erneut versuchen</button></p>
	{/if}

	{#if fehler?.alarm === a.id}
		<div class="band kritisch" role="alert">
			<SchwereSymbol schwere="critical" groesse="1.3em" ohne_wort />
			<p>{fehler.text}</p>
		</div>
	{/if}

	{#if (regel && von !== regel) || a.quelle || in_ha}
		<p class="verweise">
			{#if regel && von !== regel}
				<a class="verweis" href={regel}>Zur Regel <Symbol name="winkel-rechts" groesse="0.85em" /></a>
			{/if}
			{#if a.quelle}
				<a class="verweis" href={a.quelle.link} target="_blank" rel="noreferrer" onclick={nach_safari}>
					In {a.quelle.name} ansehen <Symbol name="winkel-rechts" groesse="0.85em" />
				</a>
			{/if}
			{#if in_ha}
				<a class="verweis" href={in_ha} target="_blank" rel="noreferrer" onclick={nach_safari}>
					In Home Assistant ansehen <Symbol name="winkel-rechts" groesse="0.85em" />
				</a>
			{/if}
		</p>
	{/if}

	<!-- Ein anderer Alarm fängt neu an: Was zum vorigen gehörte, klappt nicht erst noch zu. -->
	{#key a.id}
		{#if karte}
			<!-- Kommt sie überraschend spät, schiebt sie sich sanft dazwischen. War der Platz schon frei, setzt sie sich hinein. -->
			<div in:slide={{ ...klappen, duration: data.pleje_kommt ? 0 : klappen.duration }} out:slide={klappen}>
				<PlejeKarte {karte} alarm={a} />
			</div>
		{:else if pleje.unterwegs && data.pleje_kommt}
			<!-- So hoch wie eine gewöhnliche Aufgabe in PlejeKarte.svelte: vier Angaben, der Knopf, der Fußtext. -->
			<section class="gruppe" aria-busy="true" out:slide={{ ...klappen, duration: karte ? 0 : klappen.duration }}>
				<h2>Pflege</h2>
				<ul class="liste">
					{#each { length: 5 } as _, i (i)}<li><div class="zeile"><span class="haupt">&nbsp;</span></div></li>{/each}
				</ul>
				<p class="fuss">Aus Pleje. Eingetragen wird es dort, der Alarm endet kurz danach von selbst.</p>
			</section>
		{/if}

		{#if kurve.wert || kurve.unterwegs}
			<section class="gruppe" out:slide={klappen}>
				<h2>Verlauf</h2>
				<Verlaufskurve
					id={a.id}
					anfang={kurve.wert}
					beginn={a.beginn}
					ende={a.ende}
					farbe={feuert ? SCHWERE[schwere(a.schwere)].farbe : 'var(--schwere-behoben)'}
				/>
				<!-- Erklärt nur das Bild. -->
				<p class="fuss" aria-hidden="true">
					Der Messwert der Regel{#if data.mit_schwelle}, gestrichelt ihre Schwelle{/if}. Getönt:
					{feuert ? 'seit wann der Alarm aktiv ist' : 'solange der Alarm aktiv war'}.
				</p>
			</section>
		{/if}
	{/key}

	<section class="gruppe">
		<ul class="liste">
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">{feuert ? 'Aktiv seit' : 'Dauerte'}</span>
					<span class="wert"><Kurz text={dauer(laenge)} /></span>
				</div>
			</li>
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">Beginn</span>
					<span class="wert"><Kurz text={zeitpunkt(a.beginn, new Date(jetzt))} /></span>
				</div>
			</li>
			{#if a.ende}
				<li>
					<div class="zeile" {...EIN_SATZ}>
						<span class="haupt">Behoben</span>
						<span class="wert"><Kurz text={zeitpunkt(a.ende, new Date(jetzt))} /></span>
					</div>
				</li>
			{/if}
			<li>
				<div class="zeile" {...EIN_SATZ}>
					<span class="haupt">In 30&nbsp;Tagen</span>
					<span class="wert">{data.haeufigkeit}-mal aktiv</span>
				</div>
			</li>
			{#if data.haeufigkeit > 1}
				<li>
					<TageStreifen
						je_tag={data.je_tag}
						jetzt={uhr.ms}
						farbe={feuert ? SCHWERE[schwere(a.schwere)].farbe : 'var(--text-zweit)'}
						beschriftung="{ueberschrift(a)} in 30 Tagen"
					/>
				</li>
			{/if}
		</ul>
	</section>

	{#if feuert}
		<section class="gruppe">
			{#if data.stumm === null}
				<p class="fuss">Alertmanager ist gerade nicht erreichbar, Stummschalten geht nicht.</p>
			{:else if data.stumm.length > 0}
				<ul class="liste">
					{#each data.stumm as s (s.id)}
						<li>
							<form method="POST" action="/alarm/{a.id}?/aufheben" onsubmit={absenden('aufheben', umfasst(s) === 'Nur diesen')}>
								<input type="hidden" name="id" value={s.id} />
								<div class="zeile">
									<span class="symbol-stumm"><Symbol name="stumm" gefuellt groesse="1.4em" /></span>
									<div class="inhalt" {...EIN_SATZ}>
										<div class="haupt"><Kurz text="Stumm bis {zeitpunkt(s.bis, new Date(jetzt))}" /></div>
										<div class="neben">{umfasst(s)}&nbsp;· von {s.von}</div>
									</div>
									<button
										type="button"
										class="kapselknopf"
										aria-label="Aufheben: {umfasst(s)}"
										aria-disabled={sendet}
										onclick={(e) => {
											if (sendet) return;
											frage = { id: s.id, formular: e.currentTarget.form! };
											aufheben.offen = true;
										}}>Aufheben</button
									>
								</div>
							</form>
						</li>
					{/each}
				</ul>
			{:else}
				<ul class="liste">
					<li>
						<button class="zeile knopf" type="button" onclick={() => ((umfang = 'dieser'), (blatt.offen = true))}>
							<Symbol name="stumm" groesse="1.2em" /> Stummschalten …
						</button>
					</li>
				</ul>
				<p class="fuss">Stumm heißt: keine Mitteilung, bis die Zeit um ist. Der Alarm bleibt sichtbar.</p>
			{/if}
		</section>
	{/if}

	{#if a.von_hand}
		<section class="gruppe">
			<ul class="liste">
				<li>
					<button class="zeile knopf" type="button" onclick={() => (beenden.offen = true)}>Als behoben eintragen …</button>
				</li>
			</ul>
			<p class="fuss">Sonst endet er, sobald sein Absender Entwarnung schickt.</p>
		</section>
		<form method="POST" action="/alarm/{a.id}?/beenden" onsubmit={absenden('beenden')} bind:this={beenden_form} hidden><input type="hidden" name="mal" value={a.mal} /></form>
	{/if}

	{#if labels.length > 0}
		<section class="gruppe">
			<h2>Labels</h2>
			<ul class="liste">
				{#each labels as [k, v] (k)}
					<li>
						<button class="zeile knopf label" type="button" onclick={() => kopieren(v)} aria-label="{k}: {v}. Kopieren">
							<span class="haupt schluessel">{k}</span>
							<span class="wert">{v}</span>
						</button>
					</li>
				{/each}
			</ul>
			<p class="fuss">Tippen kopiert den Wert.</p>
		</section>
	{/if}

	{#if weitere.length > 0}
		<section class="gruppe">
			<h2>Weitere Angaben</h2>
			<ul class="liste">
				{#each weitere as w (w.k)}
					<li>
						{#if ist_adresse(w.v)}
							<div class="zeile">
								<span class="haupt" class:schluessel={w.name === w.k} aria-hidden="true">{w.name}</span>
								<span class="wert"><a href={w.v} aria-label="{w.name} öffnen" target="_blank" rel="noreferrer" onclick={nach_safari}><span aria-hidden="true">Öffnen</span></a></span>
							</div>
						{:else}
							<div class="zeile" {...EIN_SATZ}>
								<span class="haupt" class:schluessel={w.name === w.k}>{w.name}</span>
								<span class="wert">{w.v}</span>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.frueher.length > 0}
		<section class="gruppe">
			<h2>Frühere Male</h2>
			<ul class="liste">
				{#each data.frueher as f (f.id)}
					<li>
						<a class="zeile" href="/alarm/{f.id}?von={encodeURIComponent(von)}">
							<div class="inhalt">
								<div class="haupt">{tag_ausgeschrieben(f.beginn)}</div>
								<div class="neben">
									<Kurz text="{uhrzeit(f.beginn)}&nbsp;· {f.ende ? dauer(new Date(f.ende).getTime() - new Date(f.beginn).getTime()) : 'aktiv'}" />
								</div>
							</div>
							<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<p class="kennung">{a.name}&nbsp;· {a.meldungen}-mal gemeldet</p>
</Seite>

<Blatt bind:offen={blatt.offen} titel="Wie lange stumm?">
	<div class="umfang">
		<div class="segmente" role="group" aria-label="Was stummschalten">
			<button type="button" aria-pressed={umfang === 'dieser'} onclick={() => (umfang = 'dieser')}>Nur diesen</button>
			<button type="button" aria-pressed={umfang === 'alle'} onclick={() => (umfang = 'alle')}>Alle dieser Art</button>
		</div>
	</div>
	<form method="POST" action="/alarm/{a.id}?/stummschalten" class="wahl" onsubmit={absenden('stummschalten', umfang === 'dieser')}>
		<input type="hidden" name="umfang" value={umfang} />
		<input type="hidden" name="mal" value={a.mal} />
		{#each DAUERN as d (d.wert)}
			<button name="dauer" value={d.wert} aria-disabled={sendet}>{d.text}</button>
		{/each}
	</form>
</Blatt>

<Aktionsblatt
	offen={aufheben.offen}
	nachricht={gewaehlt ? `„${umfasst(gewaehlt)}“ von ${gewaehlt.von} aufheben? Das lässt sich hier nicht rückgängig machen.` : undefined}
	aktionen={[
		{
			text: 'Stummschaltung aufheben',
			zerstoerend: true,
			tun: () => {
				if (aufheben.offen && gewaehlt && frage?.formular.isConnected) frage.formular.requestSubmit();
				aufheben.offen = false;
			}
		}
	]}
	onabbrechen={() => (aufheben.offen = false)}
/>

<Aktionsblatt
	offen={beenden.offen}
	nachricht="Meldet der Absender ihn noch einmal, ist er wieder aktiv."
	aktionen={[
		{
			text: 'Als behoben eintragen',
			tun: () => {
				if (beenden.offen) beenden_form?.requestSubmit();
				beenden.offen = false;
			}
		}
	]}
	onabbrechen={() => (beenden.offen = false)}
/>

<style>
	.verweise {
		display: flex;
		flex-wrap: wrap;
		gap: var(--raum-4);
		margin: calc(-1 * var(--raum-2)) 0 var(--raum-5);
	}

	.verweise .verweis {
		margin: 0;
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

	.zeile.knopf.label {
		width: 100%;
		justify-content: flex-start;
		text-align: left;
		color: var(--text);
		cursor: copy;
		-webkit-tap-highlight-color: transparent;
	}

	.zeile.knopf.label:active {
		background: var(--flaeche-gedrueckt);
	}

	.teilen {
		display: inline-grid;
		place-items: center;
		width: var(--treffflaeche);
		height: var(--treffflaeche);
		border: none;
		border-radius: var(--radius-rund);
		background: none;
		color: var(--akzent);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.kopf {
		display: flex;
		gap: var(--raum-3);
		align-items: flex-start;
		margin: var(--raum-2) 0 var(--raum-3);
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

	.beschreibung {
		font-size: var(--koerper);
		margin: 0 0 var(--raum-5);
		overflow-wrap: anywhere;
	}

	.ungewiss {
		color: var(--text-zweit);
	}

	.nochmal {
		padding: 0;
		border: 0;
		background: none;
		color: var(--akzent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.schluessel {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}

	.symbol-stumm {
		color: var(--text-zweit);
		display: inline-flex;
	}

	.kennung {
		overflow-wrap: anywhere;
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		margin-top: var(--raum-2);
	}

	.wahl {
		display: flex;
		flex-direction: column;
		border-radius: 0 0 var(--radius) var(--radius);
		overflow: hidden;
		background: var(--flaeche-hoch);
	}

	.wahl button {
		min-height: 56px;
		position: relative;
		border: 0;
		background: none;
		color: var(--akzent);
		font-size: var(--titel-3);
		cursor: pointer;
	}

	/* Linien wie im Aktionsblatt: 16 px vor beiden Rändern. Über der ersten Dauer steht der Umschalter. */
	.wahl button + button::before {
		content: '';
		position: absolute;
		top: 0;
		right: var(--raum-4);
		left: var(--raum-4);
		border-top: 0.5px solid var(--linie);
	}

	.wahl button:active::before,
	.wahl button:active + button::before {
		border-color: transparent;
	}

	.wahl button:active {
		background: var(--flaeche-gedrueckt);
	}

	/* iPhone quer: niedrigere Zeilen, die Liste rollt (app.css). */
	@media (max-height: 499px) {
		.wahl button {
			flex: none;
			min-height: var(--treffflaeche);
		}
	}

	.umfang {
		background: var(--flaeche-hoch);
		padding: var(--raum-2) var(--raum-3) var(--raum-3);
		margin-bottom: calc(-1 * var(--raum-2));
	}

	.umfang .segmente {
		margin: 0;
	}

	.umfang .segmente button {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		padding: 0 var(--raum-2);
	}

	/* Beides passt immer hinein, und abgeschnitten wäre auch die Trefffläche (app.css). */
	.umfang .segmente button {
		overflow: visible;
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
