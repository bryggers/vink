import type { HandleClientError } from '@sveltejs/kit/hooks';

/**
 * Netzfehler kennzeichnen. SvelteKit reicht einen gescheiterten `fetch`
 * aus `use:enhance` nur als „Internal Error“ weiter; hier ist der
 * ursprüngliche Fehler noch zu sehen (lib/netz.ts › am_netz). Als Netz
 * zählt auch ein Gateway-Fehler (502 bis 504) vom Proxy davor.
 */
export const handleError: HandleClientError = (eingang) => {
	const netz =
		(eingang.kind === 'unknown' && eingang.error instanceof TypeError) ||
		(eingang.kind === 'framework' && [502, 503, 504].includes(eingang.error.status));
	return netz ? { netz: true } : undefined;
};
