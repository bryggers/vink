<script lang="ts">
	/**
	 * Ziehen zum Aktualisieren: Die App vom Home-Bildschirm hat keinen Neu-laden-Knopf.
	 * Oben herunterziehen, Kringel, loslassen – wie in Mail. Nur mit dem
	 * Finger; am Mac gibt es Cmd-R. Das stille Nachladen beim Zurückkommen
	 * macht hier das Layout (Ereigniskanal und visibilitychange).
	 *
	 * Nie, solange ein Dialog offen ist oder ein Feld den Fokus hat.
	 */
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { refreshAll } from '$app/navigation';
	import { tick } from '#lib/haptik';

	/** Die vier Bereiche der Tab-Leiste, ihre Unterseiten und die Einstellungen. */
	const BEREICHE = ['/aktiv', '/verlauf', '/stumm', '/regeln', '/einstellungen', '/alarm/'];
	const daten_laden = () => refreshAll();

	/** Ab dieser Zugstrecke (px, schon gedämpft) löst Loslassen aus. */
	const SCHWELLE = 70;
	/** Wie weit der Kringel höchstens mitwandert. */
	const MAX = 110;

	const erlaubt = $derived(BEREICHE.some((b) => page.url.pathname.startsWith(b)));

	let zug = $state(0);
	let laedt = $state(false);
	/** Solange der Finger zieht, folgt der Inhalt ohne Übergang. */
	let zug_aktiv = $state(false);

	const beschaeftigt = () =>
		document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null ||
		document.activeElement instanceof HTMLInputElement ||
		document.activeElement instanceof HTMLTextAreaElement;

	/**
	 * Liegt der Finger in einem eigenen Scrollbereich, der nicht oben
	 * steht (Rezeptspalte ab 1100 px)? Dann scrollt das Ziehen ihn
	 * zurück, statt die Seite neu zu laden.
	 */
	function innen_gescrollt(ziel: EventTarget | null): boolean {
		for (let el = ziel instanceof Element ? ziel : null; el && el !== document.body; el = el.parentElement) {
			if (el.scrollTop > 0 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return true;
		}
		return false;
	}

	async function neu_laden() {
		if (laedt) return;
		laedt = true;
		const start = Date.now();
		try {
			await daten_laden();
		} finally {
			// Mindestens kurz sichtbar, sonst wirkt es, als passierte nichts.
			const rest = 450 - (Date.now() - start);
			if (rest > 0) await new Promise((r) => setTimeout(r, rest));
			laedt = false;
			zug = 0;
		}
	}

	onMount(() => {
		let start_y: number | null = null;
		let start_x = 0;

		const beginn = (e: TouchEvent) => {
			if (
				!erlaubt ||
				laedt ||
				beschaeftigt() ||
				window.scrollY > 0 ||
				e.touches.length !== 1 ||
				innen_gescrollt(e.target)
			)
				return;
			start_y = e.touches[0].clientY;
			start_x = e.touches[0].clientX;
			zug_aktiv = true;
		};
		const bewegung = (e: TouchEvent) => {
			if (start_y === null) return;
			const roh = e.touches[0].clientY - start_y;
			const quer = Math.abs(e.touches[0].clientX - start_x);
			// Waagerecht ist Wischen auf einer Zeile, nicht Ziehen.
			if (roh <= 0 || window.scrollY > 0 || quer > roh || innen_gescrollt(e.target)) {
				zug = 0;
				return;
			}
			// Gedämpft wie bei iOS: je weiter, desto zäher.
			zug = Math.min(MAX, roh * 0.5);
			if (e.cancelable) e.preventDefault();
		};
		const ende = () => {
			if (start_y === null) return;
			start_y = null;
			zug_aktiv = false;
			if (zug >= SCHWELLE) {
				tick();
				void neu_laden();
			}
			else zug = 0;
		};
		/** Das System hat die Geste übernommen: Losgelassen hat niemand. */
		const abbruch = () => {
			start_y = null;
			zug_aktiv = false;
			if (!laedt) zug = 0;
		};

		window.addEventListener('touchstart', beginn, { passive: true });
		window.addEventListener('touchmove', bewegung, { passive: false });
		window.addEventListener('touchend', ende);
		window.addEventListener('touchcancel', abbruch);
		return () => {
			window.removeEventListener('touchstart', beginn);
			window.removeEventListener('touchmove', bewegung);
			window.removeEventListener('touchend', ende);
			window.removeEventListener('touchcancel', abbruch);
		};
	});

	/* Der Inhalt rutscht mit nach unten, der Kringel steht in der Lücke.
	   main bekommt die Verschiebung nur während des Ziehens: eine
	   Transformation würde sonst feste Elemente darin mitnehmen. */
	$effect(() => {
		const px = laedt ? SCHWELLE : zug;
		const html = document.documentElement;
		if (px > 0) html.style.setProperty('--aktualisieren-zug', `${px}px`);
		else html.style.removeProperty('--aktualisieren-zug');
		html.classList.toggle('aktualisieren-gezogen', px > 0);
		html.classList.toggle('aktualisieren-federt', !zug_aktiv);
	});

	const sichtbar = $derived(laedt || zug > 4);
	const versatz = $derived(laedt ? SCHWELLE : zug);
	/** Wie viele der zwölf Striche schon da sind, solange gezogen wird. */
	const striche = $derived(laedt ? 12 : Math.min(12, Math.round((zug / SCHWELLE) * 12)));
</script>

{#if sichtbar}
	<div
		class="aktualisieren"
		class:laedt
		style:transform="translate(-50%, {versatz / 2 - 18}px)"
		role="status"
		aria-live="polite"
	>
		<svg viewBox="0 0 28 28" aria-hidden="true">
			{#each { length: 12 } as _, i (i)}
				<rect
					x="12.75"
					y="2.5"
					width="2.5"
					height="7"
					rx="1.25"
					transform="rotate({i * 30} 14 14)"
					opacity={i < striche ? 0.25 + (i / 12) * 0.75 : 0}
				/>
			{/each}
		</svg>
		<span class="nur-vorlesen">{laedt ? 'Wird aktualisiert' : ''}</span>
	</div>
{/if}

<style>
	:global(html.aktualisieren-gezogen main) {
		transform: translateY(var(--aktualisieren-zug, 0px));
	}

	:global(html.aktualisieren-federt main) {
		transition: transform 0.25s ease;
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
