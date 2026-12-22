import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { bereiche_bilden, bereiche_fuer_wartung } from '#lib/bereiche';
import { LEISE_LABELS } from '#lib/alarm';
import { kritische_werte } from '#lib/schwere';
import { WARTUNG_DAUERN, WARTUNG_KOMMENTAR } from '#lib/stumm';
import {
	abgleicher_fuer,
	kommentar,
	kommentar_lesen,
	neue_kennung,
	ohne_kritisch,
	pruefen,
	umfang_lesen,
	umfang_text,
	type Umfeld
} from '#lib/wartung';
import { abgleichen, aktive } from '#lib/server/alarme';
import { eigene_bereiche } from '#lib/server/bereiche';
import { takt } from '#lib/server/eingang';
import { melden } from '#lib/server/live';
import { regelwerk_wenn_da } from '#lib/server/regeln';
import { aufheben, passt, stummschalten, stummschaltungen, verlaengern, wiederherstellen } from '#lib/server/stummschaltungen';

/** Was die Wartung über Regeln und Alarme wissen muss (lib/wartung.ts). */
async function umfeld_holen(schweren: string[]): Promise<Umfeld> {
	const werk = await regelwerk_wenn_da();
	return {
		bereiche: bereiche_bilden(await eigene_bereiche(), werk.regeln.map((r) => r.gruppe)),
		gruppen_label: werk.art === 'vmalert',
		regeln: werk.regeln.map((r) => ({ gruppe: r.gruppe, name: r.name })),
		kritisch: kritische_werte([...werk.regeln.map((r) => r.labels.severity), ...schweren])
	};
}

const schweren_von = (alarme: { labels: Record<string, string> }[]) => alarme.map((a) => a.labels.severity ?? '');

/** Danach stimmt „stumm“ überall, und was wieder laut ist, meldet sich. */
async function nachziehen() {
	await abgleichen();
	await takt();
	melden();
}

/** Eine oder mehrere Kennungen, durch Komma getrennt (eine geplante Wartung können mehrere Schaltungen sein). */
function kennungen(form: FormData): string[] {
	return String(form.get('id') ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.slice(0, 8);
}

export const load: PageServerLoad = async ({ depends }) => {
	depends('app:alarme');
	const feuernd = await aktive();
	const umfeld = await umfeld_holen(schweren_von(feuernd));
	const planung = {
		umfeld: { ...umfeld, bereiche: bereiche_fuer_wartung(umfeld.bereiche) },
		feuernd: feuernd.map((a) => ({ titel: a.annotationen.summary ?? a.name, labels: a.labels }))
	};
	let liste;
	try {
		liste = await stummschaltungen();
	} catch {
		return { erreichbar: false, schaltungen: [], planung, jetzt: new Date().toISOString() };
	}
	const offen = liste
		.filter((s) => s.status.state !== 'expired')
		.sort((x, y) => x.endsAt.localeCompare(y.endsAt));

	// Geplante Wartungen: alle Schaltungen mit derselben Kennung sind eine Zeile.
	const geplant = new Map<string, typeof offen>();
	const einzeln: typeof offen = [];
	for (const s of offen) {
		const k = kommentar_lesen(s.comment);
		if (k) geplant.set(k.kennung, [...(geplant.get(k.kennung) ?? []), s]);
		else einzeln.push(s);
	}

	const schaltungen = einzeln.map((s) => {
		const getroffen = feuernd.filter((a) => passt(s.matchers, a.labels));
		const name = s.matchers.find((m) => m.name === 'alertname' && !m.isRegex && m.isEqual !== false)?.value;
		const wartung = s.comment === WARTUNG_KOMMENTAR;
		return {
			id: s.id,
			ids: [s.id],
			zustand: s.status.state,
			beginn: s.startsAt,
			bis: s.endsAt,
			von: s.createdBy,
			kommentar: s.comment,
			// Überschrift wie in der Mitteilung, wenn ein feuernder Alarm sie kennt.
			titel: wartung ? 'Wartung' : (getroffen[0]?.annotationen.summary ?? name ?? 'Mehrere Alarme'),
			wartung,
			geplant: false,
			umfang: null as string | null,
			alle: s.matchers.length === 1 && Boolean(name),
			abgleicher: s.matchers
				.filter((m) => !LEISE_LABELS.has(m.name))
				.map((m) => ({
					name: m.name,
					wert: m.value,
					zeichen: `${m.isEqual === false ? '!' : ''}${m.isRegex ? '~' : '='}`
				})),
			trifft: getroffen.length
		};
	});
	for (const [, gruppe] of geplant) {
		const k = kommentar_lesen(gruppe[0].comment)!;
		const getroffen = feuernd.filter((a) => gruppe.some((s) => passt(s.matchers, a.labels)));
		schaltungen.push({
			id: gruppe[0].id,
			ids: gruppe.map((s) => s.id),
			zustand: gruppe.every((s) => s.status.state === 'pending') ? 'pending' : 'active',
			beginn: gruppe.map((s) => s.startsAt).sort()[0],
			bis: gruppe.map((s) => s.endsAt).sort().at(-1)!,
			von: gruppe[0].createdBy,
			kommentar: gruppe[0].comment,
			titel: k.anlass,
			wartung: false,
			geplant: true,
			umfang: umfang_text(umfang_lesen(gruppe.map((s) => s.matchers), umfeld)),
			alle: false,
			abgleicher: [],
			trifft: getroffen.length
		});
	}
	schaltungen.sort((x, y) => x.bis.localeCompare(y.bis));
	return { erreichbar: true, schaltungen, planung, jetzt: new Date().toISOString() };
};

export const actions: Actions = {
	/** Wartung mit Termin: eine oder mehrere Stummschaltungen mit Beginn in der Zukunft. */
	planen: async ({ request, locals }) => {
		const form = await request.formData();
		const anlass = String(form.get('anlass') ?? '').trim();
		const ab = new Date(String(form.get('ab') ?? ''));
		const bis_ = new Date(String(form.get('bis') ?? ''));
		const umfang = {
			alle: form.get('alle') === '1',
			bereiche: String(form.get('bereiche') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
			kritisch: form.get('kritisch') === '1'
		};
		const fehler = pruefen({ anlass, ab, bis: bis_, umfang });
		if (fehler) return fail(400, { fehler });
		const saetze = abgleicher_fuer(umfang, await umfeld_holen(schweren_von(await aktive())));
		if (saetze.length === 0) return fail(400, { fehler: 'Die Auswahl trifft keinen Alarm.' });
		const kennung = neue_kennung();
		const angelegt: string[] = [];
		try {
			for (const abgleicher of saetze) {
				angelegt.push(
					await stummschalten({
						abgleicher,
						ab: ab.getTime() > Date.now() ? ab : undefined,
						bis: bis_,
						von: locals.benutzer?.benutzername ?? 'vink',
						kommentar: kommentar(anlass, kennung)
					})
				);
			}
		} catch (f) {
			console.error('[stumm] Planung gescheitert:', f);
			// Halb angelegt ist schlimmer als gar nicht.
			await Promise.allSettled(angelegt.map((id) => aufheben(id)));
			return fail(502, { fehler: 'Alertmanager hat die Wartung nicht angenommen.' });
		}
		await nachziehen();
		return { ids: angelegt.join(','), ab: ab.toISOString(), bis: bis_.toISOString(), anlass };
	},
	/** Wartung: alles außer Kritischem für eine Weile stumm. */
	wartung: async ({ request, locals }) => {
		const wert = String((await request.formData()).get('dauer') ?? '');
		const d = WARTUNG_DAUERN.find((x) => x.wert === wert);
		if (!d) return fail(400, { fehler: 'Unbekannte Dauer.' });
		const ende = new Date(Date.now() + d.ms);
		try {
			const id = await stummschalten({
				abgleicher: [
					{ name: 'alertname', value: '.+', isRegex: true },
					ohne_kritisch((await umfeld_holen(schweren_von(await aktive()))).kritisch)
				],
				bis: ende,
				von: locals.benutzer?.benutzername ?? 'vink',
				kommentar: WARTUNG_KOMMENTAR
			});
			await nachziehen();
			return { id, bis: ende.toISOString() };
		} catch (f) {
			console.error('[stumm] Wartung gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Wartung nicht angenommen.' });
		}
	},
	aufheben: async ({ request }) => {
		const ids = kennungen(await request.formData());
		try {
			for (const id of ids) await aufheben(id);
		} catch (f) {
			console.error('[stumm] aufheben gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht aufgehoben.' });
		}
		await nachziehen();
		return { erledigt: true };
	},
	/** Wischen nach rechts: eine Stunde länger; im Kontextmenü auch 4 Stunden oder ein Tag. */
	verlaengern: async ({ request }) => {
		const form = await request.formData();
		const ids = kennungen(form);
		const ms = { '1h': 3600_000, '4h': 4 * 3600_000, '1d': 86400_000 }[String(form.get('um') ?? '1h')];
		if (!ms) return fail(400, { fehler: 'Unbekannte Dauer.' });
		try {
			const neu = [];
			for (const id of ids) neu.push(await verlaengern(id, ms));
			await nachziehen();
			const spaetestens = new Date(Math.max(...neu.map((r) => r.bis.getTime())));
			return { id: neu.map((r) => r.id).join(','), bis: spaetestens.toISOString() };
		} catch (f) {
			console.error('[stumm] verlängern gescheitert:', f);
			return fail(502, { fehler: 'Alertmanager hat die Stummschaltung nicht verlängert.' });
		}
	},
	/** Rückgängig nach dem Aufheben: dieselbe Schaltung bis zum alten Ende. */
	wiederherstellen: async ({ request }) => {
		const form = await request.formData();
		const ids = kennungen(form);
		const bis = new Date(String(form.get('bis') ?? ''));
		const ab_roh = form.get('ab');
		const ab = ab_roh ? new Date(String(ab_roh)) : undefined;
		try {
			for (const id of ids) await wiederherstellen(id, bis, ab);
		} catch (f) {
			console.error('[stumm] wiederherstellen gescheitert:', f);
			return fail(502, { fehler: 'Die Stummschaltung ließ sich nicht wiederherstellen.' });
		}
		await nachziehen();
		return { erledigt: true };
	}
};
