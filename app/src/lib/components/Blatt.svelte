<script lang="ts">
	/**
	 * Aktionsblatt (action-sheets.md): unten am iPhone, in der Mitte ab
	 * 768 px. Gebaut auf `<dialog>`, damit Fokus, Esc und VoiceOver ohne
	 * eigenes Zutun stimmen. Ein Tipp neben das Blatt schließt es.
	 */
	import type { Snippet } from 'svelte';

	let {
		offen = $bindable(false),
		titel,
		children
	}: { offen?: boolean; titel: string; children: Snippet } = $props();

	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dialog) return;
		if (offen && !dialog.open) dialog.showModal();
		if (!offen && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	aria-label={titel}
	onclose={() => (offen = false)}
	onclick={(e) => {
		if (e.target === dialog) offen = false;
	}}
>
	<div class="blatt">
		<p class="titel">{titel}</p>
		{@render children()}
		<button type="button" class="abbrechen" onclick={() => (offen = false)}>Abbrechen</button>
	</div>
</dialog>

<style>
	dialog {
		border: 0;
		padding: 0;
		margin: auto auto 0;
		width: min(100vw, 520px);
		max-width: 100vw;
		background: transparent;
		color: var(--text);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.35);
	}

	.blatt {
		display: flex;
		flex-direction: column;
		gap: var(--raum-2);
		padding: var(--raum-2) var(--raum-2) max(var(--raum-2), env(safe-area-inset-bottom));
	}

	.titel {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: var(--raum-3) var(--raum-4) var(--raum-1);
		background: var(--flaeche-hoch);
		border-radius: var(--radius-gross) var(--radius-gross) 0 0;
		margin-bottom: calc(-1 * var(--raum-2));
	}

	.abbrechen {
		min-height: 56px;
		border: 0;
		border-radius: var(--radius-gross);
		background: var(--flaeche-hoch);
		color: var(--akzent);
		font-size: var(--titel-3);
		font-weight: 600;
		cursor: pointer;
	}

	@media (min-width: 768px) and (min-height: 500px) {
		dialog {
			margin: auto;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] .blatt {
			animation: hoch 0.22s ease-out;
		}
		@keyframes hoch {
			from {
				transform: translateY(24px);
				opacity: 0;
			}
		}
	}
</style>
