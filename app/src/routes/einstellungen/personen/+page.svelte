<script lang="ts">
	/**
	 * Personen und Einladungen. „Person einladen“ erzeugt einen Link, der
	 * sieben Tage und einmal gilt; er steht nur direkt nach dem Anlegen da
	 * (gespeichert ist sein Hash). Offene Einladungen lassen sich
	 * zurückziehen.
	 *
	 * Ein Tipp auf eine andere Person öffnet ein Aktionsblatt: ein Link zum
	 * neuen Passwort (nur lokale Konten, 24 Stunden) und „Entfernen“ mit
	 * eigener Rückfrage. Entfernte stehen darunter und lassen sich mit einem
	 * Tipp zurückholen.
	 */
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import Plakette from '#lib/components/Plakette.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { aktion } from '#lib/aktion';
	import { ansagen } from '#lib/ansage';
	import { einmal } from '#lib/einmal';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { aktualisieren, klaeren } from '#lib/nachladen';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { tag_name, zeitpunkt } from '#lib/zeit';
	import Kurz from '#lib/components/Kurz.svelte';

	let { data } = $props();

	type Person = (typeof data.personen)[number];
	type Link = { adresse: string; bis: string; fuer: string | null };
	let link = $state<Link | null>(null);
	let gewaehlt = $state<Person | null>(null);
	let entfernen = $state<Person | null>(null);
	let zurueckziehen = $state<{ id: string } | null>(null);

	/** Doppelt getippt, entstünde eine zweite Einladung, deren Link niemand kennt. */
	const je_sache = einmal();
	let unklar = $state(false);
	const senden = <T,>(was: string, felder: Record<string, string> = {}, sofort?: (daten: T) => void) => je_sache(`${was} ${felder.id ?? ''}`, () => abschicken<T>(was, felder, sofort));

	async function abschicken<T>(was: string, felder: Record<string, string>, sofort?: (daten: T) => void): Promise<T | null> {
		const r = await aktion<T>(`/einstellungen/personen?/${was}`, felder);
		if (r.ok) sofort?.(r.daten);
		else hinweis_zeigen({ text: r.fehler });
		// Kam keine Antwort, steht es vielleicht trotzdem schon in der Liste. Bis sie da ist, zählt kein zweiter Tipp.
		unklar = !r.ok && !!r.unklar;
		await (unklar ? klaeren() : aktualisieren());
		unklar = false;
		return r.ok ? r.daten : null;
	}

	/** Zu sehen ist es an der Liste, deshalb ist es nur zu hören. */
	async function aendern(was: 'zurueckholen' | 'entfernen' | 'widerrufen', id: string, satz: string) {
		if (await senden(was, { id })) ansagen(satz);
	}

	/** Einen Link gibt es nur dieses eine Mal. Er steht da, ehe die Liste nachkommt. */
	const einladen = () => senden<{ einladung: { adresse: string; bis: string } }>('einladen', {}, (r) => zeigen({ ...r.einladung, fuer: null }));
	const passwort_link = (p: Person) => senden<{ passwort_link: Link }>('passwort_link', { id: p.id }, (r) => zeigen(r.passwort_link));

	function zeigen(l: Link) {
		link = l;
		window.scrollTo({ top: 0 });
		ansagen(`${l.fuer ? `Der Link für ${l.fuer}` : 'Der Link zur Einladung'} steht oben, nur jetzt.`);
	}

	const kann_teilen = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
	async function weitergeben(l: Link) {
		if (kann_teilen) {
			try {
				await navigator.share({ title: l.fuer ? 'Neues Passwort für Vink' : 'Einladung zu Vink', url: l.adresse });
			} catch {
				// Abgebrochen: Die Adresse steht weiter da.
			}
			return;
		}
		try {
			await navigator.clipboard.writeText(l.adresse);
			hinweis_zeigen({ text: 'Link kopiert' });
		} catch {
			hinweis_zeigen({ text: 'Kopieren ging nicht.' });
		}
	}

	const blatt_aktionen = $derived(
		gewaehlt
			? [
					...(gewaehlt.passwort ? [{ text: 'Link zum neuen Passwort …', tun: () => mit(gewaehlt!, (p) => void passwort_link(p)) }] : []),
					{ text: 'Entfernen …', zerstoerend: true, tun: () => mit(gewaehlt!, (p) => (entfernen = p)) }
				]
			: []
	);
	function mit(p: Person, tun: (p: Person) => void) {
		gewaehlt = null;
		tun(p);
	}
</script>

<svelte:head><title>Personen – Vink</title></svelte:head>

<Seite titel="Personen" zurueck={{ href: '/einstellungen', text: 'Einstellungen' }}>
	{#if link}
		<section class="gruppe">
			<h2>{link.fuer ? `Link für ${link.fuer}` : 'Neue Einladung'}</h2>
			<ul class="liste">
				<li><p class="zeile mono">{link.adresse}</p></li>
				<li><button class="zeile knopf" type="button" onclick={() => void weitergeben(link!)}>{kann_teilen ? 'Teilen …' : 'Link kopieren'}</button></li>
			</ul>
			<p class="fuss" {...EIN_SATZ}>
				<Kurz text="Gilt einmal und bis {zeitpunkt(link.bis)}. " />{#if link.fuer}
					Wer ihn öffnet, setzt ein neues Passwort für {link.fuer}; danach ist {link.fuer} auf allen Geräten abgemeldet.
				{:else}
					Wer ihn öffnet, legt damit ein Konto an und bekommt dieselben Alarme wie du.
				{/if}
				Der Link erscheint nur jetzt.
			</p>
		</section>
	{/if}

	<section class="gruppe">
		<ul class="liste" style:--trenner-links="60px">
			{#each data.personen as p (p.id)}
				{#snippet inhalt()}
					<Plakette anzeigename={p.anzeigename} bildUrl={p.bildUrl} groesse={32} />
					<div class="inhalt">
						<div class="haupt">{p.anzeigename}{#if p.id === data.ich}<span class="leise">{' (du)'}</span>{/if}</div>
						<div class="neben">{p.art ? `${p.benutzername}\u00a0· ${p.art}` : p.benutzername}</div>
					</div>
				{/snippet}
				<li>
					{#if p.id === data.ich}
						<div class="zeile" {...EIN_SATZ}>{@render inhalt()}</div>
					{:else}
						<button type="button" class="zeile" onclick={() => (gewaehlt = p)}>
							{@render inhalt()}
							<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
						</button>
					{/if}
				</li>
			{/each}
			<li><button type="button" class="zeile knopf" aria-disabled={unklar} onclick={einladen}>Person einladen …</button></li>
		</ul>
		<p class="fuss">Alle sehen dieselben Alarme und dürfen stummschalten. Welche Mitteilungen kommen, stellt jede Person an ihrem Gerät ein.</p>
	</section>

	{#if data.einladungen.length > 0}
		<section class="gruppe">
			<h2>Offene Einladungen</h2>
			<ul class="liste">
				{#each data.einladungen as e (e.id)}
					<li>
						<div class="zeile">
							<div class="inhalt" {...EIN_SATZ}>
								<div class="haupt"><Kurz text="Gilt bis {zeitpunkt(e.bis)}" /></div>
								{#if e.von}<div class="neben">von {e.von}</div>{/if}
							</div>
							<button type="button" class="text-knopf rot" onclick={() => (zurueckziehen = e)}>Zurückziehen</button>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.entfernt.length > 0}
		<section class="gruppe">
			<h2>Entfernt</h2>
			<ul class="liste" style:--trenner-links="60px">
				{#each data.entfernt as p (p.id)}
					<li>
						<div class="zeile">
							<Plakette anzeigename={p.anzeigename} bildUrl={p.bildUrl} groesse={32} />
							<div class="inhalt" {...EIN_SATZ}>
								<div class="haupt leise">{p.anzeigename}</div>
								<div class="neben"><Kurz text="seit {tag_name(p.seit).toLowerCase() === 'heute' ? 'heute' : tag_name(p.seit)}" /></div>
							</div>
							<button type="button" class="text-knopf" aria-label="Zurückholen: {p.anzeigename}" onclick={() => void aendern('zurueckholen', p.id, `${p.anzeigename} ist wieder dabei.`)}>Zurückholen</button>
						</div>
					</li>
				{/each}
			</ul>
			<p class="fuss">Anmelden können sie sich erst wieder, wenn sie zurückgeholt oder eingeladen werden.</p>
		</section>
	{/if}
</Seite>

<Aktionsblatt offen={gewaehlt !== null} nachricht={gewaehlt?.anzeigename} aktionen={blatt_aktionen} onabbrechen={() => (gewaehlt = null)} />

<Aktionsblatt
	offen={entfernen !== null}
	nachricht={entfernen
		? `${entfernen.anzeigename} wird auf allen Geräten abgemeldet und bekommt keine Mitteilungen mehr.${entfernen.schluessel.length ? ` Diese Schlüssel hat ${entfernen.anzeigename} angelegt, sie gelten weiter: ${entfernen.schluessel.join(', ')}.` : ''}`
		: undefined}
	aktionen={entfernen
		? [
				{
					text: `${entfernen.anzeigename} entfernen`,
					zerstoerend: true,
					tun: () => {
						const p = entfernen!;
						entfernen = null;
						void aendern('entfernen', p.id, `${p.anzeigename} entfernt.`);
					}
				}
			]
		: []}
	onabbrechen={() => (entfernen = null)}
/>

<Aktionsblatt
	offen={zurueckziehen !== null}
	nachricht="Der Link funktioniert danach nicht mehr."
	aktionen={[
		{
			text: 'Einladung zurückziehen',
			zerstoerend: true,
			tun: () => {
				const e = zurueckziehen!;
				zurueckziehen = null;
				void aendern('widerrufen', e.id, 'Einladung zurückgezogen.');
			}
		}
	]}
	onabbrechen={() => (zurueckziehen = null)}
/>

<style>
	button.zeile {
		cursor: pointer;
	}

	.leise {
		color: var(--text-zweit) !important;
	}

	.mono {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: var(--unterzeile);
		word-break: break-all;
		user-select: all;
		-webkit-user-select: all;
	}

	.text-knopf {
		border: 0;
		background: none;
		color: var(--akzent);
		font-size: var(--unterzeile);
		min-height: var(--treffflaeche);
		padding: 0 var(--raum-1);
		cursor: pointer;
		flex: none;
	}

	.text-knopf.rot {
		color: var(--schwere-kritisch);
	}
</style>
