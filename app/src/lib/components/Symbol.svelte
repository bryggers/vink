<script lang="ts">
	/**
	 * Alle Symbole der App, aus Framework7 Icons. Die Pfade stehen in `lib/symbole.ts`, erzeugt
	 * von `werkzeuge/symbole.ts` – ein neues Symbol wird dort eingetragen,
	 * nicht hier und nicht als eigenes `<svg>` in einer Seite.
	 *
	 * icons.md: "Icons share one visual language and match the weight of
	 * adjacent text." Die Größe folgt der Schrift (`em`), die Farbe der
	 * Textfarbe. Gefüllte Fassung für den aktiven Tab, wie es tab-bars.md
	 * empfiehlt ("Prefer filled symbols"); hat ein Symbol keine, bleibt es
	 * bei der einen.
	 *
	 * Rein dekorativ (aria-hidden) – die Beschriftung steht immer daneben
	 * oder am Knopf (`aria-label`).
	 */
	import { SYMBOLE, type Symbolname, type Symbolpfad } from '#lib/symbole';

	let {
		name,
		gefuellt = false,
		groesse = '1.65em'
	}: {
		name: Symbolname;
		gefuellt?: boolean;
		groesse?: string;
	} = $props();

	const eintrag = $derived(SYMBOLE[name] as { strich: Symbolpfad; gefuellt?: Symbolpfad });
	const roh = $derived((gefuellt && eintrag.gefuellt) || eintrag.strich);
	const pfad = $derived<Exclude<Symbolpfad, string>>(typeof roh === 'string' ? { d: roh } : roh);
</script>

<svg
	viewBox="0 0 56 56"
	width={groesse}
	height={groesse}
	style:--g={groesse}
	fill="currentColor"
	aria-hidden="true"
	focusable="false"
>
	<path
		d={pfad.d}
		fill={pfad.umriss ? 'none' : undefined}
		stroke={pfad.umriss ? 'currentColor' : undefined}
		stroke-width={pfad.umriss}
		stroke-linejoin={pfad.umriss ? 'round' : undefined}
		fill-rule={pfad.gerade ? 'evenodd' : undefined}
		transform={pfad.versatz ? `translate(${pfad.versatz[0]} ${pfad.versatz[1]})` : undefined}
	/>
</svg>

<style>
	/* Steht das Symbol in einer Zeile mit Text, soll seine Mitte auf der
	   optischen Mitte der Schrift liegen: etwa 0,32 em über der
	   Grundlinie, zwischen der Mitte der Klein- und der Großbuchstaben.
	   Gerechnet aus der Größe, damit es bei jedem Symbol stimmt. In
	   Flex und Grid zählt das nicht, dort richtet der Behälter aus. */
	svg {
		flex: none;
		vertical-align: calc(0.32em - var(--g) / 2);
	}
</style>
