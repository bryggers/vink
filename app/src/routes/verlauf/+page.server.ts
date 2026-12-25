import type { PageServerLoad } from './$types';
import type { Stueck } from '#lib/nachschub';
import { je_tag } from '#lib/server/alarme';
import { ersatz_name } from '#lib/server/verbindungen';
import { TAGE, alarme_stueck, mitteilungen_stueck, type AlarmZeile, type MitteilungZeile } from '#lib/server/verlauf_stueck';

export const load: PageServerLoad = async ({ url, depends, locals: { frische } }) => {
	depends('app:alarme');
	const ansicht = url.searchParams.get('ansicht') === 'mitteilungen' ? 'mitteilungen' : 'alarme';
	const nichts = { zeilen: [], weiter: null };
	const [alarme, mitteilungen, tage]: [Stueck<AlarmZeile>, Stueck<MitteilungZeile>, Record<string, number>] =
		ansicht === 'mitteilungen' ? [nichts, await mitteilungen_stueck(), {}] : await Promise.all([alarme_stueck(), nichts, je_tag(TAGE)]);
	return {
		frische,
		ansicht,
		tage: TAGE,
		ersatz_name: ersatz_name(),
		alarme: alarme.zeilen,
		je_tag: tage,
		mitteilungen: mitteilungen.zeilen,
		weiter: alarme.weiter ?? mitteilungen.weiter,
		jetzt: new Date().toISOString()
	};
};
