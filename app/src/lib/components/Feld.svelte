<script lang="ts">
	/**
	 * Ein beschriftetes Eingabefeld für Formulare, die nicht in eine Zeile
	 * passen: Anmelden, Einrichten, Einladung, Passwort ändern. Die
	 * Beschriftung steht über dem Feld, nicht nur als Platzhalter
	 * (text-fields.md: Platzhalter verschwinden beim Tippen). Ein Fehler
	 * steht rot darunter und ist mit dem Feld verbunden.
	 *
	 * Den Namen trägt das Feld selbst, sonst läse VoiceOver erst die Beschriftung
	 * und dann beides. Und `aria-invalid` steht auch, solange nichts falsch ist:
	 * Ohne es meldet Safari jedes leere Pflichtfeld schon als ungültig.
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
	<label for={id} aria-hidden="true">{label}</label>
	<input
		{id}
		{name}
		bind:value={wert}
		aria-label={label}
		aria-invalid={fehler ? 'true' : 'false'}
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
		padding: 0 var(--raum-4);
	}

	input {
		width: 100%;
		min-height: var(--zeile);
		padding: var(--raum-2) var(--raum-4);
		border-radius: var(--radius);
		border: 1px solid var(--linie-stark);
		background: var(--flaeche-hoch);
		/* Unter 16 px zoomt Safari beim Antippen hinein und bleibt dort. */
		font-size: max(16px, var(--koerper));
		color: var(--text);
		box-sizing: border-box;
	}

	input[aria-invalid='true'] {
		border-color: var(--schwere-kritisch);
	}

	.text {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: 0 var(--raum-4);
	}

	.fehler {
		color: var(--schwere-kritisch);
	}
</style>
