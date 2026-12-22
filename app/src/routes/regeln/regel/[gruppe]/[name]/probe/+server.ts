/**
 * „Schwelle ausprobieren“ als JSON:
 * `GET …/probe?schwelle=<Wert im Ausdruck>` → Alarme der letzten sieben
 * Tage mit heutiger und neuer Schwelle. Fehler als `{ fehler }` mit Status.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { regel_aus_pfad } from '#lib/regeln';
import { EingabeFehler } from '#lib/server/fehler';
import { regelwerk_wenn_da } from '#lib/server/regeln';
import { probieren } from '#lib/server/schwelle';

export const GET: RequestHandler = async ({ params, url }) => {
	const schwelle = Number(url.searchParams.get('schwelle'));
	if (!url.searchParams.get('schwelle') || !Number.isFinite(schwelle)) return json({ fehler: 'Keine Zahl.' }, { status: 400 });
	const { name, nr } = regel_aus_pfad(params.name);
	const r = (await regelwerk_wenn_da()).regeln.find((x) => x.gruppe === params.gruppe && x.name === name && x.nr === nr);
	if (!r) return json({ fehler: 'Diese Regel gibt es nicht (mehr).' }, { status: 404 });
	try {
		return json(await probieren(r, schwelle), { headers: { 'cache-control': 'private, max-age=60' } });
	} catch (f) {
		if (f instanceof EingabeFehler) return json({ fehler: f.message }, { status: f.status });
		console.warn('[probe]', r.name, f instanceof Error ? f.message : f);
		return json({ fehler: 'Die Messwerte kamen nicht rechtzeitig.' }, { status: 502 });
	}
};
