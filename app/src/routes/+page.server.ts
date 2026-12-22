import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Die App öffnet mit den aktiven Alarmen. */
export const load: PageServerLoad = () => {
	redirect(307, '/aktiv');
};
