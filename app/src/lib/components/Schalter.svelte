<script lang="ts">
	/**
	 * Schalter-Zeile wie in den iOS-Einstellungen, als echte Checkbox mit
	 * `role="switch"` – VoiceOver sagt "Schalter, an". toggles.md: das
	 * Systemgruen, Lage des Knopfs als zweiter Traeger neben der Farbe.
	 * Antwortet `onchange` am Ende mit `false`, hat es nicht geklappt, und er
	 * springt zurueck. Sonst stuende er auf „an“, obwohl nichts an ist.
	 */
	let {
		text,
		checked = $bindable(false),
		disabled = false,
		onchange
	}: { text: string; checked?: boolean; disabled?: boolean; onchange?: (an: boolean) => unknown } = $props();

	async function geaendert() {
		const an = checked;
		if ((await onchange?.(an)) === false) checked = !an;
	}
</script>

<label class="zeile" class:gesperrt={disabled}>
	<span>{text}</span>
	<!-- `switch` (Safari 17.4+): der Systemschalter, der auf dem iPhone von
	     selbst haptisch rückmeldet (playing-haptics.md). Als Spread, weil die
	     Typen das Attribut noch nicht kennen. -->
	<input type="checkbox" role="switch" {...{ switch: true }} bind:checked {disabled} onchange={() => void geaendert()} />
</label>

<style>
	/* Es gibt auch eine globale .zeile (app.css), die Werte hier gehen vor. */
	label {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--raum-4);
		min-height: var(--treffflaeche);
		padding: var(--raum-2) var(--raum-4);
		font-size: var(--koerper);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	input {
		appearance: none;
		-webkit-appearance: none;
		position: relative;
		flex: 0 0 auto;
		width: 51px;
		height: 31px;
		margin: 0;
		border-radius: var(--radius-rund);
		background: var(--flaeche-gedrueckt);
		cursor: pointer;
	}

	input::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 27px;
		height: 27px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 2px 4px rgb(0 0 0 / 0.2);
	}

	input:checked {
		background: #34c759;
	}

	input:checked::after {
		left: 22px;
	}

	/* Gesperrt sichtbar abgeblendet, wie in den iOS-Einstellungen. Sonst
	   sähe er aus wie ein bedienbarer, der aus ist. */
	label.gesperrt {
		cursor: default;
		color: var(--text-zweit);
	}
	input:disabled {
		opacity: 0.4;
		cursor: default;
	}

	@media (prefers-reduced-motion: no-preference) {
		input::after {
			transition: left 0.18s ease-out;
		}
	}
</style>
