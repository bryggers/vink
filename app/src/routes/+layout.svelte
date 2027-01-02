<script lang="ts">
	/**
	 * Rahmen: vier Bereiche in einer Tab-Leiste (tab-bars.md) – Aktiv,
	 * Verlauf, Stumm, Regeln. Einstellungen hängen am
	 * Profilbild oben rechts der Seiten (am iPhone als Blatt), nicht als Tab.
	 *
	 * Am iPhone schwebt die Leiste als Kapsel über dem Inhalt (Glas). Ab
	 * 768 × 500 px steht eine feste Seitenleiste an der Kante:
	 * bis 1099 px schmal mit Symbol und kleinem Namen, darüber 240 px mit
	 * Namen, einklappbar (ctrl ⌘ S, Cookie `vink_seitenleiste`). Unten
	 * das Profil, das die Einstellungen als Seite öffnet.
	 *
	 * Damit es sich flüssig anfühlt:
	 * - Der Tab springt beim Tippen um, nicht erst, wenn der Server
	 *   geantwortet hat (`navigating.to`), und die Linse gleitet hin.
	 * - Daten laden schon beim Aufsetzen des Fingers (app.html), der Code
	 *   aller Bereiche gleich nach dem Start.
	 * - Ein Alarm schiebt sich von rechts herein, Zurück schiebt zurück
	 *   (lib/uebergang.ts).
	 * - Der gewählte Tab noch einmal: nach oben bzw. zurück an den Anfang.
	 * - Die Kapsel wird beim Runterscrollen kleiner (lib/kapsel.ts), der
	 *   Inhalt läuft unten weich aus.
	 *
	 * Live: Ein Ereigniskanal (`/live`, lib/leitung.ts) meldet neue Alarme,
	 * dann lädt die Seite ihre Daten still nach (lib/nachladen.ts). Im
	 * Hintergrund ruht das. Kommt die App wieder nach vorn, fragt sie zuerst
	 * nach, und so lange sagt nirgends etwas „Alles ruhig“.
	 * Dazu Ziehen zum Aktualisieren und Hinweise mit Rückgängig.
	 */
	import '../app.css';
	import { flushSync, onMount, untrack } from 'svelte';
	import { fly } from 'svelte/transition';
	import { navigating, page } from '$app/state';
	import { afterNavigate, beforeNavigate, goto, onNavigate, preloadCode } from '$app/navigation';
	import Symbol from '#lib/components/Symbol.svelte';
	import Aktualisieren from '#lib/components/Aktualisieren.svelte';
	import Hinweis from '#lib/components/Hinweis.svelte';
	import EinstellungenBlatt from '#lib/components/EinstellungenBlatt.svelte';
	import Klopft from '#lib/components/Klopft.svelte';
	import Plakette from '#lib/components/Plakette.svelte';
	import { nach_tipp_sehen } from '#lib/angetippt';
	import { aufgesetzt, doppelklick, gehalten } from '#lib/doppelklick';
	import { suchziel } from '#lib/eingabe';
	import { nicht_oeffnen } from '#lib/fallen';
	import { fokus_bewahren, NIE_AUF_KNOEPFE } from '#lib/fokus';
	import { nur_gemeintes } from '#lib/gemeint';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { kritisches_ansagen } from '#lib/lage_ansage.svelte';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { bereich_getippt, bewegung_zu_ende, laeuft, tipp_weiterreichen, uebergang } from '#lib/uebergang';
	import { verlasse, wieder_da, wo_war, zurueck_zur_liste } from '#lib/wo_war';
	import { ort as ort_von } from '#lib/ebenen';
	import { zeile_halten, zeile_loslassen } from '#lib/zeile';
	import { merken, verlassen } from '#lib/verlauf.svelte';
	import { abrufe_begleiten } from '#lib/nachladen';
	import { antwortet, keine_verbindung } from '#lib/netz';
	import { neue_fassung } from '#lib/neue_fassung';
	import { geht_los, seite_da, start_merken, wechsel_absichern } from '#lib/seitenwechsel';
	import { zeitpunkt } from '#lib/zeit';
	import { blaetter_zu, blatt_zuerst, ueber_den_einstellungen } from '#lib/zurueck';
	import { kapsel_gross, kapsel_rollen } from '#lib/kapsel';
	import { bestaetigt, erneut, gepusht, gewissheit, live, live_bleiben, zweifeln } from '#lib/live.svelte';
	import type { Symbolname } from '#lib/symbole';

	let { data, children } = $props();

	const TABS: { href: string; text: string; symbol: Symbolname }[] = [
		{ href: '/aktiv', text: 'Aktiv', symbol: 'aktiv' },
		{ href: '/verlauf', text: 'Verlauf', symbol: 'verlauf' },
		{ href: '/stumm', text: 'Stumm', symbol: 'stumm' },
		{ href: '/regeln', text: 'Regeln', symbol: 'regeln' }
	];

	const ohne_leiste = $derived(['/abgemeldet'].includes(page.url.pathname) || !data.benutzer);

	/** Zu welchem Tab gehört eine Adresse? Ein Alarm zu dem, von dem man kam. */
	function tab_von(url: { pathname: string; searchParams: { get(k: string): string | null } }): string | undefined {
		if (url.pathname.startsWith('/alarm/')) {
			const von = url.searchParams.get('von') ?? '/aktiv';
			return TABS.find((t) => von.startsWith(t.href))?.href ?? '/aktiv';
		}
		return TABS.find((t) => url.pathname.startsWith(t.href))?.href;
	}
	// Schon während des Ladens das Ziel zeigen: Der Finger soll sofort sehen,
	// dass der Tipp ankam.
	const aktiver_tab = $derived(tab_von(navigating.to?.url ?? page.url));
	const stelle = $derived(TABS.findIndex((t) => t.href === aktiver_tab));

	/*
	 * Seitenleiste ab 1100 px offen oder eingeklappt; das Gerät merkt es
	 * sich im Cookie, damit die Seite gleich richtig erscheint.
	 */
	let seitenleiste = $state<'auf' | 'zu'>(untrack(() => data.seitenleiste) === 'zu' ? 'zu' : 'auf');
	const breit = () => matchMedia('(min-width: 1100px) and (min-height: 500px)').matches;

	function seitenleiste_umschalten() {
		const neu = seitenleiste === 'auf' ? 'zu' : 'auf';
		const sicher = location.protocol === 'https:' ? '; secure' : '';
		document.cookie = `vink_seitenleiste=${neu}; path=/; max-age=31536000; samesite=lax${sicher}`;
		const doc = document as Document & { startViewTransition?: (f: () => void) => { ready: Promise<void>; finished: Promise<void> } };
		if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
			seitenleiste = neu;
			return;
		}
		const t = doc.startViewTransition(() => flushSync(() => (seitenleiste = neu)));
		// Schnell noch einmal umgeschaltet, bricht der erste Übergang ab. Das ist kein Fehler.
		for (const p of [t.ready, t.finished]) p.catch(() => undefined);
	}

	const in_einstellungen = $derived(page.url.pathname.startsWith('/einstellungen'));

	beforeNavigate((weg) => {
		if (!blatt_zuerst(weg)) neue_fassung(weg, antwortet);
	});
	beforeNavigate((weg) => {
		zeile_halten(weg);
		if (weg.from) verlasse(tab_von(weg.from.url), ort_von(weg.from.url) + weg.from.url.search);
	});
	/* Einen Augenblick später: Erst dann hört SvelteKit auf Verweise. */
	onMount(() => void setTimeout(() => window.nachholen?.()));
	onMount(() => {
		window.addEventListener('popstate', ueber_den_einstellungen, true);
		return () => window.removeEventListener('popstate', ueber_den_einstellungen, true);
	});

	onNavigate((nav) => {
		verlassen(!!page.state.einstellungen);
		return uebergang(nav);
	});
	afterNavigate((nav) => {
		zeile_loslassen(nav);
		const y = nav.to && wieder_da(ort_von(nav.to.url));
		if (y) window.scrollTo(0, y);
		const { from, to } = nav;
		merken(nav);
		if (to) seite_da(to.url);
		if (from?.url.pathname !== to?.url.pathname) void bewegung_zu_ende().then(() => (kapsel = kapsel_gross(window.scrollY)));
	});

	onMount(nur_gemeintes);
	// Geht die Zeile, auf der VoiceOver steht, bekommt die nächste den Fokus. Nie ein Knopf: Der nächste Doppeltipp schaltete sonst etwas anderes stumm.
	onMount(() => fokus_bewahren(NIE_AUF_KNOEPFE));

	/*
	 * Ist das Netz weg, steht nach dem Tipp da, was dort zuletzt stand, oder Vink bleibt, wo es ist.
	 * Entwarnen kann dann keine von beiden. Und sobald der Wechsel vorbei ist, fragt sie neu, auch ob die Leitung noch steht.
	 */
	onMount(() => {
		wechsel_absichern({
			erreichbar: antwortet,
			zweifel: zweifeln,
			von_vorhin: (um) => {
				hinweis_zeigen({ text: `Keine Verbindung – Stand: ${zeitpunkt(um)}.` });
				erneut();
			},
			geblieben: () => {
				keine_verbindung();
				void Promise.resolve(navigating.complete).catch(() => undefined).then(erneut);
			}
		});
		return start_merken(abrufe_begleiten());
	});
	$effect(() => {
		if (navigating.to) geht_los(navigating.to.url);
	});

	/** Der gewählte Tab noch einmal: aus der Tiefe an den Anfang, oben nach oben (tab-bars.md). */
	function tab_tippen(e: MouseEvent, ziel: string) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		bereich_getippt(ziel, aktiver_tab === ziel);
		if (aktiver_tab !== ziel) {
			// Dorthin, wo man in diesem Bereich zuletzt war.
			const s = wo_war(ziel);
			if (!s) return;
			e.preventDefault();
			zurueck_zur_liste(s.href);
			// Vielleicht gibt es sie inzwischen nicht mehr, dann an den Anfang des Bereichs.
			void goto(s.href).then(() => (page.error ? goto(ziel, { replace: true }) : window.scrollTo(0, s.y)));
			return;
		}
		e.preventDefault();
		if (page.url.pathname !== ziel) {
			void goto(ziel);
			return;
		}
		const ruhig = matchMedia('(prefers-reduced-motion: reduce)').matches;
		window.scrollTo({ top: 0, behavior: ruhig ? 'auto' : 'smooth' });
	}

	/* Die Kapsel schrumpft beim Runterscrollen und wächst beim Hochscrollen. */
	let kapsel = $state.raw(kapsel_gross(0));
	onMount(() => {
		const rollen = () => {
			// Beim Wechsel springt die Seite nach oben. Das hat niemand gerollt.
			if (laeuft()) return;
			const seite = document.documentElement;
			kapsel = kapsel_rollen(kapsel, window.scrollY, seite.scrollHeight - window.innerHeight);
		};
		window.addEventListener('scroll', rollen, { passive: true });
		return () => window.removeEventListener('scroll', rollen);
	});

	/*
	 * Wer angemeldet ist. Daran hängt, was nur mit Anmeldung geht, und nicht
	 * am ersten Zeichnen: Wer sich mit Passwort anmeldet, lädt die Seite
	 * nicht neu, und das Layout stand schon vorher.
	 */
	const ich = $derived(data.benutzer?.id ?? null);

	// Code der Bereiche gleich laden, dann wartet ein Tab nur noch auf Daten.
	$effect(() => {
		if (!ich) return;
		const leise = () => {
			for (const p of ['/aktiv', '/verlauf', '/stumm', '/regeln', '/alarm/[id]', '/einstellungen'] as const) void preloadCode(p).catch(() => {});
		};
		const ric = (window as Window & { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback;
		if (ric) ric(leise);
		else setTimeout(leise, 300);
	});

	/*
	 * WebKit-Startfehler: Beim Start der
	 * Home-Bildschirm-App sitzt die feste Kapsel erst nach dem ersten
	 * Scrollen richtig. Darum nach dem Start und nach jeder Rückkehr
	 * einmal unsichtbar um einen Pixel hin und zurück scrollen.
	 */
	onMount(() => {
		const anstossen = () =>
			requestAnimationFrame(() => {
				const y = window.scrollY;
				window.scrollTo(0, y + 1);
				window.scrollTo(0, y);
			});
		const sichtbar = () => document.visibilityState === 'visible' && anstossen();
		anstossen();
		const spaet = setTimeout(anstossen, 400);
		window.addEventListener('pageshow', anstossen);
		document.addEventListener('visibilitychange', sichtbar);
		return () => {
			clearTimeout(spaet);
			window.removeEventListener('pageshow', anstossen);
			document.removeEventListener('visibilitychange', sichtbar);
		};
	});

	/** Dorthin, wovon eine Mitteilung handelt. Was gerade offen ist, geht vorher zu. */
	const hingehen = async (ziel: string) => void ((await blaetter_zu()) && (await goto(ziel)));

	// Verschluckt iOS den Tipp auf eine Mitteilung, bietet Vink sie selbst an.
	$effect(() => {
		if (ich) return nach_tipp_sehen(hingehen);
	});

	/* Tipp auf eine Mitteilung, während Vink schon offen ist, oder es kam gerade eine an (service-worker.ts). */
	onMount(() => {
		if (!('serviceWorker' in navigator)) return;
		const nachricht = (e: MessageEvent) => {
			const d = e.data as { art?: string; pfad?: string; stand?: string } | null;
			if (d?.art === 'gemeldet') gepusht(d.stand);
			if (d?.art === 'oeffnen' && typeof d.pfad === 'string' && d.pfad.startsWith('/')) void hingehen(d.pfad);
		};
		navigator.serviceWorker.addEventListener('message', nachricht);
		return () => navigator.serviceWorker.removeEventListener('message', nachricht);
	});

	/*
	 * Am Mac und am iPad mit Tastatur: 1 bis 4 und ⌘1 bis ⌘4 wechseln die
	 * Bereiche, / springt in die Suche
	 * des Verlaufs, ⌘F in die Suche im Blatt oder auf der Seite (sonst
	 * bleibt es die Suche des Browsers). ctrl ⌘ S blendet die
	 * Seitenleiste ein und aus.
	 */
	function taste(e: KeyboardEvent) {
		// „/“ liegt auf einer deutschen Tastatur auf ⇧7.
		if (e.altKey || (e.shiftKey && e.key !== '/') || e.defaultPrevented || ohne_leiste) return;
		if (e.metaKey !== e.ctrlKey && e.key.toLowerCase() === 'f') {
			const feld = suchziel(!page.state.einstellungen);
			if (!feld) return;
			e.preventDefault();
			document.documentElement.classList.remove('zeiger');
			feld.focus();
			feld.select();
			return;
		}
		if (document.querySelector('dialog[open]') || page.state.einstellungen) return;
		if (e.metaKey && e.ctrlKey) {
			if (e.key.toLowerCase() === 's' && breit()) {
				e.preventDefault();
				seitenleiste_umschalten();
			}
			return;
		}
		if (e.metaKey || e.ctrlKey) {
			const i = ['1', '2', '3', '4'].indexOf(e.key);
			if (i >= 0) {
				e.preventDefault();
				void goto(TABS[i].href);
			}
			return;
		}
		const ziel = e.target as HTMLElement;
		if (ziel.closest('input, textarea, select, [contenteditable], dialog[open]') || page.state.einstellungen) return;
		const i = ['1', '2', '3', '4'].indexOf(e.key);
		if (i >= 0) {
			e.preventDefault();
			void goto(TABS[i].href);
		} else if (e.key === '/') {
			e.preventDefault();
			document.documentElement.classList.remove('zeiger');
			const suchen = () => document.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
			if (page.url.pathname === '/verlauf') suchen();
			else void goto('/verlauf').then(suchen);
		}
	}

	/*
	 * Das Band „Keine Live-Verbindung“ erst nach ein paar Sekunden: Kommt
	 * die App aus dem Hintergrund, baut sich die Verbindung neu auf, und
	 * das Band blitzte sonst jedes Mal kurz auf.
	 */
	let band = $state(false);
	$effect(() => {
		if (live.steht) {
			band = false;
			return;
		}
		const t = setTimeout(() => (band = true), 5000);
		return () => clearTimeout(t);
	});
	neues_ansagen(() => band && 'Keine Live-Verbindung.');

	live_bleiben(() => ich !== null, () => data.frische);
	const gewiss = $derived(gewissheit(data.frische));
	kritisches_ansagen(() => ({ wer: ich, frische: data.frische, kritische: data.kritische }));

	/** Was VoiceOver hinter „Aktiv“ liest. Keine Zahl hieße sonst: nichts los. Sehende lesen es am Band darüber. */
	const aktiv_dazu = $derived.by(() => {
		const { laut, kritisch, gilt } = data.aktiv;
		if (laut) return `, ${laut} ${laut === 1 ? 'Alarm' : 'Alarme'}${kritisch ? `, ${kritisch === laut ? (laut > 1 ? 'alle ' : '') : `${kritisch} `}kritisch` : ''}`;
		return gewiss === 'unbekannt' || !gilt ? ', Stand unbekannt' : '';
	});

	// Die Zahl am App-Symbol stimmt auch nach dem Öffnen (Badging API,
	// iOS ab 16.4 nur in der installierten Fassung). Eine Mitteilung hat sie
	// vielleicht eben erst hochgesetzt: Ein Stand von vorhin nimmt sie nicht weg,
	// auch nicht das HTML, mit dem die App aufging, und nicht einer, den
	// Alertmanager noch nicht bestätigt hat.
	const fest = $derived(gewiss === 'sicher' && bestaetigt(data.frische));
	$effect(() => {
		if (!ich || !fest || !data.aktiv.gilt) return;
		const n = data.aktiv.laut;
		const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
		if (n > 0) nav.setAppBadge?.(n).catch(() => undefined);
		else nav.clearAppBadge?.().catch(() => undefined);
	});
</script>

<svelte:window
	onkeydown={taste}
	onclickcapture={(e) => {
		doppelklick(e);
		if (!e.defaultPrevented) tipp_weiterreichen(e);
	}}
	ondragover={nicht_oeffnen}
	ondrop={nicht_oeffnen}
	onpointerdowncapture={(e) => {
		aufgesetzt(e);
		document.documentElement.classList.add('zeiger');
	}}
	onkeydowncapture={(e) => {
		gehalten(e);
		// Fokusrahmen nur für die Tastatur (app.css, `html.zeiger`).
		if (e.key === 'Tab' || e.key.startsWith('Arrow')) document.documentElement.classList.remove('zeiger');
	}}
/>

<div class="geruest" class:ohne-navigation={ohne_leiste} data-seitenleiste={seitenleiste}>
	<div class="inhalt">
		{@render children()}
		{#if data.benutzer}<Aktualisieren />{/if}
	</div>

	{#if data.benutzer}<Klopft gaeste={data.klopft} />{/if}
	{#if data.benutzer}<Hinweis />{/if}

	{#if !ohne_leiste}
		<!-- Weicher Rand unten hinter der Kapsel: Inhalt blendet aus, statt
		     hart an sie zu stoßen (scroll-views.md › Scroll edge effects). -->
		<!-- Drei Lagen nebeneinander, nicht ineinander: Sonst verlöre die Unschärfe beim Seitenwechsel ihren Hintergrund (app.css, „Bewegung“). -->
		<div class="rand-unten" aria-hidden="true"></div>
		<div class="rand-unten fein" aria-hidden="true"></div>
		<div class="rand-unten weich" aria-hidden="true"></div>
		{#if band}
			<p class="getrennt" transition:fly={{ y: 12, duration: 220 }}>
				<Symbol name="ohne-netz" groesse="1em" /> Keine Live-Verbindung
			</p>
		{/if}
		<!-- Im Dokument nach dem Inhalt: VoiceOver und Tab beginnen oben auf der Seite und nicht bei
		     der Leiste unten. Ab 768 px steht sie trotzdem links davon. -->
		<nav
			class="navigation glas"
			class:klein={kapsel.klein}
			class:ohne-linse={stelle < 0}
			style:--i={Math.max(stelle, 0)}
			aria-label="Bereiche"
		>
			<div class="kopf">
				<!-- Nur in der offenen Seitenleiste: der Name der App oben, wie
				     in Mail am iPad (sidebars.md). -->
				<p class="app-name" aria-hidden="true">Vink</p>
				<button
					type="button"
					class="umschalter"
					aria-label={seitenleiste === 'auf' ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}
					aria-expanded={seitenleiste === 'auf'}
					title={seitenleiste === 'auf' ? 'Seitenleiste ausblenden (ctrl ⌘ S)' : 'Seitenleiste einblenden (ctrl ⌘ S)'}
					onclick={seitenleiste_umschalten}
				>
					<Symbol name="seitenleiste" groesse="1.35em" />
				</button>
			</div>
			<div class="tabs">
				<!-- Die Linse gleitet hinter den gewählten Tab (tab-bars.md). -->
				<span class="linse" aria-hidden="true"></span>
				{#each TABS as t (t.href)}
					{@const gewaehlt = aktiver_tab === t.href}
					<!-- Vorgelesen wird erst der Name, dann die Zahl: Sie steht im Symbol, also davor. -->
					<a
						href={t.href}
						aria-current={gewaehlt ? 'page' : undefined}
						aria-label={t.href === '/aktiv' ? `${t.text}${aktiv_dazu}` : t.text}
						class:gewaehlt
						onclick={(e) => tab_tippen(e, t.href)}
					>
						<span class="symbol" aria-hidden="true">
							<Symbol name={t.symbol} gefuellt={gewaehlt} groesse="1.5em" />
							{#if t.href === '/aktiv' && data.aktiv.laut > 0}
								<span class="zahl" class:kritisch={data.aktiv.kritisch > 0}>{data.aktiv.laut}</span>
							{/if}
						</span>
						<span class="text" aria-hidden="true">{t.text}</span>
						{#if t.href === '/aktiv' && data.aktiv.laut > 0}
							<!-- In der Seitenleiste grau und rechtsbündig wie in Mail;
							     rote Plaketten gehören den Mitteilungen (sidebars.md). -->
							<span class="zahl-leise" aria-hidden="true">{data.aktiv.laut}</span>
						{/if}
					</a>
				{/each}
			</div>
			<!-- Ab 768 px das Profil unten; am iPhone steht es oben rechts auf der Seite. -->
			{#if data.benutzer}
				{@const vorname = data.benutzer.anzeigename.split(' ')[0]}
				<a
					class="profil"
					class:gewaehlt={in_einstellungen}
					href="/einstellungen"
					aria-label="Angemeldet als {data.benutzer.anzeigename}. Einstellungen"
					aria-current={in_einstellungen ? 'page' : undefined}
				>
					<Plakette anzeigename={data.benutzer.anzeigename} bildUrl={data.benutzer.bild ?? null} groesse={28} />
					<span class="text" aria-hidden="true">{vorname}<span class="nachname">{data.benutzer.anzeigename.slice(vorname.length)}</span></span>
				</a>
			{/if}
		</nav>
	{/if}

	{#if data.benutzer}<EinstellungenBlatt />{/if}
</div>

<style>
	.geruest {
		min-height: 100dvh;
		display: grid;
		/* Platz, den die Seitenleiste links belegt; Blätter, Hinweis und
		   Aktualisieren rechnen damit. */
		--seitenleiste-platz: 0px;
	}

	.inhalt {
		min-width: 0;
		/* Der Grund der Titelleiste reicht über die Spalte hinaus;
		   `clip` schneidet ihn am Rand ab, ohne einen eigenen
		   Scrollbereich zu öffnen, an dem `sticky` hängen bliebe. */
		overflow-x: clip;
	}

	.navigation a {
		position: relative;
		display: flex;
		align-items: center;
		color: var(--text);
		text-decoration: none;
		min-width: var(--treffflaeche);
		-webkit-tap-highlight-color: transparent;
		transition: color 0.2s ease;
	}

	.navigation a.gewaehlt {
		color: var(--akzent);
	}

	.tabs {
		position: relative;
	}

	/* Die Linse: neutral, gleitet mit leichtem Nachfedern zum neuen Tab. */
	.linse {
		position: absolute;
		pointer-events: none;
		border-radius: var(--radius-rund);
		background: var(--linse);
		transition:
			left 0.42s cubic-bezier(0.3, 1.45, 0.5, 1),
			opacity 0.2s ease;
	}

	.ohne-linse .linse {
		opacity: 0;
	}

	.kopf {
		display: contents;
	}

	.app-name,
	.umschalter,
	.zahl-leise,
	.navigation .profil {
		display: none;
	}

	.umschalter {
		place-items: center;
		flex: 0 0 auto;
		width: var(--treffflaeche);
		height: var(--treffflaeche);
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--text-zweit);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.umschalter:active {
		opacity: 0.6;
	}

	/* Beschriftung nur für VoiceOver, wo nur Symbole stehen (iPhone). */
	.navigation .text {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.symbol {
		position: relative;
		display: inline-flex;
		transition: transform 0.12s ease;
	}

	@media (prefers-reduced-motion: reduce) {
		.navigation,
		.linse {
			transition: none;
		}
	}

	/* ---------- Kompakt: Tab-Kapsel unten (iPhone, auch quer) ---------- */
	@media (max-width: 767.98px), (max-height: 499.98px) {
		.navigation {
			position: fixed;
			z-index: 20;
			/* Mit Rändern in die Mitte, nicht mit `transform`: Auf einem iPhone wirkte das einmal doppelt, und die halbe Leiste lag neben dem Schirm. */
			left: 0;
			right: 0;
			margin-inline: auto;
			bottom: var(--kapsel-unten);
			height: var(--kapsel-hoehe);
			width: min(calc(100vw - 2 * var(--seitenrand)), 360px);
			padding: 4px;
			border-radius: var(--radius-rund);
			box-sizing: border-box;
			transform-origin: 50% 100%;
			transition: transform 0.28s cubic-bezier(0.3, 0.9, 0.4, 1);
		}

		/* Beim Runterscrollen kleiner, als Ganzes skaliert. */
		.navigation.klein {
			transform: scale(0.84);
		}

		@media (prefers-reduced-motion: reduce) {
			.navigation.klein {
				transform: none;
			}
		}

		.tabs {
			display: grid;
			grid-template-columns: repeat(4, 1fr);
			height: 100%;
		}

		.linse {
			top: 0;
			bottom: 0;
			left: calc(var(--i) * 100% / 4);
			width: 25%;
		}

		.tabs a {
			flex-direction: column;
			justify-content: center;
			gap: 1px;
			border-radius: var(--radius-rund);
		}

		/* Trefffläche über die ganze Höhe der Kapsel, auch wenn sie klein ist. */
		.tabs a::before {
			content: '';
			position: absolute;
			inset: -4px 0;
		}

		.tabs a:focus-visible {
			outline-offset: -2px;
		}

		@media (prefers-reduced-motion: no-preference) {
			.tabs a:active .symbol {
				transform: scale(0.9);
			}
		}

		/* Ohne Wort größer (rund 26 px). */
		.symbol {
			font-size: 17px;
		}

		.zahl {
			position: absolute;
			top: -4px;
			left: calc(100% - 8px);
			min-width: 18px;
			height: 18px;
			padding: 0 5px;
			box-sizing: border-box;
			border-radius: 9px;
			background: var(--schwere-warnung);
			color: #fff;
			font-size: 12px;
			font-weight: 600;
			line-height: 18px;
			text-align: center;
		}

		.zahl.kritisch {
			background: var(--schwere-kritisch);
		}

		.rand-unten {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			height: calc(var(--kapsel-unten) + var(--kapsel-hoehe) + 3rem);
			z-index: 19;
			pointer-events: none;
		}

		.rand-unten:not(.fein, .weich) {
			background: linear-gradient(
				to top,
				color-mix(in srgb, var(--flaeche-tief) 70%, transparent) 20%,
				transparent 85%
			);
		}

		.rand-unten.fein {
			-webkit-backdrop-filter: blur(3px);
			backdrop-filter: blur(3px);
			-webkit-mask-image: var(--rand-fein);
			mask-image: var(--rand-fein);
		}

		.rand-unten.weich {
			-webkit-backdrop-filter: blur(12px);
			backdrop-filter: blur(12px);
			-webkit-mask-image: var(--rand-weich);
			mask-image: var(--rand-weich);
		}

		.getrennt {
			bottom: calc(var(--kapsel-unten) + var(--kapsel-hoehe) + var(--raum-2));
		}
	}

	@media (prefers-color-scheme: dark) {
		.zahl {
			color: #1c1c1e;
		}
	}

	@media (hover: hover) and (pointer: fine) {
		.tabs a:not(.gewaehlt):hover {
			color: var(--akzent);
		}
	}

	/* ---------- Weit: feste Seitenleiste (iPad, Mac) ---------- */
	/* Deckend und ohne Glas: Hinter ihr läuft
	   nichts durch. Bis 1099 px schmal (Symbol, kleiner Name, Zahl), darüber
	   oder eingeklappt 240 px mit Namen. */
	@media (min-width: 768px) and (min-height: 500px) {
		.geruest:not(.ohne-navigation) {
			--seitenleiste-platz: calc(84px + env(safe-area-inset-left));
			grid-template-columns: var(--seitenleiste-platz) minmax(0, 1fr);
		}

		/* Die Leiste steht fest und belegt keine Spalte. Ohne das rutschte der Inhalt unter sie. */
		.geruest:not(.ohne-navigation) > .inhalt {
			grid-area: 1 / 2;
		}

		.navigation {
			/* Fest, nicht `sticky`: Im Bild eines Seitenwechsels fehlte ihr sonst oben so viel, wie die Seite gerollt ist. */
			position: fixed;
			top: 0;
			left: 0;
			width: var(--seitenleiste-platz);
			box-sizing: border-box;
			display: flex;
			flex-direction: column;
			height: 100dvh;
			overflow-y: auto;
			padding: max(var(--raum-4), env(safe-area-inset-top)) var(--raum-2) var(--raum-4);
			padding-left: calc(var(--raum-2) + env(safe-area-inset-left));
			background: var(--seitengrund);
			border-right: 0.5px solid var(--linie);
			border-radius: 0;
			box-shadow: none;
		}

		/* `.glas` bringt Lichtkante und Schatten mit; hier nicht. */
		.navigation::before,
		.navigation::after {
			display: none;
		}

		.linse,
		.zahl,
		.rand-unten {
			display: none;
		}

		.tabs {
			display: flex;
			flex-direction: column;
			gap: var(--raum-2);
		}

		.navigation a {
			flex-direction: column;
			justify-content: center;
			gap: 3px;
			min-height: 58px;
			border-radius: var(--radius);
			color: var(--text-zweit);
		}

		/* Schmal trägt nur das Symbol die Farbe, in einer flachen Kapsel;
		   der Name steht darunter im Akzent. */
		.tabs a :global(svg) {
			box-sizing: content-box;
			padding: 3px 15px;
			border-radius: var(--radius-rund);
		}

		.navigation a.gewaehlt {
			color: var(--akzent);
		}

		.tabs a.gewaehlt :global(svg) {
			background: var(--akzent-voll);
			color: var(--text-auf-voll);
		}

		.symbol {
			font-size: 15px;
		}

		.navigation .text {
			position: static;
			width: auto;
			height: auto;
			overflow: visible;
			clip-path: none;
			font-size: 0.6875rem;
			font-weight: 500;
		}

		.navigation a.gewaehlt .text {
			font-weight: 650;
		}

		/* Schmal: die Zahl klein an der Ecke des Symbols, auf dem Grund der Leiste. An der Kapsel des gewählten Bereichs spart er sie aus, sonst stünde Grau auf der Farbe. */
		.zahl-leise {
			display: block;
			position: absolute;
			top: -2px;
			left: calc(50% + 13px);
			box-sizing: border-box;
			min-width: 17px;
			padding-inline: 3px;
			border-radius: var(--radius-rund);
			background: var(--seitengrund);
			color: var(--text-zweit);
			font-size: 0.6875rem;
			font-weight: 600;
			line-height: 17px;
			text-align: center;
			font-variant-numeric: tabular-nums;
		}

		/* Das Profil sitzt unten (sidebars.md: dort nichts Wichtiges; die
		   Einstellungen braucht man selten). */
		.navigation .profil {
			display: flex;
			flex: 0 0 auto;
			margin-top: auto;
		}

		.navigation .profil .text {
			max-width: 100%;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		/* Schmal ist nur für den Vornamen Platz. */
		.nachname {
			display: none;
		}

		/* Das Bild bekommt statt der Kapsel einen Ring. */
		.navigation .profil.gewaehlt > :global(:first-child) {
			border-radius: 50%;
			box-shadow:
				0 0 0 2px var(--seitengrund),
				0 0 0 4px var(--akzent-voll);
		}

		@media (hover: hover) and (pointer: fine) {
			.tabs a:not(.gewaehlt):hover {
				color: var(--text-zweit);
			}

			.tabs a:not(.gewaehlt):hover :global(svg) {
				background: var(--linse);
			}
		}

		.getrennt {
			left: calc(50% + var(--seitenleiste-platz) / 2);
			bottom: var(--raum-4);
		}
	}

	@media (min-width: 1100px) and (min-height: 500px) {
		.kopf {
			display: flex;
			align-items: center;
			justify-content: center;
			min-height: var(--treffflaeche);
			margin-bottom: var(--raum-2);
		}

		.umschalter {
			display: grid;
		}

		@media (hover: hover) and (pointer: fine) {
			.umschalter:hover {
				background: var(--linse);
			}
		}

		.geruest:not(.ohne-navigation):not([data-seitenleiste='zu']) {
			--seitenleiste-platz: calc(240px + env(safe-area-inset-left));
		}

		.geruest:not([data-seitenleiste='zu']) .navigation {
			padding-left: calc(var(--raum-3) + env(safe-area-inset-left));
			padding-right: var(--raum-3);
		}

		.geruest:not([data-seitenleiste='zu']) .kopf {
			justify-content: space-between;
			padding-left: var(--raum-3);
		}

		.geruest:not([data-seitenleiste='zu']) .app-name {
			display: block;
			margin: 0;
			font-size: var(--titel-1, 1.65em);
			font-weight: 700;
			letter-spacing: -0.01em;
			color: var(--text);
		}

		.geruest:not([data-seitenleiste='zu']) .tabs {
			gap: 2px;
		}

		.geruest:not([data-seitenleiste='zu']) .navigation a {
			flex-direction: row;
			justify-content: flex-start;
			gap: var(--raum-3);
			min-height: var(--treffflaeche);
			padding: var(--raum-2) var(--raum-3);
			border-radius: var(--radius-rund);
			color: var(--text);
		}

		/* Offen ist der Eintrag eine flache Zeile, da trägt sie die Farbe ganz. */
		.geruest:not([data-seitenleiste='zu']) .navigation a.gewaehlt {
			background: var(--akzent-voll);
			color: var(--text-auf-voll);
		}

		.geruest:not([data-seitenleiste='zu']) .tabs a :global(svg) {
			padding: 0;
			border-radius: 0;
			background: none;
		}

		.geruest:not([data-seitenleiste='zu']) .tabs a:not(.gewaehlt) :global(svg) {
			color: var(--text-zweit);
		}

		.geruest:not([data-seitenleiste='zu']) .navigation .profil.gewaehlt > :global(:first-child) {
			box-shadow: 0 0 0 1.5px var(--text-auf-voll);
		}

		.geruest:not([data-seitenleiste='zu']) .navigation .text {
			font-size: var(--koerper);
			font-weight: 500;
		}

		.geruest:not([data-seitenleiste='zu']) .nachname {
			display: inline;
		}

		.geruest:not([data-seitenleiste='zu']) .zahl-leise {
			position: static;
			min-width: 0;
			margin-left: auto;
			padding: 0;
			background: none;
			font-size: var(--unterzeile);
			font-weight: 400;
		}

		.geruest:not([data-seitenleiste='zu']) a.gewaehlt .zahl-leise {
			color: var(--text-auf-voll);
		}

		@media (hover: hover) and (pointer: fine) {
			.geruest:not([data-seitenleiste='zu']) .tabs a:not(.gewaehlt):hover,
			.geruest:not([data-seitenleiste='zu']) .profil:not(.gewaehlt):hover {
				background: var(--linse);
			}

			.geruest:not([data-seitenleiste='zu']) .tabs a:not(.gewaehlt):hover :global(svg) {
				background: none;
			}
		}
	}

	.getrennt {
		position: fixed;
		z-index: 19;
		left: 50%;
		transform: translateX(-50%);
		margin: 0;
		padding: var(--raum-1) var(--raum-3);
		border-radius: var(--radius-rund);
		background: var(--flaeche-hoch);
		box-shadow: var(--schatten-schwebend);
		font-size: var(--fussnote);
		color: var(--text-zweit);
		white-space: nowrap;
	}

	/* Ohne Transparenz: Die Linse bekommt einen Rand im Akzent, damit der
	   gewählte Tab nicht nur an der Farbe hängt. */
	@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
		.linse {
			box-shadow: inset 0 0 0 1.5px var(--akzent);
		}

		.rand-unten {
			display: none;
		}
	}
</style>
