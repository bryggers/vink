/**
 * Verschluckt iOS den Tipp auf eine Mitteilung, bietet Vink sie selbst an.
 *
 * Meist braucht das niemand: Die Mitteilung nennt ihr Ziel, und iOS öffnet
 * es (`navigate` im Service Worker). Lag Vink aber stundenlang im
 * Hintergrund, holt iOS es manchmal nur nach vorn, und es steht da, wo man
 * zuletzt war (WebKit 268797). Eine angetippte Mitteilung liegt dann
 * trotzdem nicht mehr in der Mitteilungszentrale. Vink fragt deshalb den
 * Server, was seitdem kam, und sieht nach, was davon fehlt.
 *
 * Den Service Worker zu fragen, hilft nicht: Hat man die App über ihr
 * Symbol geöffnet, teilt sie auf iOS mit ihm keinen Speicher (nachgemessen
 * mit iOS 27.3).
 *
 * Angetippt und weggewischt sieht gleich aus. Darum springt Vink nicht von
 * selbst, es fragt unten nach.
 */
import { hinweis_zeigen } from './hinweis.svelte';

/** Eine verschickte Mitteilung, wie `/push/zuletzt` sie nennt, das Neueste zuerst. */
export type Gemeldet = { nr: string; pfad: string; titel: string };

/** Öffnet iOS die Seite selbst, ist diese hier bis dahin weg. */
const GEDULD_MS = 900;

/** Aus einem Effekt. Nur in der App vom Home-Bildschirm von iPhone und iPad, woanders kommt der Tipp an. */
export function nach_tipp_sehen(oeffnen: (pfad: string) => unknown): () => void {
	const vom_home_bildschirm = (navigator as { standalone?: boolean }).standalone === true && navigator.maxTouchPoints > 1;
	if (!vom_home_bildschirm || !('serviceWorker' in navigator)) return () => {};
	let gegangen = 0;
	let uhr: ReturnType<typeof setTimeout> | undefined;

	async function nachsehen(seit_ms: number) {
		const dienst = await navigator.serviceWorker.getRegistration();
		const endpunkt = (await dienst?.pushManager.getSubscription())?.endpoint;
		if (!dienst || !endpunkt) return;
		const r = await fetch('/push/zuletzt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpunkt, seit_ms }) });
		if (!r.ok) return;
		const alle = (await r.json()) as Gemeldet[];
		if (!alle.length) return;
		const da = new Set((await dienst.getNotifications()).map((n) => (n.data as { nr?: string } | null)?.nr));
		const m = alle.find((x) => !da.has(x.nr));
		if (!m || document.visibilityState !== 'visible' || m.pfad === location.pathname + location.search) return;
		hinweis_zeigen({ text: `Zuletzt gemeldet: ${m.titel}`, ansehen: () => void oeffnen(m.pfad) });
	}

	const sicht = () => {
		clearTimeout(uhr);
		if (document.visibilityState === 'hidden') gegangen = Date.now();
		else if (gegangen) {
			const seit = Date.now() - gegangen;
			gegangen = 0;
			// Ohne Netz bleibt es dabei: Das Angebot fehlt, sonst nichts.
			uhr = setTimeout(() => void nachsehen(seit + GEDULD_MS).catch(() => undefined), GEDULD_MS);
		}
	};
	document.addEventListener('visibilitychange', sicht);
	return () => {
		clearTimeout(uhr);
		document.removeEventListener('visibilitychange', sicht);
	};
}
