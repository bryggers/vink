import { desc, gte } from 'drizzle-orm';
import type { PageServerLoad } from './$types';
import { je_tag, verlauf } from '#lib/server/alarme';
import { ersatz_name } from '#lib/server/verbindungen';
import { db } from '#lib/server/db';
import { meldung } from '#lib/server/db/schema';

const TAGE = 30;

export const load: PageServerLoad = async ({ url, depends, locals: { frische } }) => {
	depends('app:alarme');
	const ansicht = url.searchParams.get('ansicht') === 'mitteilungen' ? 'mitteilungen' : 'alarme';
	if (ansicht === 'mitteilungen') {
		const ab = new Date(Date.now() - TAGE * 86400000);
		const zeilen = await db
			.select()
			.from(meldung)
			.where(gte(meldung.empfangenAm, ab))
			.orderBy(desc(meldung.empfangenAm))
			.limit(400);
		return {
			frische,
			ansicht,
			tage: TAGE,
			ersatz_name: ersatz_name(),
			alarme: [],
			je_tag: {} as Record<string, number>,
			mitteilungen: zeilen.map((m) => ({ ...m, empfangenAm: m.empfangenAm.toISOString() })),
			jetzt: new Date().toISOString()
		};
	}
	const [alarme, tage] = await Promise.all([verlauf(TAGE), je_tag(TAGE)]);
	return {
		frische,
		ansicht,
		tage: TAGE,
		ersatz_name: ersatz_name(),
		alarme: alarme.map((a) => ({
			id: a.id,
			name: a.name,
			schwere: a.schwere,
			zustand: a.zustand,
			beginn: a.beginn.toISOString(),
			ende: a.ende?.toISOString() ?? null,
			labels: a.labels,
			annotationen: a.annotationen
		})),
		je_tag: tage,
		mitteilungen: [],
		jetzt: new Date().toISOString()
	};
};
