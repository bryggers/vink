import type { RequestHandler } from './$types';
import { verlangen } from '#lib/server/api_schluessel';
import { antworten, ganze_zahl, ja_nein, objekt, text_feld, wer } from '#lib/server/api_v1';
import { EingabeFehler } from '#lib/server/fehler';
import { wartung_beenden, wartung_beginnen } from '#lib/server/wartung';

const nicht_da = (f: unknown): never => {
	if (f instanceof EingabeFehler) throw f;
	console.error('[wartung] Alertmanager:', (f as Error).message);
	throw new EingabeFehler('Alertmanager ist gerade nicht erreichbar.', 503);
};

/** Ab jetzt alles stumm, außer Kritischem (docs/api.md, „Stummschalten“). */
export const POST: RequestHandler = antworten(async (e) => {
	verlangen(e.locals.schluessel, 'wartung');
	const d = await objekt(e.request);
	// Höchstens sieben Tage, wie auf der Stumm-Seite.
	const bis = new Date(Date.now() + ganze_zahl(d.minuten, 'minuten', 1, 10_080) * 60_000);
	const anlass = text_feld(d.anlass, 'anlass', 80);
	if (anlass?.includes(' · ')) throw new EingabeFehler('Der Anlass darf „ · “ nicht enthalten.');
	const kritisch = ja_nein(d.auch_kritisches, 'auch_kritisches') ?? false;
	if (kritisch) verlangen(e.locals.schluessel, 'kritisch');
	await wartung_beginnen({ bis, anlass, kritisch, von: wer(e) }).catch(nicht_da);
	return { bis: bis.toISOString() };
});

export const DELETE: RequestHandler = antworten(async ({ locals }) => {
	verlangen(locals.schluessel, 'wartung');
	return { beendet: await wartung_beenden().catch(nicht_da) };
});
