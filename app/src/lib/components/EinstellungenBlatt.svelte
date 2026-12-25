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
	 *
	 * Bewegt wird es wie die Blätter von unten, nur gespiegelt (lib/blattzug.ts).
	 */
	import { tick, untrack } from 'svelte';
	import { onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { laden as seite_laden } from '#lib/aktualisieren';
	import { blattzug } from '#lib/blattzug';
	import { BLATT, HINAUS } from '#lib/dialog';
	import { blatt_schliessen, einstellungen_laden, type EinstellungenDaten } from '#lib/einstellungen';
	import { blenden, Lauf, ruhig } from '#lib/lauf';
	import { keine_verbindung } from '#lib/netz';
	import EinstellungenInhalt from './EinstellungenInhalt.svelte';

	const offen = $derived(!!page.state.einstellungen);

	/** Zuletzt gezeigter Stand – das Blatt braucht ihn noch beim Wegfahren. */
	let daten = $state<EinstellungenDaten | null>(null);

	/**
	 * Bei jedem Öffnen frisch: Die App lebt tagelang, und Personen, Schlüssel und
	 * Verbindungen ändern sich ohne sie. Bis es da ist, steht das vom letzten Mal.
	 */
	async function laden(wieder: boolean, leise = false) {
		clearTimeout(nochmal);
		const neu = await einstellungen_laden(wieder).catch(() => null);
		if (neu) daten = neu;
		else if (offen) {
			// Ohne Daten gibt es kein Blatt, und die Seite dahinter bliebe trotzdem gesperrt. Sonst steht da, was vorhin galt, bis der Server wieder antwortet.
			if (!daten) blatt_schliessen();
			else nochmal = setTimeout(() => offen && void laden(true, true), NOCHMAL_MS);
			if (!leise) keine_verbindung();
		}
	}
	const NOCHMAL_MS = 3000;
	let nochmal: ReturnType<typeof setTimeout> | undefined;

	/** Nach einer Änderung: erst die Seite darunter (Zahl, Banner), dann das Blatt. */
	async function neu_laden() {
		await seite_laden();
		await laden(false);
	}

	let huelle: HTMLDivElement | undefined = $state();
	let grund: HTMLDivElement | undefined = $state();
	let blatt: HTMLDivElement | undefined = $state();
	let inhalt: HTMLDivElement | undefined = $state();
	/** Wie tief das Profilbild steht: daran richtet sich der Kopf aus. */
	let anker_oben = $state(16);

	$effect(() => {
		if (!offen) return;
		untrack(() => {
			inhalt?.scrollTo(0, 0);
			const a = document.querySelector('[data-avatar]')?.getBoundingClientRect();
			if (a) anker_oben = Math.max(8, a.top + (a.height - 40) / 2);
			void laden(daten !== null);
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
		'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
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

	/* --- Herunter- und Hochfahren ---------------------------------------- */

	/** Im Baum: von den ersten Daten, bis es ganz hinausgefahren ist. */
	let da = $state(false);
	let geht = false;
	let draussen = false;
	/** So hoch muss es, bis es samt Schatten draußen ist. */
	let weit = 400;
	const messen = () => (weit = (blatt?.offsetHeight ?? 360) + 40);

	const lauf = new Lauf(() => [
		{ knoten: blatt, bild: (l) => ({ translate: `0 ${l}px` }) },
		{ knoten: grund, bild: (l) => ({ opacity: String(Math.min(1, Math.max(0, 1 + l / weit))) }) }
	]);

	/** Kommt oder geht das Blatt mit der Seite, fährt es nicht selbst: Dann schiebt sie schon, oder Safari hat es beim Zurückwischen längst gezeigt. */
	let mit_der_seite = false;
	onNavigate(() => {
		mit_der_seite = true;
		return () => (mit_der_seite = false);
	});

	$effect(() => {
		if (sichtbar) untrack(() => void kommen(mit_der_seite));
		else untrack(() => void gehen(mit_der_seite));
	});

	async function kommen(gleich = false) {
		const neu = !da;
		da = true;
		geht = draussen = false;
		if (neu) await tick();
		if (!blatt || !sichtbar) return;
		blatt.inert = false;
		if (neu) lauf.setzen(gleich || ruhig() ? 0 : -messen());
		void lauf.fahren(0, { feder: BLATT, neu });
		if (ruhig() && !gleich) void blenden([blatt, grund], true, 200);
	}

	/** Hinaus. Falsch, wenn es unterwegs gegriffen oder wieder geöffnet wurde. */
	async function raus(tempo?: number): Promise<boolean> {
		if (draussen) return true;
		geht = true;
		if (blatt) blatt.inert = true;
		const jetzt = lauf.halt();
		messen();
		if (ruhig()) await blenden([blatt, grund], false, 180);
		else if (!(await lauf.fahren(-weit * 1.15, { feder: HINAUS, tempo: tempo ?? jetzt.tempo, ende: -weit }))) return false;
		draussen = geht;
		return geht;
	}

	async function gehen(gleich = false) {
		if (gleich) lauf.halt();
		if (!da || (!gleich && !(await raus())) || sichtbar) return;
		da = geht = draussen = false;
	}

	function zurueck(tempo: number) {
		geht = false;
		if (blatt) blatt.inert = false;
		void lauf.fahren(0, { feder: BLATT, tempo });
	}

	/** Erst hinaus, dann den Eintrag im Verlauf zurück: Bis dahin lässt es sich greifen und zurückholen. */
	async function hinausziehen(tempo: number) {
		if (!(await raus(tempo))) return;
		blatt_schliessen();
		// Kommt der Verlauf nicht zurück, stünde die Seite sonst still, und niemand sähe, warum.
		setTimeout(() => offen && draussen && void kommen(), 1200);
	}

	$effect(() => {
		if (!huelle || !blatt || !inhalt) return;
		return blattzug({
			// Unterwegs hinaus ist das Blatt inert, und der Finger landet auf dem Grund.
			knoten: huelle,
			blatt,
			inhalt,
			lauf,
			zu: -1,
			// So weit reicht der Streifen über dem Blatt.
			platz: () => 90,
			weit: messen,
			zaeh: () => false,
			offen: () => offen,
			hinausziehen: (tempo) => void hinausziehen(tempo),
			zurueck,
			weiter_hinaus: () => void gehen()
		});
	});
</script>

<svelte:window onkeydown={taste} />

{#if da && daten}
	<div class="huelle" bind:this={huelle}>
		<!-- Der Grund ist nur eine Abkürzung: Profilbild, Escape und Zurück tun dasselbe. -->
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="grund" bind:this={grund} onclick={blatt_schliessen}></div>

		<div
			class="blatt"
			role="dialog"
			aria-modal="true"
			aria-labelledby="einstellungen-blatt-titel"
			tabindex="-1"
			bind:this={blatt}
			style:--anker-oben="{anker_oben}px"
		>
			<header class="kopf">
				<h2 id="einstellungen-blatt-titel">Einstellungen</h2>
			</header>

			<div class="inhalt" bind:this={inhalt}>
				<EinstellungenInhalt data={daten} {neu_laden} />
			</div>

			<div class="griffzone">
				<span class="griff" aria-hidden="true"></span>
			</div>
		</div>
	</div>
{/if}

<style>
	.huelle {
		display: contents;
	}

	.grund {
		position: fixed;
		inset: 0;
		z-index: 30;
		background: rgb(0 0 0 / 0.35);
		-webkit-tap-highlight-color: transparent;
		/* Neben dem Blatt scrollt nichts, auch nicht die Seite dahinter. */
		touch-action: pinch-zoom;
		will-change: opacity;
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
		will-change: transform;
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

	/* Titel auf der Höhe des Profilbilds, rechts Platz für es. */
	.kopf {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		min-height: 40px;
		padding-top: var(--anker-oben);
		padding-right: calc(var(--treffflaeche) + var(--raum-4));
		padding-bottom: var(--raum-4);
		touch-action: pinch-zoom;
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

	/* Unterwegs rollt nichts, sonst käme es manchmal leer herein (lib/lauf.ts). */
	.blatt:global(.kommt) > .inhalt {
		overflow-y: hidden;
	}

	.griffzone {
		flex: 0 0 auto;
		display: grid;
		place-items: center;
		height: 28px;
		cursor: grab;
		touch-action: pinch-zoom;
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
