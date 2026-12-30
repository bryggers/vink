<script lang="ts">
	/**
	 * Was gerade aktiv ist. Je Alarmart eine Gruppe (wie die Mitteilung),
	 * darin je betroffene Instanz eine Zeile mit „seit …“. Kritisches
	 * zuerst, Stummgeschaltetes in einer eigenen Gruppe am Ende.
	 *
	 * Nach links wischen schaltet einen Alarm eine Stunde stumm, mit
	 * Rückgängig. Langer Druck (Rechtsklick am Mac) öffnet ein Kontextmenü:
	 * Dauer wählen, nur diesen oder alle seiner Art, Text kopieren. Ist
	 * nichts aktiv, grüßt die Seite und sagt, wie lange es schon ruhig ist.
	 * Nicht, solange ein kritischer Alarm stummgeschaltet ist (lib/aktiv.ts).
	 *
	 * Kommt ein Alarm dazu oder geht einer, gleiten die Zeilen auf und zu
	 * statt zu springen; ein neuer leuchtet kurz auf.
	 *
	 * In einem frischen Vink, bei dem noch nichts ankommen kann, stehen
	 * hier die ersten Schritte statt „Alles ruhig“: Das wäre gelogen.
	 * Ebenso nach dem Aufwachen, bis der Server geantwortet hat. Dann steht
	 * „Prüfe Alarme …“ an derselben Stelle, und nichts verrutscht. Was schon
	 * bekannt ist, bleibt stehen.
	 */
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { slide } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import Kontextmenue from '#lib/components/Kontextmenue.svelte';
	import Kurz from '#lib/components/Kurz.svelte';
	import { langer_druck } from '#lib/druck';
	import { DAUERN } from '#lib/stumm';
	import Wischzeile from '#lib/components/Wischzeile.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { ALLES_RUHIG, ruhe_ansagen, zweifel_ansagen } from '#lib/lage_ansage.svelte';
	import { gewissheit, von_vorhin } from '#lib/live.svelte';
	import { nachladen, nachsehen } from '#lib/nachladen';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { ohne_https } from '#lib/push';
	import { alle, laufende_zeit } from '#lib/uhr.svelte';
	import { fest } from '#lib/umbruch';
	import Kringel from '#lib/components/Kringel.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import SchwereSymbol from '#lib/components/SchwereSymbol.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import Ungewiss from '#lib/components/Ungewiss.svelte';
	import { zeile_aktiv } from '#lib/aktiv';
	import { benannt, ueberschrift, zeile } from '#lib/alarm';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { dauer, gruss, tage_seit, tag_ausgeschrieben, uhrzeit, vor, zeitpunkt } from '#lib/zeit';
	import { SCHWERE, schwere } from '#lib/schwere';

	let { data } = $props();

	const uhr = laufende_zeit(() => data.jetzt);
	const jetzt = $derived(uhr.ms);
	/*
	 * Einmal in der Minute nachfragen, so oft gleicht der Server ab. Antwortet
	 * Alertmanager nicht mehr, ist das kein Live-Ereignis, und ohne Nachfrage
	 * stünde „Alles ruhig“ weiter da, als wäre gerade abgeglichen worden.
	 */
	alle(60_000, nachsehen);

	type Gruppe = { name: string; titel: string; schwere: string; stumm: boolean; alarme: typeof data.alarme };

	const gruppen = $derived.by(() => {
		const nach_name = new Map<string, Gruppe>();
		for (const a of data.alarme) {
			const schluessel = `${a.unterdrueckt ? 'stumm' : 'laut'}|${a.name}`;
			let g = nach_name.get(schluessel);
			if (!g) {
				g = { name: a.name, titel: ueberschrift(a), schwere: a.schwere, stumm: a.unterdrueckt, alarme: [] };
				nach_name.set(schluessel, g);
			}
			g.alarme.push(a);
			if (a.schwere === 'critical') g.schwere = 'critical';
		}
		return [...nach_name.values()];
	});
	const laut = $derived(gruppen.filter((g) => !g.stumm));
	/** Antwortet Alertmanager nicht, kennt auch der Server nur den Stand von vorhin. Das Band oben sagt es, und „Alles ruhig“ weiß dann niemand. */
	const am_schweigt = $derived(data.abgleich?.ok === false);
	/** Eben neu gestartet, kennt er vielleicht noch nicht alles: Die Quellen melden ihm ihre Alarme erst nach und nach wieder. */
	const am_neu = $derived(data.abgleich?.anlauf === true);
	/** Dann hilft auch keine neue Frage: Er weiß es selbst nicht, oder niemand prüft, ob etwas los ist. Warum, sagt das Band oben. */
	const ratlos = $derived((am_schweigt || am_neu || data.ungeprueft) && laut.length === 0);
	/** Gleich nach einem Neustart hat Vink ihn noch gar nicht gefragt. */
	const am_noch_offen = $derived(data.alertmanager && !data.abgleich);
	const gewiss = $derived.by(() => {
		if (ratlos) return 'unbekannt';
		const g = gewissheit(data.frische);
		return g === 'sicher' && am_noch_offen ? 'prueft' : g;
	});
	const vorname = $derived((data.benutzer?.anzeigename ?? '').split(' ')[0]);
	/** Ohne sie steht dort „Alles ruhig“. */
	const satz = $derived(zeile_aktiv(data.alarme));
	/**
	 * Ist nur Stummes aktiv, sagt die Zeile auch, dass sonst nichts ist. Das
	 * braucht denselben Beleg wie „Alles ruhig“. Laute Alarme zeigt sie, auch
	 * während Vink noch nachfragt.
	 */
	const satz_offen = $derived(laut.length === 0 ? gewiss !== 'sicher' : gewiss === 'unbekannt' || von_vorhin(data.frische));

	/* Was sich oben ändert, während man liest, ist auch zu hören. Zuerst das Band, es sagt, warum. */
	neues_ansagen(() => (am_schweigt ? 'Alertmanager antwortet nicht.' : am_neu && 'Alertmanager ist erst seit Kurzem da.'));
	neues_ansagen(() => data.ungeprueft && 'Die Quelle der Regeln antwortet nicht.');
	const ruhig_da = $derived(data.eingerichtet && !satz && gewiss === 'sicher');
	zweifel_ansagen({
		gewiss: () => (satz && !satz_offen) || !data.eingerichtet ? 'sicher' : gewiss === 'sicher' && satz ? 'prueft' : gewiss,
		frische: () => data.frische,
		was: 'Alarme',
		satz: () => (satz ? satz.map((t) => t.text).join('') : ruhig_da ? ALLES_RUHIG : '')
	});
	ruhe_ansagen({ frische: () => data.frische, alarme: () => data.alarme, ruhig: () => ruhig_da });

	/** „Ruhig seit“: seit der letzten Entwarnung, sonst seit Beginn der Aufzeichnung. */
	const ruhig_seit = $derived(data.ruhe.ruhig_seit ?? data.ruhe.aufzeichnung_seit);
	const ohne_kritisch = $derived.by(() => {
		if (data.ruhe.letzter_kritisch) {
			const t = tage_seit(data.ruhe.letzter_kritisch, new Date(jetzt));
			return { wert: t === 0 ? 'Heute' : t === 1 ? '1\u00a0Tag' : `${t}\u00a0Tage`, heute: t === 0 };
		}
		if (data.ruhe.aufzeichnung_seit) {
			return { wert: 'Noch nie', heute: false, zusatz: `seit ${tag_ausgeschrieben(data.ruhe.aufzeichnung_seit)}` };
		}
		return null;
	});

	/** Auch „Ruhig seit“ ist eine Entwarnung: Solange sie nicht belegt ist, bleibt die Kachel leer. */
	const belegt = (wert: string) => (gewiss === 'sicher' ? wert : gewiss === 'unbekannt' ? '–' : '\u00a0');

	type Alarm = (typeof data.alarme)[number];

	/* Viele gleiche Alarme (etwa zwölf stumme Funkgeräte) verdrängen
	   sonst alles darunter: ab fünf erst drei zeigen, der Rest auf Tipp. */
	const ZEIGEN = 3;
	let aufgeklappt = $state(new Set<string>());
	const sichtbar = (g: Gruppe) =>
		g.alarme.length > ZEIGEN + 1 && !aufgeklappt.has(`${g.stumm}|${g.name}`) ? g.alarme.slice(0, ZEIGEN) : g.alarme;
	async function aufklappen(e: MouseEvent, g: Gruppe) {
		const knopf = e.currentTarget as HTMLElement;
		const liste = document.activeElement === knopf && knopf.closest('ul');
		aufgeklappt = new Set([...aufgeklappt, `${g.stumm}|${g.name}`]);
		await tick();
		// Mit dem Knopf ginge der Fokus. VoiceOver liest dort weiter, wo die neuen beginnen.
		if (liste) liste.querySelectorAll<HTMLElement>('a.zeile')[ZEIGEN]?.focus({ preventScroll: true });
	}

	/* Neu seit dem letzten Stand: kurz hervorheben. Der erste Stand zählt nicht. */
	let bekannt: Set<number> | null = null;
	let neu = $state(new Set<number>());
	$effect(() => {
		const ids = data.alarme.map((a) => a.id);
		if (bekannt) {
			const frisch = ids.filter((i) => !bekannt!.has(i));
			if (frisch.length > 0) {
				neu = new Set([...neu, ...frisch]);
				setTimeout(() => {
					neu = new Set([...neu].filter((i) => !frisch.includes(i)));
				}, 2600);
			}
		}
		bekannt = new Set(ids);
	});
	const ruhig = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	// Ohne animate:flip: Das nimmt die gehende Zeile sofort aus dem Fluss, und alles darunter springt.
	const gleiten = { duration: ruhig ? 0 : 280, easing: cubicOut };

	/** Woran Vink gerade arbeitet: welche Alarme, und ob sie danach stumm sind. */
	type Auftrag = { ids: number[]; stumm: boolean };
	let auftraege = $state.raw<Auftrag[]>([]);
	/** Die Zeile zeigt es, bis dort steht, was daraus geworden ist. */
	const arbeitet = (a: Alarm) => auftraege.some((x) => x.stumm !== a.unterdrueckt && x.ids.includes(a.id));

	/** Solange an einem dieser Alarme noch etwas läuft, tut ein zweiter Tipp oder Wisch nichts: Sonst wäre er zweimal stumm, und „Rückgängig“ nähme nur das zweite zurück. */
	async function arbeiten(x: Auftrag, tun: () => Promise<void>) {
		if (auftraege.some((y) => y.ids.some((id) => x.ids.includes(id)))) return;
		auftraege = [...auftraege, x];
		try {
			await tun();
		} finally {
			auftraege = auftraege.filter((y) => y !== x);
		}
	}

	function stummschalten(a: Alarm, titel: string, dauer_wert = '1h', umfang: 'dieser' | 'alle' = 'dieser') {
		const ids = umfang === 'alle' ? data.alarme.filter((x) => x.name === a.name && !x.unterdrueckt).map((x) => x.id) : [a.id];
		return arbeiten({ ids, stumm: true }, () => stumm_machen(a, ids, titel, dauer_wert, umfang));
	}

	async function stumm_machen(a: Alarm, ids: number[], titel: string, dauer_wert: string, umfang: 'dieser' | 'alle') {
		const was = umfang === 'alle' ? `Alle „${titel}“` : `„${benannt(a, data.alarme.filter((x) => x.id !== a.id))}“`;
		const r = await aktion<{ stumm_id: string | null; bis: string }>('/aktiv?/stumm', {
			id: String(a.id),
			mal: String(a.mal),
			dauer: dauer_wert,
			umfang
		});
		if (!r.ok) return hinweis_zeigen({ text: r.unklar ? `${was}: ${r.fehler}` : r.fehler }, r.unklar && 6000);
		await nachladen();
		const { stumm_id, bis } = r.daten;
		hinweis_zeigen({
			text: `${was} stumm bis ${zeitpunkt(bis, new Date())}`,
			// War er es schon, gibt es nichts zurückzunehmen.
			rueckgaengig: stumm_id
				? () =>
						arbeiten({ ids, stumm: false }, async () => {
							const z = await aktion('/aktiv?/aufheben', { id: stumm_id, bis });
							if (!z.ok) return hinweis_zeigen({ text: z.fehler });
							await nachladen();
						})
				: undefined
		});
	}

	const stumm = $derived(gruppen.filter((g) => g.stumm));

	/* Auf wischbaren Zeilen lädt ein aufgesetzter Finger nichts vor: Er will meist scrollen oder wischen, der Alarm käme umsonst. Mit der Maus schon. */
	const vorladen = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches ? undefined : 'false';

	/* --- Kontextmenü -------------------------------------------------------- */

	let menue = $state<{ a: Alarm; g: Gruppe; anker: DOMRect } | null>(null);
	let umfang = $state<'dieser' | 'alle'>('dieser');

	// Endet der Alarm unter dem offenen Menü, gibt es nichts mehr stummzuschalten.
	$effect(() => {
		if (menue && !data.alarme.some((a) => a.id === menue?.a.id)) menue = null;
	});

	function menue_auf(a: Alarm, g: Gruppe, anker: DOMRect) {
		umfang = 'dieser';
		menue = { a, g, anker };
	}

	async function kopieren(a: Alarm) {
		const text = `${ueberschrift(a)}: ${zeile(a)} (seit ${zeitpunkt(a.beginn, new Date())})`;
		try {
			await navigator.clipboard.writeText(text);
			hinweis_zeigen({ text: 'Text kopiert' });
		} catch {
			hinweis_zeigen({ text: 'Kopieren ging nicht.' });
		}
	}

	const menue_eintraege = $derived.by(() => {
		if (!menue) return [];
		const { a, g } = menue;
		const zu = () => (menue = null);
		const dauern = g.stumm
			? []
			: DAUERN.map((d) => ({
					// Hinter dem Doppelpunkt geht es klein weiter: „Stumm: bis morgen“.
					text: `Stumm: ${d.text.replace(/^B/, 'b')}`,
					tun: () => {
						zu();
						void stummschalten(a, g.titel, d.wert, umfang);
					}
				}));
		return [
			...dauern,
			{ text: 'Details', tun: () => (zu(), void goto(`/alarm/${a.id}`)) },
			{ text: 'Text kopieren', tun: () => (zu(), void kopieren(a)) }
		];
	});
</script>

<svelte:head><title>Aktiv – Vink</title></svelte:head>

<Seite titel="Aktiv">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	{#if data.abgleich && !data.abgleich.ok}
		<div class="band warnung">
			<SchwereSymbol schwere="warning" groesse="1.3em" ohne_wort />
			<p {...EIN_SATZ}>
				Alertmanager antwortet nicht. Die Liste zeigt <Kurz text={data.abgleich.stand ? `den Stand von ${zeitpunkt(data.abgleich.stand, new Date(jetzt))}` : 'den letzten Stand'} />;
				neue Alarme kommen trotzdem an, sobald er sie schickt.
			</p>
		</div>
	{:else if am_neu}
		<div class="band">
			<SchwereSymbol schwere="info" groesse="1.3em" ohne_wort />
			<p>Alertmanager ist erst seit Kurzem da und kennt vielleicht noch nicht alle Alarme.</p>
		</div>
	{/if}
	{#if data.ungeprueft}
		<div class="band warnung">
			<SchwereSymbol schwere="warning" groesse="1.3em" ohne_wort />
			<p>Die Quelle der Regeln antwortet nicht. <a href="/einstellungen/quellen">Verbindung prüfen</a></p>
		</div>
	{/if}
	{#if data.abgewiesen}
		<div class="band warnung">
			<SchwereSymbol schwere="warning" groesse="1.3em" ohne_wort />
			<p>
				<span {...EIN_SATZ}><Kurz text="Eine Meldung von {data.abgewiesen.von} hatte einen ungültigen Schlüssel ({zeitpunkt(data.abgewiesen.am, new Date(jetzt))}). Vink hat sie abgewiesen." /></span>
				<a href="/einstellungen/schluessel">Schlüssel ansehen</a>
			</p>
		</div>
	{:else if data.nie_gemeldet}
		<div class="band warnung">
			<SchwereSymbol schwere="warning" groesse="1.3em" ohne_wort />
			<p>Alertmanager hat Vink noch nie einen Alarm geschickt, deshalb klingelt kein Handy. Es fehlt der Eintrag in alertmanager.yml. <a href="/einstellungen/schluessel">So geht es</a></p>
		</div>
	{/if}

	{#if data.wartung}
		<a class="band wartung-band" href="/stumm">
			<Symbol name="stumm" gefuellt groesse="1.3em" />
			<p {...EIN_SATZ}>
				<strong><Kurz text="Wartung bis {zeitpunkt(data.wartung.bis, new Date(jetzt))}." /></strong>
				{data.wartung.stumm ? `Stumm: ${data.wartung.stumm}.` : 'Nur Kritisches meldet sich.'}
			</p>
			<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
		</a>
	{/if}

	{#if data.geplant_laeuft}
		<a class="band wartung-band" href="/stumm">
			<Symbol name="stumm" gefuellt groesse="1.3em" />
			<p {...EIN_SATZ}>
				<strong><Kurz text="{data.geplant_laeuft.anlass}: Wartung bis {zeitpunkt(data.geplant_laeuft.bis, new Date(jetzt))}." /></strong>
				Stumm: {data.geplant_laeuft.umfang}.
			</p>
			<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
		</a>
	{:else if data.geplant_bald}
		<a class="band wartung-band" href="/stumm">
			<Symbol name="kalender" groesse="1.3em" />
			<p {...EIN_SATZ}>
				<strong><Kurz text="{data.geplant_bald.anlass}: Wartung ab {zeitpunkt(data.geplant_bald.ab, new Date(jetzt))}" /></strong><Kurz text=" bis {zeitpunkt(data.geplant_bald.bis, new Date(data.geplant_bald.ab))}. Stumm: {data.geplant_bald.umfang}." />
			</p>
			<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
		</a>
	{/if}

	{#if data.push_bereit && data.geraete === 0 && data.eingerichtet}
		<div class="band">
			<Symbol name="aktiv" groesse="1.3em" />
			<p>
				Noch bekommt kein Gerät Mitteilungen.
				{#if data.ersatz}Bis dahin gehen die Alarme über den Ersatzweg{data.ersatz === 'Ersatzweg' ? '' : ` (${data.ersatz})`}.{/if}
				<a href="/einstellungen">Mitteilungen einschalten</a>
			</p>
		</div>
	{/if}

	{#if !data.eingerichtet}
		<div class="ruhig">
			<span class="winken"><Symbol name="aktiv" groesse="3em" /></span>
			<h2>Willkommen{vorname ? `, ${vorname}` : ''}</h2>
			<p>Noch kommt kein Alarm an. Drei Schritte, dann meldet sich Vink.</p>
		</div>
		<section class="gruppe">
			<ol class="liste schritte">
				<li>
					<a class="zeile" href="/einstellungen/quellen">
						<span class="nummer" aria-hidden="true">1</span>
						<div class="inhalt">
							<div class="haupt">Quellen verbinden</div>
							<div class="neben">Alertmanager, dazu vmalert oder Prometheus für die Regeln. Wer keinen Alertmanager hat, lässt das aus.</div>
						</div>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
					</a>
				</li>
				<li>
					<a class="zeile" href="/einstellungen/schluessel">
						<span class="nummer" aria-hidden="true">2</span>
						<div class="inhalt">
							<div class="haupt">Schlüssel anlegen</div>
							<div class="neben">Damit schicken Alertmanager, Grafana oder eine App ihre Alarme. Der fertige Eintrag steht gleich dabei.</div>
						</div>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
					</a>
				</li>
				<li>
					<a class="zeile" href="/einstellungen">
						<span class="nummer" aria-hidden="true">3</span>
						<div class="inhalt">
							<div class="haupt">Mitteilungen einschalten</div>
							<div class="neben">
								{ohne_https() ? 'Geht nur unter einer Adresse mit https. Gerade ist Vink über http geöffnet.' : 'Auf jedem Gerät einzeln. Am iPhone Vink vorher zum Home-Bildschirm hinzufügen.'}
							</div>
						</div>
						<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
					</a>
				</li>
			</ol>
		</section>
	{:else if !satz}
		<!-- Ist die Entwarnung gerade nicht belegt, steht an ihrer Stelle, was
		     Vink weiß. Ihr Platz bleibt, sonst spränge alles darunter bei
		     jedem Aufwachen hin und her. -->
		<div class="lage" class:offen={gewiss !== 'sicher'}>
			<div class="ruhig">
				<!-- Ein Haken, der sich einmal zeichnet – nur beim Aufrufen, nicht
				     bei jedem Nachladen (die Animation hängt am ersten Zeichnen). -->
				<svg class="haken" viewBox="0 0 64 64" aria-hidden="true">
					<circle cx="32" cy="32" r="29" />
					<path d="M19 33.5l9 9 18-20" />
				</svg>
				<h2>Alles ruhig</h2>
				<p>
					{gruss(new Date(jetzt))}{vorname ? `, ${vorname}` : ''}. {data.alarme.length > 0 ? 'Nur Stummgeschaltetes ist aktiv.' : 'Kein Alarm aktiv.'}
				</p>
			</div>
			{#if gewiss !== 'sicher'}<div class="statt"><Ungewiss {gewiss} gross ohne_knopf={ratlos} /></div>{/if}
		</div>

		{#if ruhig_seit || ohne_kritisch}
			<div class="kacheln" class:offen={gewiss !== 'sicher'} aria-hidden={gewiss !== 'sicher' ? 'true' : undefined}>
				{#if ruhig_seit}
					<div class="kachel" {...EIN_SATZ}>
						<span class="kachel-titel">Ruhig seit</span>
						<span class="kachel-wert"><Kurz text={belegt(dauer(jetzt - new Date(ruhig_seit).getTime()))} /></span>
						<span class="kachel-neben">{data.ruhe.ruhig_seit ? `letzte Entwarnung ${uhrzeit(ruhig_seit)}` : 'seit Beginn der Aufzeichnung'}</span>
					</div>
				{/if}
				{#if ohne_kritisch}
					<div class="kachel" {...EIN_SATZ}>
						<span class="kachel-titel">Ohne kritischen Alarm</span>
						<span class="kachel-wert" class:serie={gewiss === 'sicher' && !ohne_kritisch.heute}>{belegt(ohne_kritisch.wert)}</span>
						<span class="kachel-neben">
							<Kurz text={ohne_kritisch.zusatz ?? (data.ruhe.letzter_kritisch ? `zuletzt ${zeitpunkt(data.ruhe.letzter_kritisch, new Date(jetzt))}` : '')} />
						</span>
					</div>
				{/if}
			</div>
		{/if}
		{#if data.abgleich?.ok}
			<p class="abgeglichen" class:offen={gewiss !== 'sicher'}><Kurz text="Mit Alertmanager abgeglichen {vor(data.abgleich.am, new Date(jetzt)).replace(/\.$/, '')}." /></p>
		{/if}
	{:else if satz_offen}
		<div class="zusammenfassung"><Ungewiss {gewiss} ohne_knopf={ratlos} /></div>
	{:else}
		<p class="zusammenfassung">
			{#each satz as t}{#if t.rot}<strong>{t.text}</strong>{:else}{t.text}{/if}{/each}
		</p>
	{/if}

	{#each laut as g (g.name)}
		<div transition:slide={gleiten}>{@render gruppe(g)}</div>
	{/each}

	{#if stumm.length > 0}
		<h2 class="zwischentitel">Stummgeschaltet</h2>
		{#each stumm as g (g.name)}
			<div transition:slide={gleiten}>{@render gruppe(g)}</div>
		{/each}
	{/if}

	{#if data.behoben.length > 0}
		<section class="gruppe behoben" transition:slide={gleiten}>
			<h2 class="kopf">Kürzlich behoben</h2>
			<ul class="liste" style:--trenner-links="52px">
				{#each data.behoben as a (a.id)}
					<li transition:slide={gleiten}>
						<a class="zeile" href="/alarm/{a.id}">
							<SchwereSymbol schwere="behoben" groesse="1.4em" />
							<div class="inhalt">
								<div class="haupt">{ueberschrift(a)}</div>
								<div class="neben">
									{fest(zeile(a))}
								</div>
							</div>
							<span class="zeit">{a.ende ? uhrzeit(a.ende) : ''}</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</Seite>

<Kontextmenue
	offen={menue !== null}
	anker={menue?.anker ?? null}
	titel={menue ? zeile(menue.a) : undefined}
	eintraege={menue_eintraege}
	auswahl={menue && !menue.g.stumm
		? {
				frage: 'Stummschalten für',
				optionen: [
					{ text: 'Nur diesen', an: umfang === 'dieser', tun: () => (umfang = 'dieser') },
					{ text: 'Alle dieser Art', an: umfang === 'alle', tun: () => (umfang = 'alle') }
				]
			}
		: undefined}
	onschliessen={() => (menue = null)}
/>

{#snippet gruppe(g: Gruppe)}
	<section class="gruppe">
		<!-- iOS gibt die Teile einer Überschrift einzeln frei. Trägt sie selbst einen Namen und sind die Teile still, ist sie ein Satz. -->
		<h2 class="kopf" aria-label="{SCHWERE[schwere(g.schwere)].wort}: {g.titel}{g.alarme.length > 1 ? `, ${g.alarme.length} Alarme` : ''}">
			<span class="schwere" aria-hidden="true"><SchwereSymbol schwere={g.schwere} leise={g.stumm} groesse="1.25em" /></span>
			<span class="regel" aria-hidden="true">{g.titel}</span>
			{#if g.alarme.length > 1}<span class="anzahl" aria-hidden="true">{g.alarme.length}</span>{/if}
		</h2>
		<ul class="liste">
			{#each sichtbar(g) as a (a.id)}
				{@const ms = jetzt - new Date(a.beginn).getTime()}
				<li
					use:langer_druck={(r) => menue_auf(a, g, r)}
					class:neu={neu.has(a.id)}
					aria-busy={arbeitet(a) || undefined}
					transition:slide={gleiten}
				>
					<Wischzeile
						rechts={g.stumm
							? null
							: {
									beschriftung: '1\u00a0Std. stumm',
									vorlesen: `Eine Stunde stummschalten: ${zeile(a)}`,
									farbe: 'var(--stumm)',
									ausfuehren: () => stummschalten(a, g.titel)
								}}
					>
					<a class="zeile" href="/alarm/{a.id}" data-sveltekit-preload-data={vorladen}>
						<div class="inhalt">
							<div class="haupt">{fest(zeile(a))}</div>
							<div class="neben">
								<Kurz text="seit {dauer(ms)}" />{#if a.zusatz}&nbsp;· {a.zusatz}{/if}
							</div>
						</div>
						<span class="winkel">
							{#if arbeitet(a)}
								<Kringel groesse="1em" /><span class="nur-vorlesen">Einen Moment …</span>
							{:else}
								<Symbol name="winkel-rechts" groesse="1em" />
							{/if}
						</span>
					</a>
					</Wischzeile>
				</li>
			{/each}
			{#if sichtbar(g).length < g.alarme.length}
				<li transition:slide={gleiten}>
					<button class="zeile knopf mehr" type="button" onclick={(e) => void aufklappen(e, g)}>
						{g.alarme.length - ZEIGEN}&nbsp;weitere anzeigen
					</button>
				</li>
			{/if}
		</ul>
	</section>
{/snippet}

<style>
	.wartung-band {
		color: inherit;
		text-decoration: none;
		align-items: center;
		background: color-mix(in srgb, var(--stumm) 14%, var(--flaeche));
		-webkit-tap-highlight-color: transparent;
	}

	.wartung-band :global(svg) {
		color: var(--stumm);
	}

	.wartung-band p {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.wartung-band .winkel {
		color: var(--text-dritt);
	}

	.behoben .neben {
		display: -webkit-box;
		-webkit-line-clamp: 1;
		line-clamp: 1;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	/* Bei größerer Schrift ganz: Sonst stünde da nur noch das halbe Wichtige. */
	@container style(--ab-xl: 1px) {
		.behoben .neben {
			-webkit-line-clamp: none;
			line-clamp: none;
		}
	}

	.behoben .zeit {
		align-self: flex-start;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}

	.zeile.knopf.mehr {
		justify-content: flex-start;
		text-align: left;
		font-size: var(--unterzeile);
	}

	/* Langer Druck gehört dem Kontextmenü, nicht der Link-Vorschau von Safari. */
	/* Ein neuer Alarm leuchtet einmal in der Farbe der Schwere auf. */
	.liste > li.neu :global(.zeile) {
		animation: aufleuchten 2.4s ease-out;
	}

	@keyframes aufleuchten {
		0%,
		25% {
			background-color: color-mix(in srgb, var(--akzent) 22%, var(--flaeche));
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.liste > li.neu :global(.zeile) {
			animation: none;
		}
	}

	.liste > li {
		-webkit-touch-callout: none;
		-webkit-user-select: none;
		user-select: none;
	}

	/* Das Symbol steht bei der ersten Zeile, auch wenn der Name der Regel umbricht. */
	h2.kopf {
		flex-wrap: nowrap;
	}

	.schwere {
		flex: none;
		align-self: flex-start;
		display: inline-flex;
	}

	.regel {
		min-width: 0;
	}

	.zwischentitel {
		padding: 0 var(--raum-4);
		font-size: var(--titel-3);
		font-weight: 700;
		margin: var(--raum-3) 0 var(--raum-3);
	}

	.ruhig {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: var(--raum-2);
		padding: var(--raum-6) var(--raum-4) var(--raum-5);
	}

	/* Entwarnung und „Prüfe Alarme …“ liegen übereinander, der Platz reicht immer für beide. */
	.lage {
		display: grid;
	}

	.lage > * {
		grid-area: 1 / 1;
	}

	.statt {
		padding: var(--raum-6) var(--raum-4) var(--raum-5);
	}

	/* Unsichtbar, auch für VoiceOver, aber mit seinem Platz. */
	.offen .ruhig,
	.offen .kachel-neben,
	.offen.abgeglichen {
		visibility: hidden;
	}

	.winken {
		color: var(--text-dritt);
		display: inline-flex;
	}

	.schritte .nummer {
		flex: none;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		align-self: flex-start;
		background: var(--akzent-leise);
		color: var(--akzent);
		font-size: var(--unterzeile);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.haken {
		width: 72px;
		height: 72px;
		fill: none;
		stroke: var(--schwere-behoben);
		stroke-width: 3.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.haken circle {
		stroke-dasharray: 183;
		stroke-dashoffset: 183;
		animation: zeichnen 0.7s cubic-bezier(0.65, 0, 0.35, 1) 0.1s forwards;
	}

	.haken path {
		stroke-width: 4.5;
		stroke-dasharray: 48;
		stroke-dashoffset: 48;
		animation: zeichnen 0.4s cubic-bezier(0.65, 0, 0.35, 1) 0.65s forwards;
	}

	@keyframes zeichnen {
		to {
			stroke-dashoffset: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.haken circle,
		.haken path {
			animation: none;
			stroke-dashoffset: 0;
		}
	}

	.kacheln {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--raum-3);
		margin-bottom: var(--raum-4);
	}

	.kachel {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--raum-4);
		background: var(--flaeche);
		border-radius: var(--radius);
		min-width: 0;
	}

	.kachel-titel {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		font-weight: 600;
	}

	.kachel-wert {
		font-size: var(--titel-2);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
	}

	.kachel-wert.serie {
		color: var(--schwere-behoben);
	}

	.kachel-neben {
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}

	.abgeglichen {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}

	/* Darunter kommt immer eine Überschrift, deshalb 24 px wie zwischen zwei Gruppen. */
	.zusammenfassung {
		margin: calc(-1 * var(--raum-3)) 0 var(--raum-5);
		color: var(--text-zweit);
		font-size: var(--unterzeile);
	}

	.zusammenfassung strong {
		color: var(--schwere-kritisch);
		font-weight: 600;
	}

	.ruhig h2 {
		font-size: var(--titel-2);
		font-weight: 700;
		margin-top: var(--raum-2);
	}

	.ruhig p {
		color: var(--text-zweit);
		font-size: var(--hinweis);
	}
</style>
