/**
 * Die API von Alertmanager (v2): aktive Alarme lesen, Stummschaltungen
 * lesen, anlegen und aufheben.
 */
import type { Abgleicher } from '#lib/wartung';
import { AbrufFehler, json_abrufen, mit_geduld, schwieg_eben } from './abruf';
import { zugang } from './verbindungen';

export type AmAktiv = {
	fingerprint: string;
	labels: Record<string, string>;
	annotations: Record<string, string>;
	startsAt: string;
	endsAt: string;
	updatedAt: string;
	generatorURL?: string;
	status: { state: 'active' | 'suppressed' | 'unprocessed'; silencedBy: string[]; inhibitedBy: string[] };
};

export type Stummschaltung = {
	id: string;
	matchers: Abgleicher[];
	startsAt: string;
	endsAt: string;
	updatedAt: string;
	createdBy: string;
	comment: string;
	status: { state: 'active' | 'pending' | 'expired' };
};

export async function am_verbunden(): Promise<boolean> {
	return (await zugang('alertmanager')) !== null;
}

/** Antwortete er eben nicht, und hat er sich seitdem nicht gemeldet? */
export async function am_schweigt(): Promise<boolean> {
	const z = await zugang('alertmanager');
	return z !== null && schwieg_eben(z.url);
}

async function holen<T>(pfad: string, init?: { method: string; body?: string }, hoechstens?: number): Promise<T> {
	const z = await zugang('alertmanager');
	if (!z) throw new Error('Alertmanager ist nicht verbunden.');
	const fragen = (ms: number) => json_abrufen<T>(z, `/api/v2${pfad}`, { ...init, ms, headers: { 'content-type': 'application/json' } });
	if (hoechstens) return fragen(hoechstens);
	// Was etwas ändert, bekommt immer die volle Zeit: Sonst wäre es vielleicht geschehen, und Vink hielte es für gescheitert.
	return init ? fragen(8000) : mit_geduld(z.url, 8000, fragen);
}

/** Eine Liste, sonst ein Fehler: Aus „nichts verstanden“ darf nie „nichts los“ werden. */
async function liste_holen<T>(pfad: string, hoechstens?: number): Promise<T[]> {
	const l = await holen<T[]>(pfad, undefined, hoechstens);
	if (!Array.isArray(l)) throw new Error('Alertmanager antwortet ohne Liste.');
	return l;
}

/** Alle Alarme, die Alertmanager gerade kennt, auch stummgeschaltete. */
export const aktive_alarme = (hoechstens?: number) => liste_holen<AmAktiv>('/alerts?active=true&silenced=true&inhibited=true&unprocessed=true', hoechstens);

/** Wann er gestartet ist, so wie er es sagt; leer, wenn er es nicht sagt. */
export async function am_gestartet(): Promise<string> {
	const s = await holen<{ uptime?: unknown } | null | undefined>('/status', undefined, 3000).catch(() => null);
	return typeof s?.uptime === 'string' ? s.uptime : '';
}

/** Ablage für Stummschaltungen, solange Alertmanager verbunden ist (stummschaltungen.ts). */
export const am_ablage = {
	liste: (hoechstens?: number) => liste_holen<Stummschaltung>('/silences', hoechstens),
	eine: (id: string) => holen<Stummschaltung>(`/silence/${id}`),
	/** Mit `id` ändert Alertmanager die alte, notfalls als neue mit neuer Kennung. */
	sichern: async (s: { id?: string; matchers: Abgleicher[]; startsAt: string; endsAt: string; createdBy: string; comment: string }): Promise<string> => {
		const r = await holen<{ silenceID?: unknown } | null | undefined>('/silences', { method: 'POST', body: JSON.stringify(s) });
		if (typeof r?.silenceID !== 'string') throw new AbrufFehler('Alertmanager bestätigt ohne Kennung.', 200);
		return r.silenceID;
	},
	aufheben: async (id: string) => {
		await holen<void>(`/silence/${id}`, { method: 'DELETE' });
	}
};
