<script lang="ts">
	/**
	 * Inhalt der Einstellungen: Mitteilungen auf diesem Gerät (an/aus, nur
	 * kritische, Entwarnungen, Nachtruhe), Probe, die eigenen Geräte, die
	 * Einrichtung und Abmelden. Aufgebaut wie die iOS-Einstellungen
	 * (gruppierte Listen). Steht als Seite (/einstellungen, iPad und Mac)
	 * und im Blatt vom Profilbild aus (iPhone, EinstellungenBlatt.svelte);
	 * was tiefer geht, ist auf beiden Wegen eine eigene Seite. `neu_laden`
	 * holt nach einer Änderung frische Daten.
	 */
	import type { EinstellungenDaten } from '#lib/einstellungen';
	import { onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { keine_verbindung } from '#lib/netz';
	import Kurz from './Kurz.svelte';
	import Plakette from './Plakette.svelte';
	import Symbol from './Symbol.svelte';
	import Schalter from './Schalter.svelte';
	import {
		abmelden,
		als_app_installiert,
		anmelden,
		eigener_endpunkt,
		einstellen,
		ohne_https,
		probe_senden,
		vom_konto_abmelden,
		zustand_lesen,
		zustand_vermutet
	} from '#lib/push';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { vor, zeitpunkt } from '#lib/zeit';

	let { data, neu_laden }: { data: EinstellungenDaten; neu_laden: () => Promise<unknown> } = $props();

	const bekannt = () => data.geraete.map((g) => g.endpunkt);
	const vermutet = untrack(() => zustand_vermutet(data.push_bereit, bekannt()));
	let zustand = $state(vermutet.zustand);
	let endpunkt = $state(vermutet.endpunkt);
	/** Bis der Browser geantwortet hat, ist es nur vermutet. So lange lässt sich nichts umschalten. */
	let steht_fest = $state(false);
	const installiert = typeof window === 'undefined' || als_app_installiert();
	let meldung = $state<string | null>(null);
	neues_ansagen(() => meldung);
	let beschaeftigt = $state(false);

	const dieses = $derived(data.geraete.find((g) => g.endpunkt === endpunkt) ?? null);
	let nur_kritisch = $state(false);
	let entwarnungen = $state(true);
	let ruhe_an = $state(false);
	let ruhe_von = $state(22);
	let ruhe_bis = $state(7);
	/** Es gilt, was der Server zu diesem Gerät weiß, auch wenn das Speichern scheiterte. */
	function uebernehmen() {
		if (weg || !dieses) return;
		nur_kritisch = dieses.umfang === 'kritisch';
		entwarnungen = dieses.entwarnungen;
		ruhe_an = dieses.ruhe !== null;
		if (dieses.ruhe) {
			ruhe_von = dieses.ruhe.von;
			ruhe_bis = dieses.ruhe.bis;
		}
	}
	$effect(uebernehmen);
	const STUNDEN = Array.from({ length: 24 }, (_, h) => h);
	const ruhe_speichern = () =>
		void speichern({ ruhe: ruhe_an ? { von: ruhe_von, bis: ruhe_bis } : null });

	/** Ist das Blatt inzwischen zu, sind auch seine Daten weg. */
	let weg = false;
	onDestroy(() => (weg = true));
	let laeufe = 0;
	async function lesen() {
		if (weg) return;
		const lauf = ++laeufe;
		const [hier, z] = await Promise.all([eigener_endpunkt(), zustand_lesen(data.push_bereit, bekannt())]);
		// Kamen inzwischen neue Daten, gilt deren Lauf.
		if (lauf !== laeufe) return;
		endpunkt = hier;
		zustand = z;
		steht_fest = true;
	}
	// Mit jedem neuen Stand noch einmal: Vielleicht kennt der Server dieses Gerät nicht mehr.
	$effect(() => void lesen());

	/** `false`, wenn es nicht geklappt hat: Dann springt der Schalter zurück. */
	async function umschalten(an: boolean): Promise<boolean> {
		beschaeftigt = true;
		meldung = null;
		try {
			zustand = an ? await anmelden(data.push_schluessel ?? '', bekannt()) : await abmelden();
			endpunkt = await eigener_endpunkt();
			await neu_laden();
			if (zustand === 'verweigert') meldung = 'Mitteilungen sind in den Systemeinstellungen für Vink verboten.';
		} catch (f) {
			meldung = (f as Error).message;
			await lesen();
		} finally {
			beschaeftigt = false;
		}
		return (zustand === 'an') === an;
	}

	async function speichern(werte: Parameters<typeof einstellen>[0]) {
		meldung = null;
		try {
			await einstellen(werte);
			await neu_laden();
		} catch (f) {
			meldung = (f as Error).message;
			uebernehmen();
		}
	}

	async function probe() {
		if (beschaeftigt) return;
		beschaeftigt = true;
		meldung = null;
		try {
			const n = await probe_senden();
			meldung = n > 0 ? `Probe an ${n}\u00a0${n === 1 ? 'Gerät' : 'Geräte'} geschickt.` : 'Kein Gerät hat die Probe angenommen.';
			await neu_laden();
		} catch (f) {
			meldung = (f as Error).message;
		} finally {
			beschaeftigt = false;
		}
	}

	let meldet_ab = false;
	async function abmelden_vom_konto() {
		if (meldet_ab) return;
		meldet_ab = true;
		const ab = await vom_konto_abmelden();
		if (ab) {
			// Ganz neu laden: Kommt die Seite nicht, stünde hier sonst weiter, was nur Angemeldete sehen.
			location.replace('/abgemeldet');
			return;
		}
		meldet_ab = false;
		keine_verbindung();
	}
</script>

<!-- Kontokarte oben wie in den Einstellungen von iOS: Bild, Name,
     darunter klein, woher das Konto kommt. -->
<section class="gruppe">
	<div class="liste">
		<a class="zeile konto" href="/einstellungen/profil">
			<Plakette anzeigename={data.benutzer?.anzeigename} bildUrl={data.benutzer?.bild ?? null} groesse={60} />
			<div class="inhalt">
				<div class="konto-name">{data.benutzer?.anzeigename}</div>
				<div class="konto-neben">{data.anbieter ? `${data.anbieter}\u00a0· ` : ''}{data.benutzer?.benutzername}</div>
			</div>
			<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
		</a>
	</div>
</section>

<section class="gruppe">
	<h2>Mitteilungen auf diesem Gerät</h2>
	{#if zustand === 'unmoeglich'}
		<div class="liste hinweis">
			{#if ohne_https()}
				<p>Mitteilungen lässt der Browser nur unter einer Adresse mit https zu. Gerade ist Vink über http geöffnet.</p>
			{:else if !installiert}
				<p><strong>Erst zum Home-Bildschirm hinzufügen.</strong></p>
				<p>
					Auf dem iPhone kommen Mitteilungen nur in der installierten Fassung an: in Safari unten auf
					<em>Teilen</em> tippen, dann <em>Zum Home-Bildschirm</em>. Danach Vink von dort öffnen und hier
					einschalten.
				</p>
			{:else}
				<p>Dieser Browser kann keine Mitteilungen empfangen.</p>
			{/if}
		</div>
	{:else if zustand === 'nicht_eingerichtet'}
		<div class="liste hinweis"><p>Auf dem Server fehlen die Schlüssel für Mitteilungen (VAPID_PUBLIC_KEY und VAPID_PRIVATE_KEY).</p></div>
	{:else}
		<ul class="liste" inert={!steht_fest}>
			<li>
				<Schalter
					text="Mitteilungen"
					checked={zustand === 'an'}
					disabled={zustand === 'verweigert'}
					ruht={beschaeftigt}
					onchange={umschalten}
				/>
			</li>
			{#if zustand === 'an' && dieses}
				<li>
					<Schalter
						text="Nur kritische Alarme"
						bind:checked={nur_kritisch}
						onchange={(an) => void speichern({ umfang: an ? 'kritisch' : 'alle' })}
					/>
				</li>
				<li>
					<Schalter
						text="Entwarnungen"
						bind:checked={entwarnungen}
						onchange={(an) => void speichern({ entwarnungen: an })}
					/>
				</li>
				<li>
					<Schalter text="Nachtruhe" bind:checked={ruhe_an} onchange={ruhe_speichern} />
				</li>
				{#if ruhe_an}
					<li>
						<label class="zeile stunde">
							<span class="haupt" aria-hidden="true">Von</span>
							<select aria-label="Nachtruhe von" bind:value={ruhe_von} onchange={ruhe_speichern}>
								{#each STUNDEN as h (h)}<option value={h}>{h} Uhr</option>{/each}
							</select>
						</label>
					</li>
					<li>
						<label class="zeile stunde">
							<span class="haupt" aria-hidden="true">Bis</span>
							<select aria-label="Nachtruhe bis" bind:value={ruhe_bis} onchange={ruhe_speichern}>
								{#each STUNDEN as h (h)}<option value={h}>{h} Uhr</option>{/each}
							</select>
						</label>
					</li>
				{/if}
				<li>
					<button class="zeile knopf" type="button" aria-disabled={beschaeftigt} onclick={probe}>
						Probe senden
					</button>
				</li>
			{/if}
		</ul>
		<p class="fuss">
			{#if zustand === 'verweigert'}
				Verboten in den Systemeinstellungen: Mitteilungen › Vink.
			{:else if zustand === 'an'}
				Kritische Alarme kommen sofort, auch im Stromsparmodus und in der Nachtruhe. Was nachts sonst kam,
				fasst morgens eine Mitteilung zusammen. Eine Entwarnung ersetzt die Alarmmitteilung.
			{:else}
				Alarme kommen dann als Mitteilung auf dieses Gerät.
			{/if}
		</p>
	{/if}
	{#if meldung}<p class="fuss meldung">{meldung}</p>{/if}
</section>

{#if data.geraete.length > 0}
	<section class="gruppe">
		<h2>Meine Geräte</h2>
		<ul class="liste" style:--trenner-links="52px">
			{#each data.geraete as g (g.id)}
				<li>
					<div class="zeile">
						<span class="geraet-symbol">
							<Symbol name={g.name === 'Mac' || g.name === 'Windows' ? 'rechner' : 'geraet'} groesse="1.5em" />
						</span>
						<div class="inhalt" {...EIN_SATZ}>
							<div class="haupt">
								{g.name}{#if g.endpunkt === endpunkt}&nbsp;<span class="dieses">· dieses Gerät</span>{/if}
							</div>
							<div class="neben">
								{g.umfang === 'kritisch' ? 'Nur kritische' : 'Alle Alarme'}{g.entwarnungen ? ', mit Entwarnung' : ''}{g.ruhe
									? `, Ruhe ${g.ruhe.von}–${g.ruhe.bis}\u00a0Uhr`
									: ''}&nbsp;·
								<Kurz text={g.zuletzt ? `zuletzt ${vor(g.zuletzt)}` : `seit ${zeitpunkt(g.angelegt)}`} />
							</div>
							{#if g.fehler}<div class="neben fehler">Letzter Fehler: {g.fehler}</div>{/if}
						</div>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="gruppe">
	<h2>Einrichtung</h2>
	<ul class="liste">
		{#snippet weiter(href: string, text: string, wert: string, fehler = false)}
			<li>
				<a class="zeile" {href}>
					<span class="haupt">{text}</span>
					<span class="wert" class:fehler>{wert}</span>
					<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
				</a>
			</li>
		{/snippet}
		{@render weiter('/einstellungen/quellen', 'Quellen', data.quellen.text, data.quellen.fehler)}
		{@render weiter('/einstellungen/apps', 'Apps', data.apps)}
		{@render weiter('/einstellungen/schluessel', 'Schlüssel', data.zahlen.schluessel ? String(data.zahlen.schluessel) : '')}
		{@render weiter('/einstellungen/bereiche', 'Bereiche', data.zahlen.bereiche ? String(data.zahlen.bereiche) : 'automatisch')}
		{@render weiter(
			'/einstellungen/personen',
			'Personen',
			`${data.zahlen.personen}${data.zahlen.einladungen ? `, ${data.zahlen.einladungen} eingeladen` : ''}`
		)}
	</ul>
	<p class="fuss">
		{data.geraete_gesamt === 0
			? 'Noch bekommt kein Gerät Mitteilungen.'
			: data.geraete_gesamt === 1
				? 'Ein Gerät bekommt Mitteilungen.'
				: `${data.geraete_gesamt}\u00a0Geräte bekommen Mitteilungen.`}
	</p>
</section>

<section class="gruppe">
	<h2>Konto</h2>
	<ul class="liste">
		<li>
			<button class="zeile knopf zerstoerend" type="button" onclick={abmelden_vom_konto}>Abmelden</button>
		</li>
	</ul>
	<p class="fuss">Abmelden trägt dieses Gerät auch für Mitteilungen aus.</p>
</section>

<p class="fassung">Vink {data.version} · <a href={data.quelltext} target="_blank" rel="noreferrer">Quelltext</a></p>

<style>
	/* Stunde wählen: der Wert rechts wie in den iOS-Einstellungen, die
	   Auswahl selbst ist das Rad des Systems. */
	.stunde select {
		-webkit-appearance: none;
		appearance: none;
		border: none;
		background: none;
		color: var(--text-zweit);
		font: inherit;
		font-size: max(16px, 1em);
		text-align: right;
		text-align-last: right;
		padding: 0;
		cursor: pointer;
	}

	.stunde {
		cursor: pointer;
	}

	.hinweis {
		padding: var(--raum-3) var(--raum-4);
		display: flex;
		flex-direction: column;
		gap: var(--raum-2);
		font-size: var(--hinweis);
	}

	.geraet-symbol {
		color: var(--text-zweit);
		display: inline-flex;
	}

	.dieses {
		color: var(--text-zweit);
	}

	.fehler {
		color: var(--schwere-kritisch);
	}

	.meldung {
		color: var(--text);
	}

	.fassung {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}

	.fassung a {
		color: inherit;
	}

	.konto {
		padding-block: var(--raum-3);
	}

	.konto-name {
		overflow-wrap: anywhere;
		font-size: var(--titel-3);
		font-weight: 600;
	}

	.konto-neben {
		overflow-wrap: anywhere;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
</style>
