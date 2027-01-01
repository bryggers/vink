/**
 * Gemeinsames für `/api/v1/` (docs/api.md): Antworten und Fehler in einer
 * Form. Wer hinein darf, prüft hooks.server.ts.
 */
import { json, type RequestEvent } from '@sveltejs/kit';
import { ueberschrift, zeile } from '#lib/alarm';
import { absender_kennung, darf } from './api_schluessel';
import type { Alarm } from './db/schema';
import { EingabeFehler } from './fehler';
import { speicherbar } from './text';

/** Wickelt einen Handler ein: Ergebnis als JSON, EingabeFehler mit seinem Status. */
export const antworten =
	<E extends RequestEvent>(f: (e: E) => Promise<unknown>) =>
	async (e: E): Promise<Response> => {
		try {
			return json(await f(e), { headers: { 'cache-control': 'no-store' } });
		} catch (x) {
			if (x instanceof EingabeFehler) return json({ fehler: x.message }, { status: x.status });
			// Wirft der Server beim Lesen, wenn der Körper BODY_SIZE_LIMIT übersteigt.
			if ((x as { status?: unknown } | null)?.status === 413) return json({ fehler: 'Das ist zu viel auf einmal.' }, { status: 413 });
			console.error(`[api] ${e.request.method} ${e.url.pathname}:`, x);
			return json({ fehler: 'Das ging gerade nicht. Einzelheiten stehen im Log von Vink.' }, { status: 500 });
		}
	};

export async function koerper(request: Request): Promise<unknown> {
	const text = await request.text();
	try {
		return JSON.parse(text);
	} catch {
		throw new EingabeFehler('Bitte JSON senden.');
	}
}

/** Der Körper als Objekt; ein leerer zählt als `{}`. */
export async function objekt(request: Request): Promise<Record<string, unknown>> {
	const roh = await request.text();
	if (!roh.trim()) return {};
	try {
		const d: unknown = JSON.parse(roh);
		if (d && typeof d === 'object' && !Array.isArray(d)) return d as Record<string, unknown>;
	} catch {
		// unten
	}
	throw new EingabeFehler('Bitte ein JSON-Objekt senden.');
}

export function text_feld(wert: unknown, name: string, max = 300): string | null {
	if (wert === undefined || wert === null) return null;
	if (typeof wert !== 'string') throw new EingabeFehler(`„${name}“ bitte als Text.`);
	return speicherbar(wert.trim().slice(0, max)) || null;
}

export function ja_nein(wert: unknown, name: string): boolean | null {
	if (wert === undefined || wert === null) return null;
	if (typeof wert !== 'boolean') throw new EingabeFehler(`„${name}“ bitte als true oder false.`);
	return wert;
}

export function ganze_zahl(wert: unknown, name: string, min: number, max: number): number {
	const n = typeof wert === 'string' && /^\d+$/.test(wert) ? Number(wert) : wert;
	if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new EingabeFehler(`„${name}“ bitte zwischen ${min} und ${max}.`);
	return n;
}

/** Wer etwas stummschaltet: der Name des Schlüssels oder die angemeldete Person. */
export const wer = (e: RequestEvent) => e.locals.schluessel?.name ?? e.locals.benutzer?.benutzername ?? 'vink';

/** So sieht ein Alarm nach außen aus. */
export const alarm_json = (a: Alarm, e: RequestEvent) => ({
	id: a.id,
	schwere: a.schwere,
	zustand: a.zustand,
	stumm: a.unterdrueckt,
	beginn: a.beginn.toISOString(),
	ende: a.ende?.toISOString() ?? null,
	von_dir: Boolean(e.locals.schluessel) && a.absender === absender_kennung(e.locals.schluessel!.id),
	...(darf(e.locals.schluessel, 'details')
		? { name: a.name, titel: ueberschrift(a), text: zeile(a), labels: a.labels, link: `${e.url.origin}/alarm/${a.id}`, pfad: `/alarm/${a.id}` }
		: { name: '', titel: '', labels: {} })
});
