<script lang="ts">
	/**
	 * Schalter-Zeile wie in den iOS-Einstellungen, als echte Checkbox mit
	 * `role="switch"` – VoiceOver sagt "Schalter, an". toggles.md: das
	 * Systemgruen, Lage des Knopfs als zweiter Traeger neben der Farbe.
	 * Antwortet `onchange` am Ende mit `false`, hat es nicht geklappt, und er
	 * springt zurueck. Sonst stuende er auf „an“, obwohl nichts an ist.
	 * Den Namen traegt der Schalter selbst: Sonst laese VoiceOver erst den Text und dann beides.
	 */
	let {
		text,
		name,
		checked = $bindable(false),
		disabled = false,
		ruht = false,
		onchange
	}: { text: string; name?: string; checked?: boolean; disabled?: boolean; /** Der letzte Tipp ist noch unterwegs. Er sieht gesperrt aus, behaelt aber den Fokus, sonst begaenne VoiceOver von vorn. */ ruht?: boolean; onchange?: (an: boolean) => unknown } = $props();

	async function geaendert() {
		const an = checked;
		if (ruht) return void (checked = !an);
		if ((await onchange?.(an)) === false) checked = !an;
	}
</script>

<label class="zeile" class:gesperrt={disabled || ruht}>
	<span aria-hidden="true">{text}</span>
	<!-- `switch` (Safari 17.4+): der Systemschalter, der auf dem iPhone von
	     selbst haptisch rückmeldet (playing-haptics.md). Als Spread, weil die
	     Typen das Attribut noch nicht kennen. -->
	<input {name} type="checkbox" role="switch" aria-label={text} {...{ switch: true }} bind:checked {disabled} aria-disabled={ruht ? 'true' : undefined} onchange={() => void geaendert()} />
</label>

<style>
	/* Es gibt auch eine globale .zeile (app.css), die Werte hier gehen vor. */
	label {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--raum-3);
		min-height: var(--zeile);
		padding: var(--raum-2) var(--raum-4);
		font-size: var(--koerper);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	/* Ein langer Name schöbe den Schalter sonst aus dem Bild. */
	span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* Maße aus iOS 27: Spur 64 × 28, Griff 39 × 24, ringsum 2 px. Die Spur ist
	   durchscheinend wie `systemFill` und stimmt so auf jeder Karte. */
	input {
		appearance: none;
		-webkit-appearance: none;
		position: relative;
		flex: 0 0 auto;
		width: 64px;
		height: 28px;
		margin: 0;
		border-radius: var(--radius-rund);
		background: rgb(120 120 128 / 0.2);
		cursor: pointer;
	}

	input::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 39px;
		height: 24px;
		border-radius: inherit;
		background: #fff;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.16);
	}

	input:checked {
		background: #34c759;
	}

	input:checked::after {
		translate: 21px 0;
	}

	@media (prefers-color-scheme: dark) {
		input {
			background: rgb(120 120 128 / 0.36);
		}
		input:checked {
			background: #30d158;
		}
	}

	/* Ohne Farbe zu erkennen: ein Rand um die Spur. */
	@media (prefers-contrast: more) {
		input {
			box-shadow: inset 0 0 0 1px var(--linie);
		}
	}

	/* Gesperrt sichtbar abgeblendet, wie in den iOS-Einstellungen. Sonst
	   sähe er aus wie ein bedienbarer, der aus ist. */
	label.gesperrt {
		cursor: default;
		color: var(--text-zweit);
	}
	input:is(:disabled, [aria-disabled='true']) {
		opacity: 0.4;
		cursor: default;
	}

	/* Unter dem Finger wird der Griff etwas größer, beim Umspringen gleitet er mit
	   leichter Feder. Keine `linear()`-Kurve, die läuft auf iOS nicht flüssig. */
	@media (prefers-reduced-motion: no-preference) {
		input {
			transition: background-color 0.25s ease;
		}
		input::after {
			transition:
				translate 0.4s cubic-bezier(0.3, 1.3, 0.5, 1),
				scale 0.2s ease-out;
		}
		label:not(.gesperrt):active input::after {
			scale: 1.1;
		}
	}
</style>
