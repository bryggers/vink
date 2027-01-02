<script lang="ts" module>
	export type Aktion = { text: string; zerstoerend?: boolean; tun: () => void };
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { Auftritt, schliessbar } from '#lib/dialog';
	import { zuletzt } from '#lib/zuletzt.svelte';
	import { gelesen, nachfragen } from '#lib/tippen';

	/**
	 * Aktionsblatt zum Bestätigen, unten am iPhone, mittig am iPad.
	 *
	 * action-sheets.md › Best practices: "Use an action sheet — not an
	 * alert — to offer choices related to an intentional action." und
	 * "provide a Cancel button … at the bottom of the action sheet".
	 * Zerstörende Wahl in Rot; "Abbrechen" fett, weil es der sichere Weg ist.
	 */

	let {
		offen,
		nachricht,
		aktionen,
		abbrechen_text = 'Abbrechen',
		onabbrechen
	}: {
		offen: boolean;
		nachricht?: string;
		aktionen: Aktion[];
		/** Wie im Kalender von iOS: "Weiter bearbeiten" statt "Abbrechen", wo das klarer ist. */
		abbrechen_text?: string;
		onabbrechen: () => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let grund: HTMLDivElement | undefined = $state();
	let stapel: HTMLDivElement | undefined = $state();
	let abbrechen_knopf: HTMLButtonElement | undefined = $state();
	let frage: HTMLParagraphElement | undefined = $state();

	/* Beim Hinausfahren steht noch da, was gefragt wurde. */
	const gezeigt = zuletzt(() => (offen ? { nachricht, aktionen, abbrechen_text } : null));

	let a: Auftritt | undefined;
	const auftritt = () => (a ??= new Auftritt(dialog!, stapel!, grund!));

	$effect(() => {
		if (!dialog || !stapel || !grund) return;
		if (offen) untrack(herein);
		else if (dialog.open) untrack(() => void auftritt().hinaus());
	});

	function herein() {
		const neu = !dialog!.open || auftritt().geht;
		auftritt().herein();
		if (!neu) return;
		nachfragen();
		// Am iPhone beginnt VoiceOver dort, wo der Fokus liegt: bei der Frage, sonst hörte man nur „Abbrechen“.
		// Mit Tastatur liegt er auf dem sicheren Weg, nicht auf "Löschen".
		const finger = matchMedia('(pointer: coarse)').matches;
		((finger && frage) || abbrechen_knopf)?.focus({ preventScroll: true });
	}

	/** Schon auf dem Weg hinaus: Escape bricht nicht noch einmal ab. */
	const weg = () => {
		if (offen) onabbrechen();
	};
</script>

<dialog
	bind:this={dialog}
	use:schliessbar={weg}
	onclose={() => {
		if (dialog?.open) return;
		auftritt().aufraeumen();
		if (offen) onabbrechen();
	}}
	aria-label={gezeigt.wert?.nachricht ?? 'Auswahl'}
>
	<div class="grund" bind:this={grund} aria-hidden="true"></div>
	<div class="stapel" bind:this={stapel}>
		<div class="gruppe-knoepfe">
			{#if gezeigt.wert?.nachricht}<p class="nachricht" tabindex="-1" bind:this={frage}>{gezeigt.wert.nachricht}</p>{/if}
			{#each gezeigt.wert?.aktionen ?? [] as a (a.text)}
				<!-- Rot gilt erst, wenn die Frage zu lesen war: Lag der Knopf, der sie stellte, an derselben Stelle, nähme sonst schon ein Doppeltipp etwas weg. -->
				<button type="button" class:zerstoerend={a.zerstoerend} onclick={() => (!a.zerstoerend || gelesen()) && a.tun()}>{a.text}</button>
			{/each}
		</div>
		<div class="gruppe-knoepfe">
			<button type="button" class="abbrechen" bind:this={abbrechen_knopf} onclick={onabbrechen}>{gezeigt.wert?.abbrechen_text ?? abbrechen_text}</button>
		</div>
	</div>
</dialog>

<style>
	dialog {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		overflow: hidden;
		/* Mit `hidden` rollte Safari den Dialog, um den Knopf mit dem Fokus zu zeigen, während das Blatt noch draußen ist: Alles führe zu hoch herein. */
		overflow: clip;
		/* Neben dem Blatt scrollt nichts, auch nicht die Seite dahinter. */
		touch-action: pinch-zoom;
	}

	/* Der Grund ist ein eigenes Element: Er kommt und geht mit dem Blatt (lib/dialog.ts). */
	dialog::backdrop {
		background: transparent;
	}

	.grund {
		position: absolute;
		inset: 0;
		background: rgb(0 0 0 / 0.35);
		pointer-events: none;
	}

	.stapel {
		position: absolute;
		left: max(var(--raum-2), env(safe-area-inset-left));
		right: max(var(--raum-2), env(safe-area-inset-right));
		bottom: max(var(--raum-2), env(safe-area-inset-bottom));
		max-height: calc(100% - max(var(--raum-2), env(safe-area-inset-top)) - max(var(--raum-2), env(safe-area-inset-bottom)));
		display: flex;
		flex-direction: column;
		gap: var(--raum-2);
	}

	/* Beide Gruppen deckend: So liest es sich besser als auf Glas. */
	.gruppe-knoepfe {
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--flaeche-hoch);
		flex: none;
	}

	/* Quer oder bei großer Schrift passen nicht alle hinein: Dann rollt die Wahl, „Abbrechen“ bleibt stehen. */
	.gruppe-knoepfe:first-child {
		flex: 0 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		touch-action: pan-y pinch-zoom;
	}

	/* Unterwegs rollt nichts, sonst käme es manchmal leer herein (lib/lauf.ts). */
	.stapel:global(.kommt) > .gruppe-knoepfe {
		overflow-y: hidden;
	}

	.nachricht {
		/* Der Fokus hier gilt nur der Vorlesestimme, zu bedienen gibt es nichts. */
		outline: none;
		color: var(--text-zweit);
		font-size: var(--fussnote);
		overflow-wrap: anywhere;
		text-align: center;
		padding: var(--raum-3) var(--raum-4);
	}

	button {
		display: block;
		width: 100%;
		min-height: 56px;
		background: none;
		border: none;
		color: var(--akzent);
		font-size: var(--titel-3);
		cursor: pointer;
	}

	/* Linie über jedem Knopf außer dem obersten der Karte, 16 px vor beiden Rändern. */
	button {
		position: relative;
	}

	.gruppe-knoepfe > * + button::before {
		content: '';
		position: absolute;
		top: 0;
		right: var(--raum-4);
		left: var(--raum-4);
		border-top: 0.5px solid var(--linie);
	}

	button:active::before,
	button:active + button::before {
		border-color: transparent;
	}

	button:active {
		background: var(--flaeche-gedrueckt);
	}

	.zerstoerend {
		color: var(--schwere-kritisch);
	}

	.abbrechen {
		font-weight: 600;
	}

	/* iPad: mittig und schmal statt über die ganze Breite. */
	@media (min-width: 768px) {
		.stapel {
			/* Dieselbe Mitte wie das Blatt darunter (Blatt.svelte). */
			left: calc(50% + var(--seitenleiste-platz, 0px) / 2);
			right: auto;
			bottom: auto;
			top: 50%;
			width: 20rem;
			transform: translate(-50%, -50%);
		}
	}
</style>
