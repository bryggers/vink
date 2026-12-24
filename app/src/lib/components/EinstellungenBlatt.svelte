<script lang="ts">
	/**
	 * Die Einstellungen als Blatt, das vom Profilbild aus herunterfährt.
	 * Nur am iPhone; ab 768 px ist /einstellungen eine Seite.
	 *
	 * Offen ist es, solange `page.state.einstellungen` gesetzt ist
	 * (EinstellungenKnopf legt den Eintrag mit pushState an). Schließen:
	 * noch ein Tipp aufs Profilbild, Hochschieben, Tipp auf den Grund,
	 * Escape oder die Zurück-Geste. Das Profilbild bleibt dabei über dem
	 * Blatt stehen und gehört so zu seinem Kopf.
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { cubicOut, quintOut } from 'svelte/easing';
	import { page } from '$app/state';
	import { preloadData, refreshAll } from '$app/navigation';
	import { blatt_schliessen, type EinstellungenDaten } from '#lib/einstellungen';
	import { keine_verbindung } from '#lib/netz';
	import EinstellungenInhalt from './EinstellungenInhalt.svelte';

	const offen = $derived(!!page.state.einstellungen);

	/** Zuletzt gezeigter Stand – das Blatt braucht ihn noch beim Wegfahren. */
	let daten = $state<EinstellungenDaten | null>(null);

	async function laden() {
		const r = await preloadData('/einstellungen');
		if (r.type === 'loaded') daten = r.data as EinstellungenDaten;
		return r.type === 'loaded';
	}

	/**
	 * Bei jedem Öffnen frisch: Die App lebt tagelang, und was hier steht (die
	 * eigenen Geräte, Störungen), ändert sich ohne sie. Kommt beim ersten Mal
	 * nichts, geht das Blatt wieder zu, sonst stünde die Seite still und
	 * niemand wüsste, warum.
	 */
	async function oeffnen() {
		if ((await laden().catch(() => false)) || daten || !offen) return;
		blatt_schliessen();
		keine_verbindung();
	}

	/** Nach einer Änderung: erst die Seite darunter (Zahl, Banner), dann das Blatt. */
	async function neu_laden() {
		await refreshAll();
		await laden();
	}

	let blatt: HTMLDivElement | undefined = $state();
	let inhalt: HTMLDivElement | undefined = $state();
	/** Wie tief das Profilbild steht: daran richtet sich der Kopf aus. */
	let anker_oben = $state(16);
	let ruhig = $state(false);
	onMount(() => {
		ruhig = matchMedia('(prefers-reduced-motion: reduce)').matches;
	});

	$effect(() => {
		if (!offen) return;
		untrack(() => {
			zug = 0;
			inhalt?.scrollTo(0, 0);
			const a = document.querySelector('[data-avatar]')?.getBoundingClientRect();
			if (a) anker_oben = Math.max(8, a.top + (a.height - 40) / 2);
			void oeffnen();
		});
	});

	/** Erst mit Daten ist es zu sehen, und erst dann steht die Seite darunter still. */
	const sichtbar = $derived(offen && daten !== null);
	$effect(() => {
		if (!sichtbar) return;
		document.documentElement.classList.add('einstellungen-offen');
		void tick().then(() => blatt?.focus({ preventScroll: true }));
		return () => {
			document.documentElement.classList.remove('einstellungen-offen');
			document.querySelector<HTMLElement>('[data-avatar]')?.focus({ preventScroll: true });
		};
	});

	const FOKUSSIERBAR =
		'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex]:not([tabindex="-1"])';
	/** Tab bleibt im Blatt (es ist kein `<dialog>`, deshalb selbst gehalten). */
	function fokus_halten(e: KeyboardEvent) {
		if (!blatt) return;
		const ziele = [...blatt.querySelectorAll<HTMLElement>(FOKUSSIERBAR)].filter((el) => el.getClientRects().length > 0);
		if (ziele.length === 0) return;
		const erstes = ziele[0];
		const letztes = ziele[ziele.length - 1];
		const aktiv = document.activeElement;
		if (!blatt.contains(aktiv)) {
			e.preventDefault();
			(e.shiftKey ? letztes : erstes).focus();
		} else if (e.shiftKey && (aktiv === erstes || aktiv === blatt)) {
			e.preventDefault();
			letztes.focus();
		} else if (!e.shiftKey && aktiv === letztes) {
			e.preventDefault();
			erstes.focus();
		}
	}

	function taste(e: KeyboardEvent) {
		if (!offen || e.defaultPrevented || document.querySelector('dialog[open]')) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			blatt_schliessen();
		} else if (e.key === 'Tab') fokus_halten(e);
	}

	/* --- Hochschieben zum Schließen ------------------------------------- */

	let zug = $state(0);
	let zieht = $state(false);
	let start_y = 0;
	let verlauf_y: { y: number; t: number }[] = [];

	function zug_start(y: number) {
		zieht = true;
		start_y = y;
		verlauf_y = [{ y, t: performance.now() }];
	}

	function zug_weiter(y: number) {
		const d = y - start_y;
		// Nach unten nur ein Stück, mit Widerstand: Das Blatt ist schon ganz offen.
		zug = d < 0 ? d : Math.min(40, d * 0.25);
		verlauf_y.push({ y, t: performance.now() });
		if (verlauf_y.length > 5) verlauf_y.shift();
	}

	function zug_ende() {
		if (!zieht) return;
		zieht = false;
		const a = verlauf_y[0];
		const b = verlauf_y[verlauf_y.length - 1];
		const tempo = a && b && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
		const hoehe = blatt?.offsetHeight ?? 400;
		if (zug < -Math.min(120, hoehe * 0.25) || (zug < -16 && tempo < -0.5)) blatt_schliessen();
		else zug = 0;
	}

	/** Vom System abgebrochen (Zurück-Geste, Anruf): Losgelassen hat niemand, das Blatt bleibt. */
	function zug_abbruch() {
		zieht = false;
		zug = 0;
	}

	function zeiger_runter(e: PointerEvent) {
		if (e.button !== 0) return;
		if ((e.target as HTMLElement).closest('button, a, input')) return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		zug_start(e.clientY);
	}
	function zeiger_weiter(e: PointerEvent) {
		if (zieht) zug_weiter(e.clientY);
	}

	/** Im Inhalt: Wischt der Finger am Ende weiter nach oben, schiebt das das Blatt weg. */
	function inhalt_wischen(knoten: HTMLDivElement) {
		let y0: number | null = null;
		let am_ende = false;
		const start = (e: TouchEvent) => {
			if (e.touches.length !== 1 || (e.target as Element).closest('dialog')) return;
			y0 = e.touches[0].clientY;
			am_ende = knoten.scrollTop + knoten.clientHeight >= knoten.scrollHeight - 1;
		};
		const weiter = (e: TouchEvent) => {
			if (y0 === null) return;
			const y = e.touches[0].clientY;
			if (!zieht) {
				if (am_ende && y - y0 < -8) zug_start(y0);
				else return;
			}
			e.preventDefault();
			zug_weiter(Math.min(y, start_y));
		};
		const ende = () => {
			y0 = null;
			zug_ende();
		};
		const abbruch = () => {
			y0 = null;
			zug_abbruch();
		};
		knoten.addEventListener('touchstart', start, { passive: true });
		knoten.addEventListener('touchmove', weiter, { passive: false });
		knoten.addEventListener('touchend', ende);
		knoten.addEventListener('touchcancel', abbruch);
		return {
			destroy() {
				knoten.removeEventListener('touchstart', start);
				knoten.removeEventListener('touchmove', weiter);
				knoten.removeEventListener('touchend', ende);
				knoten.removeEventListener('touchcancel', abbruch);
			}
		};
	}

	/* --- Herunter- und Hochfahren ---------------------------------------- */

	function fahren(knoten: HTMLElement, { rein }: { rein: boolean }) {
		if (ruhig) return { duration: 180, css: (t: number) => `opacity: ${t}` };
		const weg = knoten.offsetHeight + 40;
		const von = rein ? 0 : zug;
		return {
			duration: rein ? 420 : von < 0 ? 220 : 280,
			easing: rein ? quintOut : von < 0 ? (t: number) => t : cubicOut,
			css: (t: number) => `transform: translateY(${von * t - (1 - t) * weg}px)`
		};
	}

	const grund_deckt = $derived(zug < 0 && blatt ? Math.max(0, 1 + zug / blatt.offsetHeight) : 1);
</script>

<svelte:window onkeydown={taste} />

{#if offen && daten}
	<!-- Der Grund ist nur eine Abkürzung: Profilbild, Escape und Zurück tun dasselbe. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="grund" transition:fade={{ duration: 260 }} style:opacity={grund_deckt} onclick={blatt_schliessen}></div>

	<div
		class="blatt"
		class:zieht
		role="dialog"
		aria-modal="true"
		aria-labelledby="einstellungen-blatt-titel"
		tabindex="-1"
		bind:this={blatt}
		in:fahren={{ rein: true }}
		out:fahren={{ rein: false }}
		style:--anker-oben="{anker_oben}px"
		style:transform={zug ? `translateY(${zug}px)` : undefined}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<header
			class="kopf"
			onpointerdown={zeiger_runter}
			onpointermove={zeiger_weiter}
			onpointerup={zug_ende}
			onpointercancel={zug_abbruch}
		>
			<h2 id="einstellungen-blatt-titel">Einstellungen</h2>
		</header>

		<div class="inhalt" bind:this={inhalt} use:inhalt_wischen>
			<EinstellungenInhalt data={daten} {neu_laden} />
		</div>

		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="griffzone"
			onpointerdown={zeiger_runter}
			onpointermove={zeiger_weiter}
			onpointerup={zug_ende}
			onpointercancel={zug_abbruch}
		>
			<span class="griff" aria-hidden="true"></span>
		</div>
	</div>
{/if}

<style>
	.grund {
		position: fixed;
		inset: 0;
		z-index: 30;
		background: rgb(0 0 0 / 0.35);
		-webkit-tap-highlight-color: transparent;
	}

	.blatt {
		position: fixed;
		z-index: 31;
		top: 0;
		left: 0;
		right: 0;
		max-height: calc(100dvh - var(--kapsel-unten) - var(--kapsel-hoehe) - var(--raum-2));
		display: flex;
		flex-direction: column;
		background: var(--flaeche-tief);
		border-radius: 0 0 var(--radius-gross) var(--radius-gross);
		box-shadow: var(--schatten-schwebend);
		color: var(--text);
		outline: none;
		padding-left: max(var(--seitenrand), env(safe-area-inset-left));
		padding-right: max(var(--seitenrand), env(safe-area-inset-right));
	}

	/* Zieht man nach unten, darf oben keine Lücke aufgehen. */
	.blatt::before {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: 100%;
		height: 100px;
		background: var(--flaeche-tief);
	}

	@media (prefers-reduced-motion: no-preference) {
		.blatt:not(.zieht) {
			transition: transform 0.3s cubic-bezier(0.2, 0.9, 0.3, 1);
		}
	}

	/* Titel auf der Höhe des Profilbilds, rechts Platz für es. */
	.kopf {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		min-height: 40px;
		padding-top: var(--anker-oben);
		padding-right: calc(var(--treffflaeche) + var(--raum-4));
		padding-bottom: var(--raum-4);
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}

	h2 {
		font-size: var(--gross-titel);
		font-weight: 700;
		letter-spacing: 0.01em;
		line-height: 1.1;
	}

	.inhalt {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		padding-bottom: var(--raum-4);
		-webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - var(--raum-4)), transparent);
		mask-image: linear-gradient(to bottom, #000 calc(100% - var(--raum-4)), transparent);
	}

	.griffzone {
		flex: 0 0 auto;
		display: grid;
		place-items: center;
		height: 28px;
		cursor: grab;
		touch-action: none;
	}

	.griff {
		width: 36px;
		height: 5px;
		border-radius: var(--radius-rund);
		background: var(--linie-stark, var(--linie));
	}

	/* Dunkel eine Stufe höher als die Seite, wie Blätter in iOS. */
	@media (prefers-color-scheme: dark) {
		.blatt {
			--flaeche-tief: #1c1c1e;
			--flaeche: #2c2c2e;
			--flaeche-hoch: #3a3a3c;
			--flaeche-gedrueckt: #48484a;
			--linie: #48484a;
		}
		.grund {
			background: rgb(0 0 0 / 0.6);
		}
	}

	@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
		.grund {
			background: rgb(0 0 0 / 0.5);
		}
	}
</style>
