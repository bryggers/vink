<script lang="ts" module>
	export type Aktion = { text: string; zerstoerend?: boolean; tun: () => void };
</script>

<script lang="ts">
	import { hinaus, hinein, schliessbar } from '#lib/dialog';
	import { zuletzt } from '#lib/zuletzt.svelte';

	/**
	 * Aktionsblatt zum Bestaetigen, unten am iPhone, mittig am iPad.
	 *
	 * action-sheets.md › Best practices: "Use an action sheet — not an
	 * alert — to offer choices related to an intentional action." und
	 * "provide a Cancel button … at the bottom of the action sheet".
	 * Zerstoerende Wahl in Rot; "Abbrechen" fett, weil es der sichere Weg ist.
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
	let stapel: HTMLDivElement | undefined = $state();
	let abbrechen_knopf: HTMLButtonElement | undefined = $state();

	/* Beim Hinausfahren steht noch da, was gefragt wurde. */
	const gezeigt = zuletzt(() => (offen ? { nachricht, aktionen, abbrechen_text } : null));

	$effect(() => {
		if (!dialog || !stapel) return;
		if (offen) {
			const war_zu = !dialog.open || dialog.classList.contains('schliesst');
			hinein(dialog, stapel);
			// Der Fokus liegt auf dem sicheren Weg, nicht auf "Loeschen".
			if (war_zu) abbrechen_knopf?.focus();
		} else if (dialog.open) void hinaus(dialog, stapel);
	});

	/** Schon auf dem Weg hinaus: Escape bricht nicht noch einmal ab. */
	const weg = () => {
		if (offen) onabbrechen();
	};
</script>

<dialog
	bind:this={dialog}
	use:schliessbar={weg}
	onclose={() => offen && !dialog?.open && onabbrechen()}
	aria-label={gezeigt.wert?.nachricht ?? 'Auswahl'}
>
	<div class="stapel" bind:this={stapel}>
		<div class="gruppe-knoepfe">
			{#if gezeigt.wert?.nachricht}<p class="nachricht">{gezeigt.wert.nachricht}</p>{/if}
			{#each gezeigt.wert?.aktionen ?? [] as a (a.text)}
				<button type="button" class:zerstoerend={a.zerstoerend} onclick={a.tun}>{a.text}</button>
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
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.35);
	}

	.stapel {
		position: absolute;
		left: max(var(--raum-2), env(safe-area-inset-left));
		right: max(var(--raum-2), env(safe-area-inset-right));
		bottom: max(var(--raum-2), env(safe-area-inset-bottom));
		display: flex;
		flex-direction: column;
		gap: var(--raum-2);
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] .stapel {
			animation: herauf 0.25s cubic-bezier(0.2, 0.9, 0.3, 1);
		}
		dialog[open]::backdrop {
			animation: abdunkeln 0.2s ease-out;
		}
		dialog:global(.schliesst) .stapel {
			animation: hinunter 0.2s cubic-bezier(0.4, 0, 0.7, 0.6) forwards;
		}
		dialog:global(.schliesst)::backdrop {
			animation: aufhellen 0.2s ease-in forwards;
		}
	}

	@keyframes hinunter {
		to {
			transform: translateY(calc(110% + 24px));
		}
	}

	@keyframes abdunkeln {
		from {
			opacity: 0;
		}
	}

	@keyframes aufhellen {
		to {
			opacity: 0;
		}
	}

	@keyframes herauf {
		from {
			transform: translateY(110%);
		}
	}

	/* Beide Gruppen deckend: So liest es sich besser als auf Glas. */
	.gruppe-knoepfe {
		border-radius: 26px;
		overflow: hidden;
		background: var(--flaeche-hoch);
	}

	.nachricht {
		overflow-wrap: anywhere;
		color: var(--text-zweit);
		font-size: var(--fussnote);
		text-align: center;
		padding: var(--raum-3) var(--raum-4);
	}

	button {
		display: block;
		width: 100%;
		min-height: 56px;
		background: none;
		border: none;
		border-top: 0.5px solid var(--linie);
		color: var(--akzent);
		font-size: var(--titel-3);
		cursor: pointer;
	}

	.nachricht + button,
	.gruppe-knoepfe > button:first-child {
		border-top: none;
	}

	.nachricht ~ button:first-of-type {
		border-top: 0.5px solid var(--linie);
	}

	button:active {
		background: var(--flaeche-gedrueckt);
	}

	.zerstoerend {
		color: var(--signal-leer);
	}

	.abbrechen {
		font-weight: 600;
	}

	/* iPad: mittig und schmal statt ueber die ganze Breite. */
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

		@media (prefers-reduced-motion: no-preference) {
			dialog[open] .stapel {
				animation: auftauchen 0.2s ease-out;
			}
			dialog:global(.schliesst) .stapel {
				animation: abtauchen 0.15s ease-in forwards;
			}
			dialog:global(.schliesst)::backdrop {
				animation-duration: 0.15s;
			}
		}
	}

	@keyframes auftauchen {
		from {
			opacity: 0;
			transform: translate(-50%, -45%);
		}
	}

	@keyframes abtauchen {
		to {
			opacity: 0;
			transform: translate(-50%, -47%);
		}
	}
</style>
