/**
 * Wer nebenan wohnt. Kvit, Pleje, Styr und Vink stehen meist unter Adressen, die gleich gebaut sind: `pleje.example.net`,
 * `vink.example.net`. Tauscht man in der eigenen den Namen, hat man die der anderen. So finden sie sich, und so weiß jede, von wo
 * eine andere anklopfen darf (lib/server/klopfen.ts). Rein und getestet (tests/nachbar.test.ts).
 *
 * Die Datei ist in allen vier Apps dieselbe.
 */
export type App = 'kvit' | 'pleje' | 'styr' | 'vink';
export const NAMEN: Record<App, string> = { kvit: 'Kvit', pleje: 'Pleje', styr: 'Styr', vink: 'Vink' };

/** Endungen, die es nur im eigenen Netz gibt. Ein Name ohne Punkt gehört auch dazu. */
const IM_NETZ = /^(lan|local|localdomain|localhost|home|heimnetz|internal|intern|intranet|private|corp|test)$/;

/**
 * „https://pleje.example.net“ → „https://vink.example.net“. `null`, wenn die App in ihrer Adresse nicht vorkommt, etwa bei einer IP.
 *
 * Der Nachbar soll denselben Leuten gehören. Deshalb zählt nur der ganze erste Teil des Namens, und dahinter muss noch eine Domain stehen:
 * `vink-mueller.duckdns.org` oder `vink.app` kann sich jeder holen. Ganz sicher ist auch das nicht, unter `pleje.duckdns.org` wohnt vielleicht
 * jemand Fremdes nebenan. Deshalb steht die Adresse immer dabei. Im eigenen Netz vergibt niemand Fremdes Namen, dort darf es auch
 * `mein-pleje` sein.
 */
export function nachbar(eigene: string, ich: App, wer: App): string | null {
	let u: URL;
	try {
		u = new URL(eigene);
	} catch {
		return null;
	}
	if (!/^https?:$/.test(u.protocol)) return null;
	const [erster, ...rest] = u.hostname.split('.');
	const im_netz = !rest.length || (rest.length === 1 && IM_NETZ.test(rest[0]));
	const getauscht = im_netz ? erster.split('-').map((t) => (t === ich ? wer : t)).join('-') : rest.filter(Boolean).length > 1 && erster === ich ? wer : erster;
	return getauscht === erster ? null : `${u.protocol}//${[getauscht, ...rest].join('.')}${u.port ? `:${u.port}` : ''}`;
}

/** Zu jeder eigenen Adresse die der anderen App. Beide gehören zusammen: Wer hier klopft, wird unter der eigenen zurückgerufen. */
export const nachbarn = (eigene: string[], ich: App, wer: App): { eigene: string; dort: string }[] =>
	eigene.flatMap((a) => {
		const dort = nachbar(a, ich, wer);
		return dort ? [{ eigene: a, dort }] : [];
	});

/** So lange gilt ein Schlüssel vom Anklopfen (lib/server/klopfen.ts). */
export const KLOPFEN_MS = 300_000;

/** Zweistellig und nie mit einer Null vorn: Sie steht groß auf zwei Bildschirmen, und jemand vergleicht sie. */
export const ist_zahl = (w: unknown): w is string => typeof w === 'string' && /^[1-9]\d$/.test(w);
