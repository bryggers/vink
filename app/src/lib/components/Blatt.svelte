<script lang="ts">
	/**
	 * Aktionsblatt (action-sheets.md): unten am iPhone, in der Mitte ab
	 * 768 px. Gebaut auf `<dialog>`, damit Fokus, Esc und VoiceOver ohne
	 * eigenes Zutun stimmen. Ein Tipp neben das Blatt schließt es.
	 */
	import { untrack, type Snippet } from 'svelte';
	import { Auftritt, schliessbar } from '#lib/dialog';

	let {
		offen = $bindable(false),
		titel,
		children
	}: { offen?: boolean; titel: string; children: Snippet } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let grund: HTMLDivElement | undefined = $state();
	let blatt: HTMLDivElement | undefined = $state();

	let a: Auftritt | undefined;
	const auftritt = () => (a ??= new Auftritt(dialog!, blatt!, grund!));

	$effect(() => {
		if (!dialog || !blatt || !grund) return;
		if (offen) untrack(() => auftritt().herein());
		else if (dialog.open) untrack(() => void auftritt().hinaus());
	});

	const zu = () => (offen = false);
</script>

<dialog
	bind:this={dialog}
	use:schliessbar={zu}
	aria-label={titel}
	onclose={() => {
		if (dialog?.open) return;
		auftritt().aufraeumen();
		zu();
	}}
>
	<div class="grund" bind:this={grund} aria-hidden="true"></div>
	<div class="blatt" bind:this={blatt}>
		<p class="titel">{titel}</p>
		{@render children()}
		<button type="button" class="abbrechen" onclick={zu}>Abbrechen</button>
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
		color: var(--text);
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

	.blatt {
		position: absolute;
		inset: auto 0 0;
		width: min(100vw, 520px);
		max-height: 100%;
		margin: 0 auto;
		overflow-y: auto;
		touch-action: pan-y pinch-zoom;
		display: flex;
		flex-direction: column;
		gap: var(--raum-2);
		padding: var(--raum-2) var(--raum-2) max(var(--raum-2), env(safe-area-inset-bottom));
	}

	/* Unterwegs rollt nichts, sonst käme es manchmal leer herein (lib/lauf.ts). */
	.blatt:global(.kommt) {
		overflow-y: hidden;
	}

	.titel {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: var(--raum-3) var(--raum-4) var(--raum-1);
		background: var(--flaeche-hoch);
		border-radius: var(--radius) var(--radius) 0 0;
		margin-bottom: calc(-1 * var(--raum-2));
	}

	.abbrechen {
		min-height: 56px;
		border: 0;
		border-radius: var(--radius);
		background: var(--flaeche-hoch);
		color: var(--akzent);
		font-size: var(--titel-3);
		font-weight: 600;
		cursor: pointer;
	}

	@media (min-width: 768px) and (min-height: 500px) {
		.blatt {
			top: 50%;
			bottom: auto;
			transform: translateY(-50%);
		}
	}
</style>
