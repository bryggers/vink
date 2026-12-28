import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { bereiche_fuer_wartung } from '#lib/bereiche';
import { benannt, beschreibung, LEISE_LABELS, ohne_messwert, ueberschrift } from '#lib/alarm';
import { WARTUNG_DAUERN, WARTUNG_KOMMENTAR } from '#lib/stumm';
import {
	abgleicher_fuer,
	kommentar,
	kommentar_lesen,
	neue_kennung,
	pruefen,
	trifft_text,
	umfang_lesen,
	umfang_text
} from '#lib/wartung';
import { aktive, je_alarm_zuletzt } from '#lib/server/alarme';
import { gescheitert } from '#lib/server/fehler';
import { anzeigenamen } from '#lib/server/personen';
import { aufheben, bleibt_stumm, passt, stummschalten, stummschaltungen, Unklar } from '#lib/server/stummschaltungen';
import { aufheben_aus, nachziehen, umfeld_holen, verlaengern_aus, wartung_beginnen, wiederherstellen_aus, zuruecknehmen } from '#lib/server/wartung';

export const load: PageServerLoad = async ({ depends, locals: { frische } }) => {
	depends('app:alarme');
	const feuernd = await aktive();
	const umfeld = await umfeld_holen();
	const name_von = await anzeigenamen();
	const planung = {
		umfeld: { ...umfeld, bereiche: bereiche_fuer_wartung(umfeld.bereiche) },
		feuernd: feuernd.map((a) => ({ titel: a.annotationen.summary ?? a.name, labels: a.labels }))
	};
	let liste;
	try {
		liste = await stummschaltungen();
	} catch {
		return { frische, erreichbar: false, schaltungen: [], planung, jetzt: new Date().toISOString() };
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

	const treffer = (s: (typeof offen)[number], alarme: typeof feuernd) => alarme.filter((a) => passt(s.matchers, a.labels));
	const name_aus = (s: (typeof offen)[number]) => s.matchers.find((m) => m.name === 'alertname' && !m.isRegex && m.isEqual !== false)?.value;
	// Ist der Alarm vorbei, gilt die Schaltung noch weiter. Dann heißt sie, wie er zuletzt hieß.
	const vorbei = einzeln.filter((s) => treffer(s, feuernd).length === 0).flatMap((s) => name_aus(s) ?? []);
	const zuletzt = vorbei.length ? await je_alarm_zuletzt(vorbei) : [];
	const lage = new Map(
		einzeln.map((s) => {
			const getroffen = treffer(s, feuernd);
			const bekannt = getroffen.length || !name_aus(s) ? getroffen : treffer(s, zuletzt);
			// So entsteht sie an einem einzelnen Alarm: Sie nennt alle seine Labels. Nennt sie nur den Namen, meint sie alle.
			const nur_einer = s.matchers.length > 1 && bekannt.length === 1 && Object.keys(bekannt[0].labels).every((k) => s.matchers.some((m) => m.name === k && !m.isRegex && m.isEqual !== false));
			return [s.id, { getroffen, bekannt, einer: nur_einer ? bekannt[0] : null }];
		})
	);
	// Wer gemeint ist, sagen Name und Labels ohne die Schwere: Dasselbe Gerät als Warnung und als kritisch ist kein zweites.
	const wer = new Map([...zuletzt, ...feuernd].map((a) => [a, JSON.stringify([a.name, ...Object.entries(a.labels).filter(([k]) => !LEISE_LABELS.has(k)).sort()])]));
	const einzelne = [...feuernd, ...[...lage.values()].flatMap((l) => l.einer ?? [])];
	const neben = (a: (typeof feuernd)[number]) => einzelne.filter((x) => wer.get(x) !== wer.get(a));
	// Sagen zwei Alarme einer Regel dasselbe, etwa „Startet ständig neu“, unterscheiden sie nur die Labels.
	const worte = (a: (typeof feuernd)[number]) => `${a.name}\n${ohne_messwert(a)}`;
	const ohne_schwere = (a: (typeof feuernd)[number]) => JSON.stringify([a.name, ...Object.entries(a.labels).filter(([k]) => k !== 'severity').sort()]);
	const gesagt = new Map<string, Set<string>>();
	for (const [a, w] of wer) gesagt.set(worte(a), (gesagt.get(worte(a)) ?? new Set()).add(w));

	const schaltungen = einzeln.map((s) => {
		const { getroffen, bekannt, einer } = lage.get(s.id)!;
		const name = name_aus(s);
		const wartung = s.comment === WARTUNG_KOMMENTAR;
		const umfang = umfang_lesen([s.matchers], umfeld);
		// Endet die Warnung, weil es kritisch wurde, ist es nicht vorbei: „Zuletzt: Akku 15 %“ läse sich wie Entwarnung. Dann stehen da die Worte von jetzt.
		const noch = einer && !getroffen.length ? feuernd.find((x) => ohne_schwere(x) === ohne_schwere(einer)) : undefined;
		// Überschrift wie in der Mitteilung. Nennt die Regel darin das Gerät, trägt jeder Alarm eine andere, und keine gilt für alle.
		const [ueberschrift_aller, ...weitere] = new Set(bekannt.map(ueberschrift));
		const titel = wartung ? 'Wartung' : ueberschrift_aller && !weitere.length ? ueberschrift_aller : (name ?? 'Mehrere Alarme');
		return {
			id: s.id,
			ids: [s.id],
			zustand: s.status.state,
			beginn: s.startsAt,
			bis: s.endsAt,
			von: name_von(s.createdBy),
			kommentar: s.comment,
			titel,
			heisst: einer ? benannt(einer, neben(einer)) : titel,
			// Dieselben Worte wie auf „Aktiv“, denn Labels sagen oft nur dem Programm etwas, das sie schreibt. Nach dem Ende stimmen sie nicht mehr: „Zuletzt: Der Strom ist weg“.
			zeile: einer && beschreibung(einer) && gesagt.get(worte(einer))?.size === 1 ? (noch && beschreibung(noch)) || `${getroffen.length ? '' : 'Zuletzt: '}${beschreibung(einer)}` : null,
			wartung,
			geplant: false,
			// Über die Schnittstelle kann eine Wartung auch Kritisches stummschalten.
			auch_kritisches: wartung && umfang.kritisch,
			umfang: wartung && umfang.kritisch ? umfang_text(umfang) : null,
			alle: s.matchers.length === 1 && Boolean(name),
			bleibt_stumm: bleibt_stumm([s], liste, feuernd),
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
		const umfang = umfang_lesen(gruppe.map((s) => s.matchers), umfeld);
		const getroffen = feuernd.filter((a) => gruppe.some((s) => passt(s.matchers, a.labels)));
		schaltungen.push({
			id: gruppe[0].id,
			ids: gruppe.map((s) => s.id),
			zustand: gruppe.every((s) => s.status.state === 'pending') ? 'pending' : 'active',
			beginn: gruppe.map((s) => s.startsAt).sort()[0],
			bis: gruppe.map((s) => s.endsAt).sort().at(-1)!,
			von: name_von(gruppe[0].createdBy),
			kommentar: gruppe[0].comment,
			titel: k.anlass,
			heisst: k.anlass,
			zeile: null,
			wartung: false,
			geplant: true,
			auch_kritisches: umfang.kritisch,
			umfang: umfang_text(umfang),
			alle: false,
			bleibt_stumm: bleibt_stumm(gruppe, liste, feuernd),
			abgleicher: [],
			trifft: getroffen.length
		});
	}
	schaltungen.sort((x, y) => x.bis.localeCompare(y.bis));
	return { frische, erreichbar: true, schaltungen, planung, jetzt: new Date().toISOString() };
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
		const saetze = abgleicher_fuer(umfang, await umfeld_holen());
		if (saetze.length === 0) return fail(400, { fehler: 'Die Auswahl trifft keinen Alarm.' });
		const gezeigt = form.get('trifft');
		if (gezeigt !== null && gezeigt !== trifft_text(saetze)) return fail(409, { fehler: 'Die Bereiche haben sich inzwischen geändert. Bitte noch einmal ansehen.' });
		const kennung = neue_kennung();
		const angelegt: string[] = [];
		try {
			for (const abgleicher of saetze) {
				const s = await stummschalten({
					abgleicher,
					ab: ab.getTime() > Date.now() ? ab : undefined,
					bis: bis_,
					von: locals.benutzer?.benutzername ?? 'vink',
					kommentar: kommentar(anlass, kennung)
				});
				angelegt.push(s.id);
			}
		} catch (f) {
			// Halb angelegt ist schlimmer als gar nicht, auch wenn der Rest erst später auftaucht.
			if (f instanceof Unklar) f.verwerfen();
			await Promise.allSettled(angelegt.map((id) => aufheben(id)));
			return gescheitert(f, 'Alertmanager hat die Wartung nicht angenommen.');
		}
		await nachziehen();
		return { ids: angelegt.join(','), ab: ab.toISOString(), bis: bis_.toISOString(), anlass };
	},
	/** Wartung: alles außer Kritischem für eine Weile stumm. */
	wartung: async ({ request, locals }) => {
		const wert = String((await request.formData()).get('dauer') ?? '');
		const d = WARTUNG_DAUERN.find((x) => x.wert === wert);
		if (!d) return fail(400, { fehler: 'Unbekannte Dauer.' });
		try {
			const s = await wartung_beginnen({ bis: new Date(Date.now() + d.ms), von: locals.benutzer?.benutzername ?? 'vink', dazu: true });
			return { id: s.neu ? s.id : null, bis: s.bis.toISOString() };
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Wartung nicht angenommen.');
		}
	},
	/** Mit `bis` als „Rückgängig“ nach dem Anlegen. */
	aufheben: async ({ request }) => {
		const form = await request.formData();
		try {
			return await (form.has('bis') ? zuruecknehmen(form) : aufheben_aus(form));
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht aufgehoben.');
		}
	},
	verlaengern: async ({ request }) => {
		try {
			return await verlaengern_aus(await request.formData());
		} catch (f) {
			return gescheitert(f, 'Alertmanager hat die Stummschaltung nicht verlängert.');
		}
	},
	wiederherstellen: async ({ request }) => {
		try {
			return await wiederherstellen_aus(await request.formData());
		} catch (f) {
			return gescheitert(f, 'Die Stummschaltung ließ sich nicht wiederherstellen.');
		}
	}
};
