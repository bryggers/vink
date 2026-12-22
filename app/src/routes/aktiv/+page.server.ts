import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { abgleich_stand, abgleichen, aktive, einzeln, kuerzlich_behoben, ruhe } from '#lib/server/alarme';
import { am_verbunden } from '#lib/server/alertmanager';
import { alarm_stummschalten, aufheben, stummschaltungen } from '#lib/server/stummschaltungen';
import { melden } from '#lib/server/live';
import { geraete_zahl, push_bereit } from '#lib/server/push';
import { eigene_bereiche } from '#lib/server/bereiche';
import { takt } from '#lib/server/eingang';
import { batterie_zusaetze } from '#lib/server/pleje';
import { regelwerk_wenn_da } from '#lib/server/regeln';
import { schluessel_liste } from '#lib/server/api_schluessel';
import { ersatz_name, zugang } from '#lib/server/verbindungen';
import { EINGANG_SCHLUESSEL } from '$app/env/private';
import { bereiche_bilden } from '#lib/bereiche';
import { bis, WARTUNG_KOMMENTAR } from '#lib/stumm';
import { kommentar_lesen, umfang_lesen, umfang_text } from '#lib/wartung';

export const load: PageServerLoad = async ({ depends }) => {
	depends('app:alarme');
	const [alarme, geraete, r, behoben, stumm] = await Promise.all([
		aktive(),
		geraete_zahl(),
		ruhe(),
		kuerzlich_behoben(),
		stummschaltungen().catch(() => [])
	]);
	// Läuft eine Wartung (Stumm-Seite), sagt „Aktiv“ das oben an.
	const wartung = stumm
		.filter((s) => s.comment === WARTUNG_KOMMENTAR && s.status.state === 'active')
		.sort((x, y) => y.endsAt.localeCompare(x.endsAt))[0];
	// Geplante Wartung: läuft sie, ein Band wie oben; beginnt sie
	// in den nächsten 24 Stunden, ein Band vorher. Die Schaltungen einer
	// Planung (gleiche Kennung) zählen als eine.
	const geplant = new Map<string, typeof stumm>();
	for (const s of stumm) {
		const k = kommentar_lesen(s.comment);
		if (k && s.status.state !== 'expired') geplant.set(k.kennung, [...(geplant.get(k.kennung) ?? []), s]);
	}
	const werk = geplant.size ? await regelwerk_wenn_da() : null;
	const umfeld = werk ? { bereiche: bereiche_bilden(await eigene_bereiche(), werk.regeln.map((r) => r.gruppe)), regeln: werk.regeln } : { bereiche: [], regeln: [] };
	const in_24h = Date.now() + 86400_000;
	const planungen = [...geplant.values()].map((g) => ({
		anlass: kommentar_lesen(g[0].comment)!.anlass,
		ab: g.map((s) => s.startsAt).sort()[0],
		bis: g.map((s) => s.endsAt).sort().at(-1)!,
		laeuft: g.some((s) => s.status.state === 'active'),
		umfang: umfang_text(umfang_lesen(g.map((s) => s.matchers), umfeld))
	}));
	const geplant_laeuft = planungen.filter((p) => p.laeuft).sort((x, y) => y.bis.localeCompare(x.bis))[0] ?? null;
	const geplant_bald =
		planungen
			.filter((p) => !p.laeuft && new Date(p.ab).getTime() <= in_24h)
			.sort((x, y) => x.ab.localeCompare(y.ab))[0] ?? null;
	// Kommt überhaupt etwas an? Sonst zeigt „Aktiv“ die ersten Schritte.
	const verbunden = await am_verbunden();
	const eingerichtet =
		verbunden || Boolean(EINGANG_SCHLUESSEL) || alarme.length > 0 || r.aufzeichnung_seit !== null || (await schluessel_liste()).some((s) => s.bereich !== 'lesen');
	const ersatz = await zugang('ersatz');
	// Welche Zelle ein Gerät braucht, falls Pleje es weiß. Meist liegt das schon bereit, sonst steht die Seite trotzdem gleich.
	const zusaetze = await batterie_zusaetze(alarme, 300);
	return {
		eingerichtet,
		alertmanager: verbunden,
		ersatz: ersatz ? ersatz_name() : null,
		wartung: wartung ? { bis: wartung.endsAt } : null,
		geplant_laeuft,
		geplant_bald,
		behoben: behoben.map((a) => ({
			id: a.id,
			name: a.name,
			schwere: a.schwere,
			beginn: a.beginn.toISOString(),
			ende: a.ende?.toISOString() ?? null,
			labels: a.labels,
			annotationen: a.annotationen
		})),
		alarme: alarme.map((a, i) => ({
			id: a.id,
			name: a.name,
			zusatz: zusaetze[i],
			schwere: a.schwere,
			unterdrueckt: a.unterdrueckt,
			beginn: a.beginn.toISOString(),
			labels: a.labels,
			annotationen: a.annotationen
		})),
		ruhe: {
			ruhig_seit: r.ruhig_seit?.toISOString() ?? null,
			letzter_kritisch: r.letzter_kritisch?.toISOString() ?? null,
			aufzeichnung_seit: r.aufzeichnung_seit?.toISOString() ?? null
		},
		abgleich: abgleich_stand(),
		geraete,
		push_bereit: push_bereit(),
		jetzt: new Date().toISOString()
	};
};

export const actions: Actions = {
	/** Wischen oder Kontextmenü: einen Alarm (oder alle seiner Art) stummschalten, Vorgabe eine Stunde. */
	stumm: async ({ request, locals }) => {
		const form = await request.formData();
		const id = Number(form.get('id'));
		const a = Number.isInteger(id) && id > 0 ? await einzeln(id) : null;
		if (!a) return fail(404, { fehler: 'Diesen Alarm gibt es nicht (mehr).' });
		const ende = bis(String(form.get('dauer') ?? '1h'));
		if (!ende) return fail(400, { fehler: 'Unbekannte Dauer.' });
		let stumm_id: string;
		try {
			const umfang = form.get('umfang') === 'alle' ? 'alle' : 'dieser';
			stumm_id = await alarm_stummschalten(a, umfang, ende, locals.benutzer?.benutzername ?? 'vink');
		} catch (f) {
			console.error('[stumm] anlegen gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht angenommen.' });
		}
		await abgleichen();
		await takt();
		melden();
		return { stumm_id, bis: ende.toISOString() };
	},
	/** Rückgängig nach dem Wischen. */
	aufheben: async ({ request }) => {
		const id = String((await request.formData()).get('id') ?? '');
		try {
			await aufheben(id);
		} catch (f) {
			console.error('[stumm] aufheben gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht aufgehoben.' });
		}
		await abgleichen();
		await takt();
		melden();
		return { erledigt: true };
	}
};
