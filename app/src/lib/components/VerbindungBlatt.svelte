<script lang="ts">
	/**
	 * Eine Quelle verbinden: Adresse, wenn nötig ein Token. „Verbinden“
	 * fragt drüben nach und sichert erst, wenn das Richtige antwortet; sonst
	 * steht im Blatt, woran es liegt. Ein gesichertes Token kommt nie zurück
	 * in den Browser.
	 */
	import Formblatt from './Formblatt.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import type { Dienst } from '#lib/server/verbindungen';
	import { gelesen, nachfragen } from '#lib/tippen';

	type Zustand = { adresse: string; link: string | null; mit_token: boolean; aus: 'app' | 'umgebung' } | null;

	let {
		dienst,
		zustand,
		onschliessen,
		ongeaendert
	}: { dienst: Dienst | null; zustand: Zustand; onschliessen: () => void; ongeaendert: () => Promise<unknown> } = $props();

	const TEXTE: Record<Dienst, { titel: string; beispiel: string; wozu: string; link: boolean }> = {
		alertmanager: {
			titel: 'Alertmanager',
			beispiel: 'http://alertmanager:9093',
			wozu: 'Vink gleicht jede Minute ab, was aktiv ist, und schaltet dort stumm. Ohne Verbindung schaltet Vink selbst stumm und verlässt sich auf den Webhook. Für Alarme aus Grafana braucht es das nicht.',
			link: false
		},
		regeln: {
			titel: 'Regeln',
			beispiel: 'http://vmalert:8880',
			wozu: 'vmalert oder Prometheus. Daraus entsteht der Bereich „Regeln“, mit allem, was überwacht wird und was sich gerade anbahnt.',
			link: true
		},
		messwerte: {
			titel: 'Messwerte',
			beispiel: 'http://prometheus:9090',
			wozu: 'Prometheus, VictoriaMetrics oder alles andere, was die Prometheus-API spricht. Für die Kurve im Alarm und „Schwelle ausprobieren“. Vink liest nur. Stehen die Regeln in Prometheus, genügt die Verbindung dort.',
			link: false
		},
		ersatz: {
			titel: 'Ersatzweg',
			beispiel: 'https://homeassistant.example.org/api/webhook/…',
			wozu: 'Ein Webhook, der Alarme bekommt, solange kein Gerät angemeldet ist oder keines erreicht wird. Er bekommt sie im Format von Alertmanager. Beim Verbinden schickt Vink eine Probe dorthin.',
			link: false
		}
	};

	/** Beim Hinausfahren steht noch da, was offen war. */
	let gezeigt = $state<Dienst>('alertmanager');
	let adresse = $state('');
	let token = $state('');
	let link = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let sicher = $state(false);
	const t = $derived(TEXTE[gezeigt]);

	let war: Dienst | null = null;
	$effect.pre(() => {
		if (dienst && dienst !== war) {
			gezeigt = dienst;
			adresse = zustand?.adresse ?? '';
			link = zustand?.link ?? '';
			token = '';
			fehler = null;
			sicher = false;
		}
		war = dienst;
	});

	async function senden(was: 'verbinden' | 'trennen', felder: Record<string, string>) {
		if (sendet) return;
		sendet = true;
		fehler = null;
		// Bis die Antwort da ist, steht das Blatt vielleicht schon für einen anderen Dienst da.
		const [welcher, { titel }] = [gezeigt, t];
		const r = await aktion<{ befund?: string; getrennt?: boolean }>(`/einstellungen/quellen?/${was}`, { dienst: welcher, ...felder });
		if (r.ok) {
			await ongeaendert();
			if (gezeigt === welcher) onschliessen();
			hinweis_zeigen({
				text: was === 'verbinden' ? `${titel}: ${r.daten.befund}` : r.daten.getrennt ? `${titel} getrennt` : `${titel}: Es gilt wieder der Wert aus der Umgebung`
			});
		} else if (gezeigt === welcher) fehler = r.fehler;
		else hinweis_zeigen({ text: `${titel}: ${r.fehler}` });
		sendet = false;
	}

	function verbinden(e: SubmitEvent) {
		e.preventDefault();
		void senden('verbinden', { url: adresse, token, link });
	}

	function trennen() {
		if (!sicher) sicher = nachfragen();
		else if (gelesen()) void senden('trennen', {});
	}
</script>

<Formblatt fragt offen={dienst !== null} titel={t.titel} {onschliessen}>
	{#snippet links(weg)}
		<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="verbindung" class="kopfknopf fett" disabled={!adresse.trim()} aria-disabled={sendet}>{sendet ? 'Prüft …' : 'Verbinden'}</button>
	{/snippet}

	<form id="verbindung" onsubmit={verbinden} oninput={() => (fehler = null)} novalidate>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Adresse</span>
				<input
					class="blatt-feld"
					type="url"
					inputmode="url"
					bind:value={adresse}
					placeholder={t.beispiel}
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					autocomplete="off"
				/>
			</label>
			<label class="blatt-zeile">
				<span>Token</span>
				<input class="blatt-feld" type="password" bind:value={token} placeholder={zustand?.mit_token ? 'unverändert' : 'nur wenn nötig'} autocomplete="off" />
			</label>
		</div>
		{#if fehler}
			<p class="blatt-fussnote blatt-fehler ohne-strich" role="alert">{fehler}</p>
		{:else}
			<p class="blatt-fussnote ohne-strich">So, wie der Server sie erreicht, auf dem Vink läuft. Benutzer und Passwort gehen als https://name:passwort@host.</p>
		{/if}

		{#if t.link}
			<div class="blatt-karte">
				<label class="blatt-zeile">
					<span>Im Browser</span>
					<input
						class="blatt-feld"
						type="url"
						inputmode="url"
						bind:value={link}
						placeholder="https://vmalert.example.org"
						autocapitalize="none"
						autocorrect="off"
						spellcheck="false"
						autocomplete="off"
					/>
				</label>
			</div>
			<p class="blatt-fussnote">Freiwillig: Wo du dieselbe Oberfläche öffnest. Dann führt jeder Alarm mit einem Tipp dorthin.</p>
		{/if}

		<p class="wozu">{t.wozu}</p>

		{#if zustand?.aus === 'app'}
			<div class="blatt-karte">
				<button type="button" class="blatt-zeile blatt-knopfzeile blatt-rot" aria-live={sendet ? 'off' : 'polite'} aria-disabled={sendet} onclick={trennen}>
					{sicher ? 'Wirklich trennen?' : 'Verbindung trennen'}
				</button>
			</div>
		{:else if zustand}
			<p class="blatt-fussnote">Kommt gerade aus einer Umgebungsvariablen. Was du hier sicherst, hat Vorrang.</p>
		{/if}
	</form>
</Formblatt>

<style>
	form {
		padding-top: var(--raum-2);
	}

	/* Darin steht eine Beispieladresse. Sie bricht um, aber ohne Trennstrich. */
	.ohne-strich {
		hyphens: manual;
	}

	.wozu {
		margin: var(--raum-5) 0;
		padding: 0 var(--raum-4);
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		line-height: 1.45;
	}
</style>
