/**
 * Lesen über die HTTP-API von Prometheus, die auch VictoriaMetrics,
 * Mimir und Thanos sprechen. Vink fragt nur, es schreibt nichts.
 */
import { json_abrufen } from './abruf';
import { regelwerk_wenn_da } from './regeln';
import { zugang, type Zugang } from './verbindungen';

/** Ohne eigene Verbindung taugt die Quelle der Regeln, wenn sie ein Prometheus ist (vmalert hat keine Messwerte). */
export async function messwerte_zugang(): Promise<Zugang | null> {
	const z = await zugang('messwerte');
	if (z) return z;
	const regeln = await zugang('regeln');
	return regeln && (await regelwerk_wenn_da()).art === 'prometheus' ? regeln : null;
}

export type Reihe = { metric: Record<string, string>; values: [number, string][] };

/** `query_range`. Ohne Verbindung eine leere Liste, bei Fehlern wirft es. */
export async function reihe(
	ausdruck: string,
	{ von, bis, schritt, ms = 8000 }: { von: number; bis: number; schritt: number; ms?: number }
): Promise<Reihe[]> {
	const z = await messwerte_zugang();
	if (!z) return [];
	const p = new URLSearchParams({ query: ausdruck, start: String(von), end: String(bis), step: `${schritt}s` });
	const j = await json_abrufen<{ data?: { result?: Reihe[] } }>(z, `/api/v1/query_range?${p}`, { ms });
	return j?.data?.result ?? [];
}
