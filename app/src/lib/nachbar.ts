/**
 * Wer nebenan wohnt. Kvit, Pleje, Styr und Vink stehen meist unter Adressen, die gleich gebaut sind: `pleje.example.net`,
 * `vink.example.net`. Tauscht man in der eigenen den Namen, hat man die der anderen. So finden sie sich, und so weiß jede, von wo
 * eine andere anklopfen darf (lib/server/klopfen.ts). Rein und getestet (tests/nachbar.test.ts).
 *
 * Auf einem Rechner unterscheiden sich die Adressen oft nur im Port.
 */
export type App = 'kvit' | 'pleje' | 'styr' | 'vink';
export const NAMEN: Record<App, string> = { kvit: 'Kvit', pleje: 'Pleje', styr: 'Styr', vink: 'Vink' };

const PORT: Record<App, string> = { styr: '3000', pleje: '3100', vink: '3300', kvit: '3400' };

// Supervisor bildet den Hostnamen aus Repository-ID und App-Slug.
// Jede offizielle App hat ein eigenes Repository.
const HA: Record<App, string> = {
	styr: 'http://caed59fb-styr:3000',
	pleje: 'http://58ade7f9-pleje:3000',
	vink: 'http://fd31855b-vink:3000',
	kvit: 'http://8a37b347-kvit:3000'
};

/** Endungen, die es nur im eigenen Netz gibt. Ein Name ohne Punkt gehört auch dazu. */
const IM_NETZ = /^(lan|local|localdomain|localhost|home|heimnetz|internal|intern|intranet|private|corp|test)$/;

/**
 * „https://pleje.example.net“ → „https://vink.example.net“. Auf demselben Rechner wechselt der Standardport.
 *
 * Der Nachbar soll denselben Leuten gehören. Deshalb zählt nur der ganze erste Teil des Namens, und dahinter muss noch eine Domain stehen:
 * `vink-mueller.duckdns.org` oder `vink.app` kann sich jeder holen. Ganz sicher ist auch das nicht, unter `pleje.duckdns.org` wohnt vielleicht
 * jemand Fremdes nebenan. Deshalb steht die Adresse immer dabei. Im eigenen Netz vergibt niemand Fremdes Namen, dort darf es auch
 * `mein-pleje` sein.
 */
function ziele(eigene: string, ich: App, wer: App): string[] {
	let u: URL;
	try {
		u = new URL(eigene);
	} catch {
		return [];
	}
	if (!/^https?:$/.test(u.protocol) || ich === wer) return [];
	if (u.origin === HA[ich]) return [HA[wer]];
	if (u.origin === `http://local-${ich}:3000`) return [`http://local-${wer}:3000`];
	const punkt = u.hostname.endsWith('.') ? '.' : '';
	const [erster, ...rest] = u.hostname.replace(/\.$/, '').split('.');
	const im_netz = !rest.length || (rest.length === 1 && IM_NETZ.test(rest[0]));
	const teile = im_netz && !erster.startsWith('xn--') ? erster.split('-') : [erster];
	const tauschbar = im_netz || rest.filter(Boolean).length > 1;
	// Bei „pleje-vink.lan“ oder „vink.lan:3100“ wäre der Rückweg mehrdeutig.
	if (tauschbar && teile.includes(wer)) return [];
	const name = tauschbar && teile.includes(ich);
	if (name) u.hostname = [teile.map((t) => t === ich ? wer : t).join('-'), ...rest].join('.') + punkt;
	// Eigene Docker-Netze nutzen oft verschiedene Namen und überall :3000.
	// Diesen Weg auch dann behalten, wenn 3000 zufällig der eigene Standard ist.
	const bisher = name ? [u.origin] : [];
	if (u.port !== PORT[ich]) return bisher;
	u.port = PORT[wer];
	return [u.origin, ...bisher];
}

export function nachbar(eigene: string, ich: App, wer: App): string | null {
	return ziele(eigene, ich, wer)[0] ?? null;
}

/** Nur Adressen aus der eigenen Konfiguration, nie ein Port aus der Anfrage. */
export const nachbarn = (eigene: string[], ich: App, wer: App): { eigene: string; dort: string }[] =>
	eigene.flatMap((a) => ziele(a, ich, wer).map((dort) => ({ eigene: a, dort })));

/** So lange gilt ein Schlüssel vom Anklopfen (lib/server/klopfen.ts). */
export const KLOPFEN_MS = 300_000;

/** Zweistellig und nie mit einer Null vorn: Sie steht groß auf zwei Bildschirmen, und jemand vergleicht sie. */
export const ist_zahl = (w: unknown): w is string => typeof w === 'string' && /^[1-9]\d$/.test(w);
