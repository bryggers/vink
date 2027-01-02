/**
 * Was die offene Seite über sich selbst weiß: Steht die Leitung, ist Vink wach,
 * und darf es gerade „Alles ruhig“ sagen? Hier kommen die Leitung
 * (lib/leitung.ts) und das Nachladen (lib/nachladen.ts) zusammen.
 */
import { untrack } from 'svelte';
import { browser } from '$app/env';
import { beforeNavigate, invalidate, refreshAll } from '$app/navigation';
import { page } from '$app/state';
import { belegt as belegt_von, bestaetigt as bestaetigt_von, gewissheit as gewissheit_von, mit_zahlen, stand_lesen, type Frische, type Lage } from './frische';
import { leitung, type Leitung } from './leitung';
import { abrufe_begleiten, einsetzen, nachlader, still_laden, weiterzaehlen, type Nachlader } from './nachladen';

export const live = $state({
	/** Steht die Leitung zum Server? */
	steht: true,
	/** Im Hintergrund ruhen die Uhren (lib/uhr.svelte.ts). */
	wach: true,
	/** Wie oft Vink aufgewacht ist. Friert iOS die App sofort ein, erfährt sie beides erst danach, Einschlafen und Aufwachen im selben Moment. */
	geweckt: 0,
	/** Was Vink über das weiß, was es zeigt. */
	lage: { latte: { ab: 0, gemeldet: null }, geschont: [], ratlos: false, beantwortet: 0 } as Lage
});

/** Stimmt noch, was in diesen Daten steht? Nur `sicher` darf entwarnen. Bekannte Alarme zeigt die Seite immer. */
export const gewissheit = (f: Frische | undefined) => gewissheit_von(f, live.lage);
/**
 * Strenger, für das, was nur zu hören ist (lib/lage_ansage.svelte.ts): Steckt auch die letzte Meldung schon darin?
 * Auf dem Schirm darf „Alles ruhig“ noch stehen, bis die Antwort da ist, sonst flackerte es. Gesagt ist gesagt.
 */
export const belegt = (f: Frische | undefined) => belegt_von(mit_zahlen(f, live.lage), live.lage.latte);
/** Hat seit dem Öffnen schon jemand bestätigt, dass sie gelten? */
export const bestaetigt = (f: Frische | undefined) => bestaetigt_von(f, live.lage);
/** Stammen diese Daten noch von vor dem Aufwachen? */
export const von_vorhin = (f: Frische | undefined) => f !== undefined && f.gefragt < live.lage.latte.ab;

/** Länger darf eine vorgeladene Seite nicht gelegen haben, wenn sie entwarnt. */
const VORGELADEN_MS = 5000;

let strom: Leitung | undefined;
let lader: Nachlader | undefined;

/** Ein Wechsel kam nicht an: Was gleich dasteht, entwarnt nicht (lib/seitenwechsel.ts). Danach `erneut()`. */
export const zweifeln = () => lader?.zweifeln();

/** Der Service Worker bekam eine Mitteilung. Sie nennt, bei welcher Nummer Vink da stand. */
export const gepusht = (stand: unknown) => lader?.gepusht(stand_lesen(stand));

/** „Erneut versuchen“. */
export function erneut() {
	lader?.ungewiss();
	strom?.verbinden();
}

/** Aus dem Skript des Layouts: hält die Seite aktuell, solange jemand angemeldet ist. `rahmen`: die Frische der Daten im Layout. */
export function live_bleiben(angemeldet: () => boolean, rahmen: () => Frische | undefined) {
	if (browser) abrufe_begleiten();

	$effect(() => {
		if (!angemeldet()) return;
		return untrack(() => {
			const l = (lader = nachlader({
				gezeigt: () => [rahmen(), page.data.frische ?? rahmen()],
				laden: (signal, alles) => still_laden(page.url.pathname, signal, () => (alles ? refreshAll() : invalidate('app:alarme', true))),
				sagen(x) {
					live.lage = x;
				}
			}));
			const weg = einsetzen(l);
			const s = (strom = leitung({
				gemeldet: l.gemeldet,
				steht(ja) {
					live.steht = ja;
					l.leitung(ja);
				},
				ruht() {
					live.wach = false;
					l.ruhen();
				},
				wacht() {
					live.wach = true;
					live.geweckt++;
					l.aufwachen();
				}
			}));
			return () => {
				s.beenden();
				weg();
				strom = lader = undefined;
			};
		});
	});

	/*
	 * Setzt ein Finger auf oder kommt die Maus auf einen Verweis, lädt SvelteKit
	 * das Ziel vor und hebt die Antwort auf, bis jemand dorthin geht, ohne
	 * Verfallszeit. Zog er weg, bekäme sie der nächste Tipp, vielleicht eine Stunde
	 * später, samt „Alles ruhig“ von damals. Darum zählt beides hoch, und eine
	 * Seite muss so frisch sein wie das, was zu ihr führte. Liegt auch das schon
	 * eine Weile zurück, zählt der Wechsel selbst, etwa mit der Tastatur, beim
	 * Wischen vom Rand oder wenn die Maus lange auf dem Verweis lag.
	 */
	let erwartet = 0;
	let gezielt = { zahl: 0, um: -Infinity };
	const zielt = () => (gezielt = { zahl: weiterzaehlen(), um: performance.now() });
	$effect(() => {
		// Gleich danach lädt SvelteKit vor, diese Lauscher kommen vor ihm dran.
		const finger = () => void zielt();
		let auf: Element | null = null;
		const maus = (e: PointerEvent) => {
			if (e.pointerType !== 'mouse') return;
			const verweis = (e.target as Element | null)?.closest?.('a') ?? null;
			if (verweis && verweis !== auf) zielt();
			auf = verweis;
		};
		window.addEventListener('touchstart', finger, { capture: true, passive: true });
		window.addEventListener('pointerover', maus, { capture: true, passive: true });
		return () => {
			window.removeEventListener('touchstart', finger, { capture: true });
			window.removeEventListener('pointerover', maus, { capture: true });
		};
	});
	beforeNavigate(() => {
		if (performance.now() - gezielt.um > VORGELADEN_MS) zielt();
		erwartet = gezielt.zahl;
	});

	/* Vor dem Zeichnen: Fehlt der neuen Seite etwas, soll sie gar nicht erst entwarnen. Etwa weil der Alarm kam, während sie lud. */
	let hier = untrack(() => page.url.href);
	$effect.pre(() => {
		const f = page.data.frische;
		if (page.url.href === hier) return;
		hier = page.url.href;
		// Seiten ohne Alarme bringen keine eigene mit, dort steht die des Rahmens.
		if (f && f !== rahmen()) untrack(() => lader?.angekommen(f, erwartet));
	});
}
