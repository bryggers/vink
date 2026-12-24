import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { gruppen_name } from '#lib/bereiche';
import { ist_kennung } from '#lib/server/alarme';
import { bereich_loeschen, bereich_sichern, bereich_verschieben, eigene_bereiche } from '#lib/server/bereiche';
import { EingabeFehler } from '#lib/server/fehler';
import { regelwerk_wenn_da } from '#lib/server/regeln';

export const load: PageServerLoad = async () => {
	const [bereiche, werk] = await Promise.all([eigene_bereiche(), regelwerk_wenn_da()]);
	const zahl = new Map<string, number>();
	for (const r of werk.regeln) zahl.set(r.gruppe, (zahl.get(r.gruppe) ?? 0) + 1);
	const vergeben = new Set(bereiche.flatMap((b) => b.gruppen));
	return {
		bereiche,
		// Auch Gruppen, die es gerade nicht gibt: Sonst verschwände die Zuordnung, wenn die Quelle kurz weg ist.
		gruppen: [...new Set([...zahl.keys(), ...vergeben])].sort((a, b) => a.localeCompare(b, 'de')).map((g) => ({ gruppe: g, name: gruppen_name(g), regeln: zahl.get(g) ?? 0 })),
		offen: [...zahl.keys()].filter((g) => !vergeben.has(g)).length
	};
};

const kennung = (d: FormData) => {
	const id = Number(d.get('id'));
	return ist_kennung(id) ? id : null;
};

export const actions: Actions = {
	sichern: async ({ request }) => {
		const d = await request.formData();
		let gruppen: unknown;
		try {
			gruppen = JSON.parse(String(d.get('gruppen') ?? '[]'));
		} catch {
			gruppen = null;
		}
		if (!Array.isArray(gruppen) || gruppen.some((g) => typeof g !== 'string')) return fail(400, { fehler: 'Die Auswahl kam nicht richtig an.' });
		// Ohne Kennung ist es ein neuer.
		const id = kennung(d);
		if (id === null && d.get('id')) return fail(404, { fehler: 'Diesen Bereich gibt es nicht mehr.' });
		try {
			await bereich_sichern(id, {
				name: String(d.get('name') ?? ''),
				gruppen: gruppen as string[],
				label: { name: String(d.get('label_name') ?? ''), wert: String(d.get('label_wert') ?? '') }
			});
			return { gesichert: true };
		} catch (f) {
			if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
			throw f;
		}
	},
	loeschen: async ({ request }) => {
		const id = kennung(await request.formData());
		if (id === null || !(await bereich_loeschen(id))) return fail(404, { fehler: 'Diesen Bereich gibt es nicht mehr.' });
		return { geloescht: true };
	},
	verschieben: async ({ request }) => {
		const d = await request.formData();
		const id = kennung(d);
		if (id === null) return fail(404, { fehler: 'Diesen Bereich gibt es nicht mehr.' });
		await bereich_verschieben(id, d.get('um') === '-1' ? -1 : 1);
		return { verschoben: true };
	}
};
