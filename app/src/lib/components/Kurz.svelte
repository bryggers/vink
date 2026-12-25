<script lang="ts">
	/**
	 * Text mit Abkürzungen: zu sehen „2 Std. 13 Min.“, zu hören „2 Stunden 13 Minuten“.
	 *
	 * Mitten in einem Absatz braucht der `{...EIN_SATZ}` (lib/vorlesen.ts), sonst verliert Safari für
	 * VoiceOver, was danach kommt. Und das Leerzeichen an der Grenze gehört mit in den Text: Über sie
	 * hinweg unterschneidet Safari nicht, und bei großer Schrift rückten die Worte daneben.
	 */
	import { ausgeschrieben } from '#lib/zeit';
	import { schlicht } from '#lib/umbruch';

	let { text }: { text: string } = $props();
	const worte = $derived(ausgeschrieben(text));
</script>

{#if worte === schlicht(text)}{text}{:else}<span aria-hidden="true">{text}</span><span class="nur-vorlesen">{worte}</span>{/if}
