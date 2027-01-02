<script lang="ts">
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { blattzug } from '#lib/blattzug';
	import { Auftritt, BLATT, schliessbar } from '#lib/dialog';
	import { eingabe } from '#lib/eingabe';
	import { feldnamen } from '#lib/vorlesen';
	import Aktionsblatt from './Aktionsblatt.svelte';

	/**
	 * Ein Blatt wie "Neue Mail": am iPhone in voller Höhe von unten, am
	 * iPad als Formblatt in der Mitte über gedimmtem Grund. Das kleine
	 * Auswahlblatt ist `Blatt.svelte`.
	 *
	 * sheets.md › Mobile: "the Cancel button belongs on the leading edge of
	 * the top toolbar. When present, the Done button belongs on the
	 * trailing edge." – die Knöpfe kommen als `links` und `rechts`.
	 * sheets.md › Mobile: "Support swiping to dismiss a sheet." – nach
	 * unten ziehen, Escape oder ein Tipp neben das Blatt rufen
	 * `onschliessen`. Ob dabei nachgefragt wird, entscheidet der Inhalt
	 * ("If people have unsaved changes … use an action sheet").
	 *
	 * Ein `<dialog>` mit showModal: Fokus bleibt im Blatt, der Rest ist
	 * für VoiceOver und Tastatur still. Kommen und Gehen steht in
	 * lib/dialog.ts, der Zug mit dem Finger in lib/blattzug.ts.
	 */
	let {
		offen,
		titel,
		breit = false,
		klein = false,
		fragt = false,
		fragt_selbst = false,
		ruht = false,
		tippen = false,
		links,
		rechts,
		children,
		onschliessen,
		onweg
	}: {
		offen: boolean;
		titel: string;
		/** Am iPad quer zweispaltig. */
		breit?: boolean;
		/**
		 * Am iPhone nur so hoch wie der Inhalt, für Blätter mit ein, zwei
		 * Feldern. sheets.md › Mobile: die volle Höhe nur, wo der Inhalt
		 * sie braucht.
		 */
		klein?: boolean;
		/** Steht etwas Ungesichertes da, fragt das Blatt nach, bevor es schließt. */
		fragt?: boolean;
		/** Der Inhalt fragt gerade selbst nach, `onschliessen` ließe das Blatt also offen. Gezogen gibt es dann nur zäh nach, statt erst hinaus- und wieder hereinzufahren. */
		fragt_selbst?: boolean;
		/**
		 * Es gibt noch nichts zu sichern, der Knopf rechts ist grau: `unveraendert`, bis sich am Blatt etwas
		 * ändert, sonst, solange das hier wahr ist, etwa ohne Namen. Tippen lässt er sich trotzdem. Dann sagt
		 * das Blatt, was fehlt, und eine Änderung, die hier niemand bemerkt hat, geht nicht verloren.
		 */
		ruht?: boolean | 'unveraendert';
		/** Ein Blatt mit einem Zweck: Das erste Feld hat gleich den Fokus, am iPhone kommt die Tastatur mit. Was darin steht, ist markiert. */
		tippen?: boolean;
		/** Bekommt `weg` gereicht: Mit `fragt` gehört das an „Abbrechen“, sonst ginge es dort ohne Nachfrage zu. */
		links?: Snippet<[() => void]>;
		rechts?: Snippet;
		children: Snippet;
		onschliessen: () => void;
		/** Ist hinausgefahren und zu: Zeit für `leeren()` (lib/zuletzt.svelte.ts). */
		onweg?: () => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let grund: HTMLDivElement | undefined = $state();
	let blatt: HTMLDivElement | undefined = $state();
	let inhalt: HTMLDivElement | undefined = $state();

	let a: Auftritt | undefined;
	const auftritt = () => (a ??= new Auftritt(dialog!, blatt!, grund!));

	/*
	 * Verschwindet mit dem Schließen auch der Inhalt, fiele ein kleines Blatt unterwegs in sich zusammen und spränge.
	 * Deshalb vorher (`pre`) die Höhe festhalten, bis es draußen ist.
	 */
	$effect.pre(() => {
		if (!offen && blatt && dialog?.open && !blatt.style.height) blatt.style.height = `${blatt.offsetHeight}px`;
	});

	$effect(() => {
		if (!dialog || !blatt || !grund) return;
		if (offen) untrack(herein);
		else if (dialog.open) untrack(() => void hinaus());
	});

	function herein() {
		// Neu geöffnet, oder schon auf dem Weg hinaus: Der Inhalt beginnt oben.
		const neu = !dialog!.open || auftritt().geht;
		blatt!.style.height = '';
		auftritt().herein(tippen ? erstes_feld : undefined);
		if (!neu) return;
		beruehrt = frage = geaendert = false;
		seit = performance.now();
		inhalt?.scrollTo(0, 0);
	}

	function erstes_feld() {
		const feld = [...(inhalt?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(MIT_TASTATUR) ?? [])].find((f) => !f.readOnly && !f.disabled && f.getClientRects().length);
		feld?.focus({ preventScroll: true });
		if (feld?.value) feld.select();
	}

	async function hinaus() {
		// Kam das Sichern durch, während es noch nachfragte, hat sich die Frage erledigt.
		frage = false;
		// Vielleicht ist es inzwischen mit der Seite verschwunden.
		if (!(await auftritt().hinaus()) || !blatt) return;
		blatt.style.height = '';
		ausschnitt();
		onweg?.();
	}

	/* --- Schließen --------------------------------------------------------- */

	/** Abdruck aller Eingaben, bevor jemand die erste berührt hat, mit `tippen` vor dem ersten Buchstaben. Was erst nachgeladen oder vorbelegt wird, gilt so nie als Änderung. */
	let anfang = '';
	let beruehrt = false;
	/** Was sofort gilt, etwa ein Schalter, steht in `data-sofort` und zählt nicht: Da ist nichts mehr zu sichern. */
	const eingaben = () =>
		[...(inhalt?.querySelectorAll<HTMLInputElement>('input:not([aria-hidden]), textarea, select, [aria-pressed], [aria-checked]') ?? [])].filter((e) => !e.closest('[data-sofort]'));
	const abdruck = () => JSON.stringify(eingaben().map((e) => (/^(checkbox|radio)$/.test(e.type) ? e.checked : [e.value, e.getAttribute('aria-pressed'), e.getAttribute('aria-checked')])));
	let wie_viele = 0;
	const vor_der_eingabe = () => {
		if ((!rechts && !fragt) || beruehrt) return;
		anfang = abdruck();
		wie_viele = eingaben().length;
	};
	/** Auch ohne Knopf rechts kann eine Eingabe verloren gehen, etwa am Herd. Dann steht `fragt` am Blatt. */
	const ungesichert = () => (!!rechts || fragt) && beruehrt && abdruck() !== anfang;
	/** Dasselbe für den Knopf rechts, nach jeder Eingabe neu. */
	let geaendert = $state(false);
	const nachsehen = () => (geaendert = ungesichert());
	function beruehren(e?: Event) {
		if ((e?.target as Element | undefined)?.closest?.('[data-sofort]')) return;
		beruehrt = true;
		// Erst muss dastehen, was die Eingabe sonst noch auslöst.
		void tick().then(nachsehen);
	}
	/** Auch ein Knopf im Inhalt ändert etwas: Er wählt einen Monat oder nimmt eine Zeile weg. Kommen nur Felder dazu, ist noch nichts eingetragen. */
	function geklickt(e: MouseEvent) {
		const waehlt = (e.target as Element).closest('[aria-pressed], [aria-checked]')?.closest('[data-sofort]') === null;
		void tick().then(() => (waehlt || eingaben().length < wie_viele) && beruehren());
	}

	/* Steht im selben Blatt ein anderes Formular oder keins mehr, etwa nach „Sichern“ in der Anleitung, zählt es von vorn. */
	$effect(() => {
		if (fragt) untrack(() => (beruehrt = geaendert = false));
	});

	let frage = $state(false);
	let danach: () => void = () => {};
	/**
	 * Die eine Stelle, an der sich entscheidet, ob das Blatt einfach zugeht. Escape, der Grund, Zurück und der
	 * Zug mit dem Finger kommen hier an. Schon auf dem Weg hinaus gilt es nicht noch einmal. `statt`: Ein Knopf
	 * darin führt woandershin (über `bind:this`), und auch dann ginge verloren, was dasteht.
	 */
	export function weg(statt?: unknown) {
		if (!offen) return;
		danach = typeof statt === 'function' ? (statt as () => void) : onschliessen;
		if (fragt && ungesichert()) frage = true;
		else danach();
	}

	/* Escape und ein Tipp auf den Grund: nicht der Browser schließt,
	   sondern der Inhalt entscheidet (lib/dialog.ts). Schließt der
	   Browser doch einmal selbst, zieht `zu` den Rest nach. */
	function zu() {
		if (!blatt || dialog?.open) return;
		auftritt().aufraeumen();
		blatt.style.height = '';
		if (offen) onschliessen();
	}

	/* --- Bildschirmtastatur ------------------------------------------------ */

	/** Felder, bei denen sie aufgeht. Schalter, Datum und Auswahl haben eigene Bedienelemente. */
	const MIT_TASTATUR =
		'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="range"], [type="date"], [type="time"], [type="month"], [type="week"], [type="datetime-local"], [type="color"], [type="file"], [type="button"], [type="submit"], [type="reset"])';

	/**
	 * Am iPhone verkleinert Safari nur den sichtbaren Ausschnitt. Das Blatt folgt ihm, damit das Feld mit dem
	 * Fokus über der Tastatur bleibt und nicht dahinter. Aber nur mit so einem Feld: Nach einem App-Wechsel
	 * bleibt der gemeldete Ausschnitt manchmal zu klein, ohne dass eine Tastatur zu sehen wäre (WebKit 323322).
	 */
	function ausschnitt() {
		// Unterwegs hinaus nicht mehr: Die Tastatur geht dann gerade zu, und das Blatt spränge.
		if (!dialog || a?.geht) return;
		const vv = window.visualViewport;
		// Mit zwei Fingern aufgezogen ist der Ausschnitt auch kleiner, ohne dass eine Tastatur offen wäre.
		if (vv && vv.scale > 1.01) return;
		const feld = document.activeElement;
		const tippt = vv && feld && dialog.contains(feld) && feld.matches(MIT_TASTATUR);
		const setzen = (was: string, wert: string | null) => (tippt && wert ? dialog!.style.setProperty(was, wert) : dialog!.style.removeProperty(was));
		setzen('--sicht-hoehe', `${vv?.height}px`);
		setzen('--sicht-oben', `${vv?.offsetTop}px`);
		// Abstand der Tastatur zum unteren Rand, für kleine Blätter.
		setzen('--sicht-unten', `${Math.max(0, window.innerHeight - (vv?.height ?? 0) - (vv?.offsetTop ?? 0))}px`);
		const verdeckt = window.innerHeight - (vv?.height ?? 0) > 120;
		// Quer ist über der Tastatur kaum Platz, da reicht das Blatt bis an die Ränder.
		setzen('--sicht-rand', verdeckt && window.innerHeight < 500 ? '12px' : null);
		if (tippt && verdeckt) return zeigen(feld, vv);
		if (vorher !== null) inhalt?.scrollTo(0, vorher);
		vorher = null;
	}

	/** Rollstand, bevor die Tastatur kam. Rollt jemand selbst, gilt der nicht mehr. */
	let vorher: number | null = null;
	/** Nur kurz, nachdem ein Feld den Fokus bekam oder die Tastatur kam: Danach rollt der Mensch. */
	let holt_bis = 0;

	/**
	 * Das Feld in den sichtbaren Teil holen. Safari schiebt den Ausschnitt so, dass es in der Mitte stünde, das
	 * Blatt rückt danach um dieselbe Strecke nach und hebt das wieder auf: Ohne das hier läge es hinter der Tastatur.
	 */
	function zeigen(feld: Element, vv: VisualViewport) {
		if (!inhalt?.contains(feld) || performance.now() > holt_bis) return;
		vorher ??= inhalt.scrollTop;
		const f = feld.getBoundingClientRect();
		const i = inhalt.getBoundingClientRect();
		const oben = i.top + 12 - f.top;
		const unten = f.bottom + 12 - Math.min(i.bottom, vv.offsetTop + vv.height);
		if (oben > 0) inhalt.scrollTop -= oben;
		else if (unten > 0) inhalt.scrollTop += Math.min(unten, -oben);
	}

	const holen = () => {
		holt_bis = performance.now() + 700;
		ausschnitt();
	};
	/** Von Feld zu Feld ist kurz keins dran. */
	const fokus = () => setTimeout(holen);
	const rollt_selbst = () => {
		vorher = null;
		holt_bis = 0;
	};

	/* --- Eine Fehlermeldung ins Bild holen ---------------------------------- */

	/** Wann es aufging. Was beim Öffnen schon rot dasteht, ist keine Antwort auf etwas. */
	let seit = 0;

	/**
	 * Die Meldung steht meist ganz oben im Inhalt. Wer weiter unten war und „Sichern“ tippte, sah nichts davon,
	 * und der Knopf schien tot.
	 */
	function fehler_holen(neues: MutationRecord[]) {
		const f = neues
			.flatMap((m) => (m.type === 'childList' ? [...m.addedNodes] : /blatt-fehler/.test(m.oldValue ?? '') ? [] : [m.target]))
			.map((n) => (n instanceof Element ? (n.matches('.blatt-fehler') ? n : n.querySelector('.blatt-fehler')) : null))
			.find((n) => n !== null);
		if (f && performance.now() - seit > 600) ins_bild(f);
	}

	function ins_bild(f: Element) {
		if (!inhalt || !offen) return;
		const r = f.getBoundingClientRect();
		const i = inhalt.getBoundingClientRect();
		const vv = window.visualViewport;
		const oben = i.top + 12 - r.top;
		const unten = r.bottom + 12 - Math.min(i.bottom, vv ? vv.offsetTop + vv.height : i.bottom);
		if (oben <= 0 && unten <= 0) return;
		rollt_selbst();
		inhalt.scrollBy({ top: oben > 0 ? -oben : Math.min(unten, -oben), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	}

	/* --- Nach unten ziehen zum Schließen (lib/blattzug.ts) ------------------ */

	function zurueck(tempo: number) {
		auftritt().geht = false;
		blatt!.inert = false;
		// Unterwegs hinaus ist die Tastatur zugegangen, jetzt ist wieder Platz.
		setTimeout(ausschnitt);
		// Mit Schwung schwingt es kurz über die Ruhelage hinaus.
		blatt!.classList.add('ueber');
		void auftritt()
			.lauf.fahren(0, { feder: BLATT, tempo })
			.then((da) => da && blatt?.classList.remove('ueber'));
	}

	/**
	 * Erst hinaus, dann `weg()`: Bis dahin lässt es sich greifen und zurückholen. Bleibt es danach offen,
	 * weil der Inhalt nachfragt oder noch sichert, kommt es wieder herein.
	 */
	async function hinausziehen(tempo: number) {
		if (!(await auftritt().raus(tempo))) return;
		weg();
		setTimeout(() => {
			if (offen && a?.draussen) a.herein();
		}, 150);
	}

	onMount(() => {
		const vv = window.visualViewport;
		vv?.addEventListener('resize', holen);
		vv?.addEventListener('scroll', ausschnitt);
		const meldungen = new MutationObserver(fehler_holen);
		meldungen.observe(inhalt!, { childList: true, subtree: true, attributeFilter: ['class'], attributeOldValue: true });
		const loesen = blattzug({
			knoten: dialog!,
			blatt: blatt!,
			inhalt: inhalt!,
			lauf: auftritt().lauf,
			zu: 1,
			// Über dem Blatt ist nur noch die Statusleiste. Ganz daran kommt es nie.
			platz: () => Math.min(90, Math.max(24, blatt!.getBoundingClientRect().top - auftritt().lauf.lage)),
			weit: () => auftritt().aus(),
			// Ein Schnipp im Inhalt wirft zu leicht weg, was jemand gerade getippt hat. Am Kopf ist es Absicht.
			zaeh: (am_kopf) => (fragt_selbst || (fragt && ungesichert()) ? 'gefragt' : !am_kopf && ungesichert()),
			offen: () => offen,
			hinausziehen: (tempo) => void hinausziehen(tempo),
			zurueck,
			weiter_hinaus: () => void hinaus(),
			fragen: weg
		});
		return () => {
			loesen();
			a?.lauf.halt();
			meldungen.disconnect();
			vv?.removeEventListener('resize', holen);
			vv?.removeEventListener('scroll', ausschnitt);
		};
	});
</script>

<dialog
	bind:this={dialog}
	use:schliessbar={weg}
	onclose={zu}
	onfocusin={fokus}
	onfocusout={fokus}
	aria-label={titel}
	class:breit
	class:klein
>
	<div class="grund" bind:this={grund} aria-hidden="true"></div>
	<!-- Ziehen ist nur eine Abkürzung: "Abbrechen" und Escape tun dasselbe. -->
	<div class="blatt" bind:this={blatt} class:glas={klein}>
		<header>
			<span class="griff" aria-hidden="true"></span>
			<div class="links">{#if links}{@render links(weg)}{/if}</div>
			<h2>{titel}</h2>
			<div class="rechts" class:ruht={ruht === 'unveraendert' ? !geaendert : ruht}>{#if rechts}{@render rechts()}{/if}</div>
		</header>
		<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
		<div
			class="inhalt"
			bind:this={inhalt}
			onpointerdowncapture={vor_der_eingabe}
			onfocusincapture={vor_der_eingabe}
			onbeforeinputcapture={vor_der_eingabe}
			use:eingabe
			use:feldnamen
			oninput={beruehren}
			onchange={beruehren}
			onclick={geklickt}
			ontouchmove={rollt_selbst}
			onwheel={rollt_selbst}
			onsubmit={() => {
				// Dieselbe Meldung noch einmal ändert nichts am Inhalt.
				const f = inhalt?.querySelector('.blatt-fehler');
				if (f) ins_bild(f);
			}}
		>
			{@render children()}
		</div>
	</div>
</dialog>

{#if fragt}
	<Aktionsblatt
		offen={frage}
		abbrechen_text="Weiter bearbeiten"
		aktionen={[
			{
				text: 'Änderungen verwerfen',
				zerstoerend: true,
				tun: () => {
					frage = false;
					danach();
				}
			}
		]}
		onabbrechen={() => (frage = false)}
	/>
{/if}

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
		/* Neben dem Blatt scrollt nichts, auch nicht die Seite dahinter. Der Inhalt scrollt trotzdem, er hat seinen eigenen Bereich. Aufziehen mit zwei Fingern geht überall. */
		touch-action: pinch-zoom;
	}

	/* Der Grund ist ein eigenes Element: Er hellt mit dem Zug auf. */
	dialog::backdrop {
		background: transparent;
	}

	.grund {
		position: absolute;
		inset: 0;
		background: rgb(0 0 0 / 0.4);
		pointer-events: none;
		will-change: opacity;
	}

	.blatt {
		position: absolute;
		left: 0;
		right: 0;
		top: calc(var(--sicht-oben, 0px) + max(10px, env(safe-area-inset-top)));
		height: calc(var(--sicht-hoehe, 100dvh) - max(10px, env(safe-area-inset-top)));
		display: flex;
		flex-direction: column;
		border-radius: var(--radius-gross) var(--radius-gross) 0 0;
		overflow: hidden;
		container: formblatt / inline-size;
	}

	/* Eigene Ebene, damit unter dem Finger nichts neu gezeichnet wird. In der Mitte nur solange gezogen wird: Dort steht das Blatt auf halben Pixeln, und die Schrift würde weich. */
	.blatt:global(.zieht) {
		will-change: transform;
	}

	/* Ganz aufgezogen bleibt das Blatt deckend und randlos, wie im System. */
	.blatt:not(.glas) {
		background: var(--flaeche-tief);
		box-shadow: var(--schatten-schwebend);
	}

	/* Kleine Blätter schweben als Glas. materials.md: die
	   dickere Fassung, weil sie Text tragen. */
	.blatt.glas {
		--glas-grund: color-mix(in srgb, var(--flaeche-tief) 80%, transparent);
		--glas-unschaerfe: 28px;
		--glas-deckend: var(--flaeche-tief);
	}

	/* Über die Ruhelage hinaus gezogen, darf unten keine Lücke aufgehen. */
	@media (max-width: 767px) {
		.blatt {
			will-change: transform;
		}

		dialog:not(.klein) .blatt:global(.ueber) {
			box-shadow: 0 100px 0 0 var(--flaeche-tief);
		}
	}

	/* Am iPhone schwebt das kleine Blatt 8 px vom Rand, Ecke 38 px – wieder
	   konzentrisch zur Bildschirmecke wie die Tab-Kapsel. */
	@media (max-width: 767px) {
		dialog.klein .blatt {
			top: auto;
			left: max(var(--raum-2), env(safe-area-inset-left));
			right: max(var(--raum-2), env(safe-area-inset-right));
			bottom: calc(var(--sicht-unten, 0px) + var(--raum-2));
			height: auto;
			max-height: calc(var(--sicht-hoehe, 100dvh) - max(10px, env(safe-area-inset-top)) - var(--raum-2));
			border-radius: var(--radius-gross);
		}

		dialog.klein header {
			padding: var(--raum-3) var(--raum-3) var(--raum-1);
		}

		dialog.klein .inhalt {
			flex: 0 1 auto;
			padding-bottom: calc(var(--raum-5) + max(0px, env(safe-area-inset-bottom) - var(--raum-2)));
		}
	}

	header {
		position: relative;
		flex: none;
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: var(--raum-1);
		min-height: 56px;
		padding: var(--raum-3) var(--raum-3) var(--raum-1);
		padding-left: max(var(--raum-3), env(safe-area-inset-left));
		padding-right: max(var(--raum-3), env(safe-area-inset-right));
		touch-action: pinch-zoom;
		user-select: none;
		-webkit-user-select: none;
	}

	.griff {
		position: absolute;
		top: 5px;
		left: 50%;
		width: 36px;
		height: 5px;
		margin-left: -18px;
		border-radius: var(--radius-rund);
		background: var(--linie-stark);
	}

	h2 {
		font-size: var(--kopfzeile);
		font-weight: 600;
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 50vw;
	}

	/* Große Schrift oder ein sehr schmaler Schirm: Der Titel bekommt eine eigene Zeile. Sonst schöbe er „Sichern“ neben das Blatt. */
	@container formblatt (max-width: 19em) or (max-width: 340px) {
		header {
			grid-template-columns: 1fr auto;
			row-gap: 0;
		}

		h2 {
			grid-row: 2;
			grid-column: 1 / -1;
			max-width: none;
			padding: var(--raum-1) 0;
			white-space: normal;
		}

		.blatt header :global(.kopfknopf) {
			padding: 0 var(--raum-3);
			font-size: min(var(--koerper), 7.6cqi);
		}
	}

	/* Und die Zeilen darunter brechen um, statt das Feld auf nichts zu drücken. */
	@container formblatt (max-width: 14em) {
		.inhalt :global(.blatt-zeile:not(button)),
		.inhalt :global(.blatt-zeile > .zeiten) {
			flex-wrap: wrap;
			row-gap: var(--raum-1);
		}

		.inhalt :global(.blatt-zeile > .blatt-feld) {
			flex-basis: 8em;
		}

		.inhalt :global(.blatt-zeile select) {
			max-width: 100%;
		}
	}

	.links {
		justify-self: start;
	}

	.rechts {
		justify-self: end;
	}

	.inhalt {
		flex: 1;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		padding: var(--raum-2) var(--seitenrand) calc(var(--raum-7) + env(safe-area-inset-bottom));
		padding-left: max(var(--seitenrand), env(safe-area-inset-left));
		padding-right: max(var(--seitenrand), env(safe-area-inset-right));
	}

	/* Unterwegs rollt nichts, sonst käme es manchmal leer herein (lib/lauf.ts). */
	.blatt:global(.kommt) > .inhalt {
		overflow-y: hidden;
	}

	/* iPad und Mac: Formblatt in der Mitte. sheets.md › Mobile: "Prefer
	   using the page or form sheet presentation styles in an iPadOS app." */
	@media (min-width: 768px) {
		.blatt {
			/* Mittig über dem Inhalt, nicht über dem Fenster: Sonst ragt das
			   Blatt links in die feste Seitenleiste. */
			left: calc(50% + var(--seitenleiste-platz, 0px) / 2);
			top: calc(var(--sicht-oben, 0px) + var(--sicht-hoehe, 100%) / 2);
			width: min(40rem, calc(100% - var(--seitenleiste-platz, 0px) - 48px));
			height: min(54rem, calc(var(--sicht-hoehe, 100dvh) - var(--sicht-rand, 80px)));
			transform: translate(-50%, -50%);
			border-radius: var(--radius-gross);
		}

		dialog.breit .blatt {
			width: min(58rem, calc(100% - var(--seitenleiste-platz, 0px) - 64px));
		}

		dialog.klein .blatt {
			height: auto;
			max-height: calc(var(--sicht-hoehe, 100dvh) - var(--sicht-rand, 80px));
		}

		/* Mitten auf dem Schirm ist unten nichts freizuhalten: derselbe Abstand wie am iPhone. */
		dialog.klein .inhalt {
			padding-bottom: var(--raum-5);
		}

		.griff {
			display: none;
		}
	}

	/* Knöpfe im Kopf, für alle Blätter gleich, als Kapseln wie in
	   iOS 26: Abbrechen neutral, die Hauptaktion (`.fett`)
	   mit Akzent-Grund – pro Blatt nur eine farbige Aktion. color.md: „To
	   emphasize primary actions, apply color to the background rather
	   than to symbols or text.“ */
	.blatt :global(.kopfknopf) {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-4);
		background: var(--linse);
		border: none;
		border-radius: var(--radius-rund);
		color: var(--text);
		font-size: var(--koerper);
		font-weight: 500;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		white-space: nowrap;
	}

	/* Am schmalen iPhone (375 px) passt der Titel sonst nicht zwischen
	   die beiden Knöpfe. */
	@media (max-width: 385px) {
		.blatt :global(.kopfknopf) {
			padding: 0 var(--raum-3);
		}
	}

	.blatt :global(.kopfknopf.fett) {
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font-weight: 600;
	}

	/* `aria-disabled`, solange es sichert: Mit `disabled` verlöre der Knopf den Fokus, und VoiceOver begänne von vorn. */
	.blatt :global(.kopfknopf:is(:disabled, [aria-disabled='true'])),
	.blatt .rechts.ruht :global(.kopfknopf[type='submit']) {
		background: var(--ruhend);
		color: var(--text-zweit);
		cursor: default;
	}

	.blatt :global(.kopfknopf:active:not(:disabled, [aria-disabled='true'])) {
		opacity: 0.6;
	}

	/* Zieht der Finger das Blatt, meint er den Knopf nicht mehr, auf dem er aufsetzte. */
	.blatt:global(.zieht .kopfknopf:active) {
		opacity: 1;
	}

	/*
	 * Gruppierte Zeilen im Blatt wie in den iOS-Einstellungen.
	 * Bezeichnung links, Wert rechts.
	 */
	.blatt :global(.blatt-karte) {
		background: var(--flaeche);
		border-radius: var(--radius);
		overflow: hidden;
	}

	.blatt :global(.blatt-karte + .blatt-karte),
	.blatt :global(.blatt-fussnote + .blatt-karte) {
		margin-top: var(--raum-5);
	}

	.blatt :global(.blatt-zeile) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--raum-4);
		min-height: var(--zeile);
		padding: var(--raum-2) var(--raum-4);
		font-size: var(--koerper);
		color: var(--text);
	}

	.blatt :global(.blatt-feld) {
		flex: 1;
		min-width: 0;
		border: none;
		background: none;
		color: var(--text);
		font: inherit;
		/* Darunter zoomt Safari beim Antippen hinein und bleibt so. */
		font-size: max(16px, 1em);
		text-align: right;
	}

	.blatt :global(.blatt-feld.links) {
		text-align: left;
	}

	.blatt :global(.blatt-feld:focus) {
		outline: none;
	}

	.blatt :global(.blatt-zeile select),
	.blatt :global(.blatt-zeile input[type='date']) {
		border: none;
		background: none;
		color: var(--akzent);
		font: inherit;
		font-size: max(16px, 1em);
		text-align: right;
		min-width: 0;
	}

	.blatt :global(.blatt-knopfzeile) {
		width: 100%;
		background: none;
		border: none;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	/* Für sich allein. Zusammen mit `.blatt-zeile` bleibt sie eine Zeile mit Wert rechts. */
	.blatt :global(.blatt-knopfzeile:where(:not(.blatt-zeile))) {
		display: block;
		min-height: var(--zeile);
		padding: var(--raum-2) var(--raum-4);
		color: var(--akzent);
	}

	.blatt :global(.blatt-knopfzeile:active) {
		background: var(--flaeche-gedrueckt);
	}

	/* Trennlinie wie in den Listen der Seiten: links unter dem Text, rechts 16 px vor
	   dem Rand. Unter der gedrückten Zeile verschwindet sie. */
	.blatt :global(.blatt-karte > *) {
		position: relative;
	}

	.blatt :global(.blatt-karte:not(.raster) > * + *::before) {
		content: '';
		position: absolute;
		top: 0;
		right: var(--raum-4);
		left: var(--trenner-links, var(--raum-4));
		border-top: 0.5px solid var(--linie);
	}

	.blatt :global(.blatt-karte:not(.raster) > :is(a, button):active) {
		background: var(--flaeche-gedrueckt);
	}

	.blatt :global(.blatt-karte > :is(a, button):active::before),
	.blatt :global(.blatt-karte > :is(a, button):active + *::before) {
		border-color: transparent;
	}

	.blatt :global(.blatt-rot) {
		color: var(--schwere-kritisch);
	}

	.blatt :global(.blatt-fussnote) {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		padding: var(--raum-2) var(--raum-4) 0;
		overflow-wrap: anywhere;
	}

	/* Was der Server am Blatt auszusetzen hat, steht an derselben Stelle – in Rot. */
	.blatt :global(.blatt-fussnote.blatt-fehler) {
		color: var(--schwere-kritisch);
	}

	/* Dunkel liegt die Seite auf Schwarz, und `--flaeche-tief` ist dort
	   ebenfalls Schwarz: Das Blatt hätte keine Oberkante, am iPad wäre es
	   ein schwarzes Rechteck ohne Rand. Es liegt deshalb eine Stufe höher,
	   die Karten darin noch eine. */
	@media (prefers-color-scheme: dark) {
		.blatt {
			--flaeche-tief: #1c1c1e;
			--flaeche: #2c2c2e;
			--flaeche-hoch: #3a3a3c;
			--flaeche-gedrueckt: #48484a;
			--linie: #48484a;
		}
		.grund {
			background: rgb(0 0 0 / 0.6);
		}
	}
</style>
