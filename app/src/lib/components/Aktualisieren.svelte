<script lang="ts">
	/**
	 * Ziehen zum Aktualisieren: Die App vom Home-Bildschirm hat keinen
	 * Neu-laden-Knopf. Oben herunterziehen, Kringel, loslassen – wie in
	 * Mail. Nur mit dem Finger; am Mac gibt es Cmd-R. Wo es gilt und was
	 * dann geladen wird, steht in lib/aktualisieren.ts.
	 *
	 * Nie, solange ein Dialog offen ist oder ein Feld den Fokus hat.
	 *
	 * Mit VoiceOver lässt sich nicht ziehen: Dafür steht am Ende der Seite ein
	 * Knopf, den nur VoiceOver findet.
	 */
	import { onMount, tick as gezeichnet, untrack } from 'svelte';
	import { navigating, page } from '$app/state';
	import { erlaubt, laden } from '#lib/aktualisieren';
	import { ansagen } from '#lib/ansage';
	import { gummiband, gummiband_tempo, gummiband_weg, type Feder } from '#lib/feder';
	import { tick } from '#lib/haptik';
	import { Lauf } from '#lib/lauf';
	import { gehoert_anderem, zug } from '#lib/zug';

	/** Ab dieser Lage (px, schon zäh gezogen) löst Loslassen aus. Hier wartet die Seite auch, bis geladen ist. */
	const AB = 70;
	const FEDER: Feder = { antwort: 350, daempfung: 1 };

	let kringel: HTMLDivElement | undefined = $state();
	/** Der Kringel ist zu sehen: vom Griff, bis die Seite wieder oben ist. */
	let da = $state(false);
	let laedt = $state(false);
	/** Wie viele der zwölf Striche schon da sind, solange gezogen wird. */
	let striche = $state(0);

	/* Kommt eine Seite nicht gleich, dreht sich derselbe Kringel, bis sie da ist: Die Leiste unten zeigt schon das Ziel, der Inhalt noch nicht. */
	const WARTET_AB_MS = 800;
	let wartet = $state(false);
	$effect(() => {
		if (!navigating.to) return;
		const uhr = setTimeout(() => (wartet = true), WARTET_AB_MS);
		return () => {
			clearTimeout(uhr);
			wartet = false;
		};
	});

	const beschaeftigt = () =>
		document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null ||
		document.activeElement instanceof HTMLInputElement ||
		document.activeElement instanceof HTMLTextAreaElement;

	/* Der Inhalt rutscht mit nach unten, der Kringel steht in der Lücke.
	   `main` ist nur verschoben, solange etwas zu sehen ist: Feste Elemente
	   darin richteten sich sonst danach. */
	const lauf = new Lauf(() => [
		{ knoten: document.querySelector('main'), bild: (l) => ({ translate: `0 ${l}px` }) },
		{ knoten: kringel, bild: (l) => ({ translate: `-50% ${l / 2 - 18}px`, opacity: String(Math.min(1, l / 24)) }) }
	]);

	async function zurueck(tempo = 0) {
		if (await lauf.fahren(0, { feder: FEDER, tempo })) da = false;
	}

	/** Länger dreht sich der Kringel nicht. Hängt der Abruf, ließe sich sonst auch nicht noch einmal ziehen. */
	const HOECHSTENS_MS = 12_000;
	const warten = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
	/** Zählt mit: Kommt ein alter Abruf doch noch zurück, beendet er nicht den neuen. */
	let nr = 0;

	async function neu_laden(tempo: number) {
		const n = ++nr;
		laedt = true;
		striche = 12;
		ansagen('Wird aktualisiert.');
		void lauf.fahren(AB, { feder: FEDER, tempo });
		// Mindestens kurz sichtbar, sonst wirkt es, als passierte nichts.
		const [frisch] = await Promise.all([Promise.race([laden().catch(() => undefined), warten(HOECHSTENS_MS)]), warten(450)]);
		if (n !== nr) return;
		laedt = false;
		// Ohne Verbindung sagt es schon der Hinweis unten.
		if (frisch === true) ansagen('Aktualisiert.');
		void zurueck();
	}

	async function ohne_geste() {
		if (laedt) return;
		da = true;
		await gezeichnet();
		void neu_laden(0);
	}

	/* Ein anderer Bereich lädt selbst, und er steht gleich an seinem Platz. Beim Nachladen ist die Adresse ein neues Objekt, der Weg darin bleibt derselbe. */
	const ort = $derived(page.url.pathname);
	$effect(() => {
		void ort;
		untrack(() => {
			if (!laedt) return;
			nr++;
			laedt = da = false;
			lauf.setzen(0);
		});
	});

	onMount(() => {
		const seite = document.documentElement;
		/** Gummiband wie am Rand jeder Liste: je weiter, desto zäher, bezogen auf die Höhe des Schirms. */
		const hoehe = () => window.innerHeight;
		const oben = () => window.scrollY <= 0;
		let von = 0;
		let ziel: EventTarget | null = null;

		return zug(
			seite,
			{
				achse: 'y',
				aufgesetzt: (e) => {
					if (e.pointerType === 'mouse' || laedt || !oben() || !erlaubt(page.url.pathname) || beschaeftigt() || gehoert_anderem(e.target, null)) return null;
					ziel = e.target;
					if (lauf.faehrt) lauf.halt();
					return {};
				},
				unserer: (richtung) => (richtung > 0 || lauf.lage > 0) && oben() && !gehoert_anderem(ziel, null),
				greift: () => {
					von = gummiband_weg(lauf.lage, hoehe());
					da = true;
				},
				bewegt: (weg) => {
					const l = gummiband(Math.max(0, von + weg), hoehe());
					lauf.setzen(l);
					const n = Math.min(12, Math.round((l / AB) * 12));
					if (n === striche) return;
					if (n === 12) tick();
					striche = n;
				},
				los: (weg, tempo) => {
					const w = Math.max(0, von + weg);
					const v = w ? gummiband_tempo(w, tempo, hoehe()) : 0;
					if (lauf.lage >= AB) void neu_laden(v);
					else void zurueck(v);
				},
				nichts: () => {
					if (lauf.lage) void zurueck();
					else da = false;
				}
			},
			{ knoten: seite, rollt: window, kante: oben, vorab: true }
		);
	});
</script>

{#if erlaubt(ort)}
	<button type="button" class="nur-vorlesen" tabindex="-1" onclick={() => void ohne_geste()}>Aktualisieren</button>
{/if}

{#if da || wartet}
	<div class="aktualisieren" class:laedt={laedt || wartet} class:wartet={wartet && !da} bind:this={kringel} aria-hidden="true">
		<svg viewBox="0 0 28 28">
			{#each { length: 12 } as _, i (i)}
				<rect
					x="12.75"
					y="2.5"
					width="2.5"
					height="7"
					rx="1.25"
					transform="rotate({i * 30} 14 14)"
					opacity={wartet || i < striche ? 0.25 + (i / 12) * 0.75 : 0}
				/>
			{/each}
		</svg>
	</div>
{/if}

<style>
	/* Ein Punkt am unteren Ende, der die Seite nicht länger macht. */
	button {
		margin: -1px 0 0;
		padding: 0;
		border: 0;
	}

	.aktualisieren {
		position: fixed;
		top: calc(env(safe-area-inset-top) + 8px);
		left: calc(50% + var(--seitenleiste-platz, 0px) / 2);
		z-index: 20;
		width: 36px;
		height: 36px;
		display: grid;
		place-items: center;
		border-radius: 50%;
		background: var(--flaeche);
		box-shadow: 0 1px 6px rgb(0 0 0 / 0.15);
		color: var(--text-zweit);
		pointer-events: none;
		/* Bei 0 ist er noch nicht da. */
		opacity: 0;
	}

	.wartet {
		translate: -50%;
		opacity: 1;
		animation: einblenden 0.2s ease-out;
	}
	@keyframes einblenden {
		from {
			opacity: 0;
		}
	}

	svg {
		width: 22px;
		height: 22px;
		fill: currentColor;
	}

	/* Beim Laden dreht sich der Kringel in zwölf Schritten wie bei iOS. */
	.laedt svg {
		animation: drehen 0.9s steps(12) infinite;
	}

	@keyframes drehen {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.laedt svg {
			animation-duration: 2.4s;
		}
	}
</style>
