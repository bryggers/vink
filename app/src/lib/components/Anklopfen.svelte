<script lang="ts">
	/**
	 * Vink klopft bei einer App von nebenan an und wartet, bis dort jemand „Erlauben“ tippt (lib/server/klopfen.ts). Wer dafür in die
	 * andere App wechselt, findet beim Wiederkommen, was daraus wurde: Hier fragt das Blatt nur nach, es entscheidet nichts.
	 */
	import Klopfblatt from './Klopfblatt.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { TEXTE, type Partner } from '#lib/klopfen';
	import { NAMEN } from '#lib/nachbar';
	import type { Lage as Serverlage } from '#lib/server/klopfen';

	type Ziel = { app: Partner; url: string };
	let {
		bei,
		onschliessen,
		onverbunden,
		onvonhand
	}: { /** Wo es klopft, so wie es unter „Gefunden“ steht. `null`: zu. */ bei: Ziel | null; onschliessen: () => void; onverbunden: () => Promise<unknown>; onvonhand: (app: Partner) => void } = $props();

	type Lage = Serverlage | { stand: 'klopft' } | { stand: 'fehler'; fehler: string };
	let lage = $state<Lage>({ stand: 'klopft' });
	/** Bleibt beim Hinausfahren stehen. */
	let ziel = $state<Ziel>({ app: 'pleje', url: '' });
	/** Jedes Klopfen hat eine Nummer. Eine späte Antwort gehört zu dem davor. */
	let nr = 0;

	const FRAGEN_MS = 1500;
	const unterwegs = $derived(lage.stand === 'klopft' || lage.stand === 'wartet');
	const name = $derived(NAMEN[ziel.app]);
	const text = $derived(
		{
			klopft: { titel: `Vink klopft bei ${name} an`, satz: 'Einen Augenblick …' },
			wartet: { titel: `Vink klopft bei ${name} an`, satz: `${name} fragt gleich nach. Dort steht dieselbe Zahl.` },
			verbunden: { titel: `Vink und ${name} kennen sich`, satz: TEXTE[ziel.app].danach },
			abgelehnt: { titel: `${name} macht nicht auf`, satz: 'Dort hat jemand „Nicht erlauben“ getippt.' },
			gescheitert: { titel: 'Das ging nicht', satz: `In ${name} steht, woran es lag.` },
			abgelaufen: { titel: 'Niemand hat aufgemacht', satz: 'Nach fünf Minuten gilt die Zahl nicht mehr.' },
			vorbei: { titel: 'Es klopft nicht mehr', satz: 'Vielleicht hat es jemand woanders abgebrochen.' },
			fehler: { titel: 'Das ging nicht', satz: lage.stand === 'fehler' ? lage.fehler : '' }
		}[lage.stand]
	);

	/** Mit dem Ziel als Angabe: Läse der Effekt unten `ziel`, klopfte er gleich noch einmal. */
	async function klopfen({ app, url }: Ziel) {
		const meine = ++nr;
		lage = { stand: 'klopft' };
		const r = await aktion<Lage>('/einstellungen/apps?/klopfen', { app, url });
		if (meine === nr) zeigen(r.ok ? r.daten : { stand: 'fehler', fehler: r.fehler });
	}
	async function nachsehen(meine: number) {
		const r = await fetch(`/einstellungen/apps/klopfen?app=${ziel.app}`, { redirect: 'manual' }).catch(() => null);
		// Ohne Antwort weiß es niemand. Dann fragt das Blatt gleich noch einmal.
		if (!r || r.status >= 500 || meine !== nr || lage.stand !== 'wartet') return;
		zeigen(r.ok ? ((await r.json()) as Lage) : { stand: 'fehler', fehler: 'Du bist nicht mehr angemeldet.' });
	}
	/** Verbunden sind sie manchmal schon beim Klopfen: Beide klopften zugleich, oder jemand war woanders schneller. */
	function zeigen(neu: Lage) {
		lage = neu;
		if (neu.stand !== 'verbunden') return;
		void onverbunden();
		// Klopften beide zugleich, sagt es schon das andere Blatt.
		if (document.querySelectorAll('dialog[open][data-klopfen]').length > 1) onschliessen();
	}

	$effect(() => {
		if (!bei) return;
		ziel = bei;
		void klopfen(bei);
		return () => void nr++;
	});
	$effect(() => {
		if (!bei || lage.stand !== 'wartet') return;
		const meine = nr;
		const uhr = setInterval(() => void nachsehen(meine), FRAGEN_MS);
		return () => clearInterval(uhr);
	});

	/** Drüben soll die Frage nicht stehen bleiben. Kommt das im Funkloch nicht an, tut sie es doch, und „Erlauben“ gälte noch. */
	async function zuruecknehmen(app: Partner) {
		const r = await aktion('/einstellungen/apps?/klopfen_zurueck', { app });
		if (!r.ok) hinweis_zeigen({ text: `Das Abbrechen kam nicht an. Fragt ${NAMEN[app]} noch, dort „Nicht erlauben“ tippen.` }, 8000);
	}
	function schliessen() {
		if (unterwegs) void zuruecknehmen(ziel.app);
		onschliessen();
	}
</script>

<Klopfblatt offen={bei !== null} von="vink" bei={ziel.app} titel={text.titel} satz={text.satz} zahl={lage.stand === 'wartet' ? lage.zahl : null} klopft={unterwegs} fertig={lage.stand === 'verbunden'} onschliessen={schliessen}>
	{#if lage.stand === 'verbunden'}
		<button type="button" class="erlauben" onclick={schliessen}>Fertig</button>
	{:else if unterwegs}
		<button type="button" class="leise" onclick={schliessen}>Abbrechen</button>
	{:else}
		<button type="button" class="erlauben" onclick={() => void klopfen(ziel)}>Noch einmal anklopfen</button>
		{#if lage.stand === 'fehler'}<button type="button" class="leise" onclick={() => (onschliessen(), onvonhand(ziel.app))}>Von Hand verbinden …</button>{/if}
		<button type="button" class="leise" onclick={schliessen}>Schließen</button>
	{/if}
</Klopfblatt>
