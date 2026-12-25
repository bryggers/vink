<script lang="ts">
	/**
	 * Ein beschriftetes Eingabefeld für Formulare, die nicht in eine Zeile
	 * passen: Anmelden, Einrichten, Einladung, Passwort ändern. Die
	 * Beschriftung steht über dem Feld, nicht nur als Platzhalter
	 * (text-fields.md: Platzhalter verschwinden beim Tippen). Ein Fehler
	 * steht rot darunter und ist mit dem Feld verbunden.
	 */
	import type { HTMLInputAttributes } from 'svelte/elements';

	let {
		label,
		name,
		fehler = null,
		hinweis = null,
		wert = $bindable(''),
		...rest
	}: {
		label: string;
		name: string;
		fehler?: string | null;
		/** Kleingedrucktes unter dem Feld, wenn kein Fehler dasteht. */
		hinweis?: string | null;
		wert?: string;
	} & Omit<HTMLInputAttributes, 'name' | 'value'> = $props();

	const id = $props.id();
</script>

<div class="feld">
	<label for={id}>{label}</label>
	<input
		{id}
		{name}
		bind:value={wert}
		aria-invalid={fehler ? 'true' : undefined}
		aria-describedby={fehler || hinweis ? `${id}-text` : undefined}
		{...rest}
	/>
	{#if fehler}
		<p class="text fehler" id="{id}-text" role="alert">{fehler}</p>
	{:else if hinweis}
		<p class="text" id="{id}-text">{hinweis}</p>
	{/if}
</div>

<style>
	.feld {
		display: flex;
		flex-direction: column;
		gap: 6px;
		text-align: left;
	}

	label {
		font-size: var(--unterzeile);
		font-weight: 500;
		color: var(--text-zweit);
		padding: 0 var(--raum-1);
	}

	input {
		width: 100%;
		min-height: var(--treffflaeche);
		padding: var(--raum-2) var(--raum-3);
		border-radius: var(--radius);
		border: 1px solid var(--linie-stark);
		background: var(--flaeche-hoch);
		/* Unter 16 px zoomt Safari beim Antippen hinein und bleibt dort. */
		font-size: max(16px, var(--koerper));
		color: var(--text);
		box-sizing: border-box;
	}

	input::placeholder {
		color: var(--text-dritt);
	}

	input[aria-invalid='true'] {
		border-color: var(--signal-leer);
	}

	.text {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: 0 var(--raum-1);
	}

	.fehler {
		color: var(--signal-leer);
	}
</style>
