import { fail } from '@sveltejs/kit';

/** Was nicht geht, mit fertigem Text für die Person oder das Programm. */
export class EingabeFehler extends Error {
	constructor(
		text: string,
		readonly status: 400 | 403 | 404 | 409 | 413 | 422 | 429 | 503 = 400
	) {
		super(text);
		this.name = 'EingabeFehler';
	}
}

/** Der Auftrag meinte etwas, das es so nicht mehr gibt. Die Seite lädt nach und zeigt, was jetzt gilt. */
export const inzwischen_anders = () => new EingabeFehler('Das hat inzwischen jemand geändert.', 409);

/** Für `catch` in einer Aktion. `sonst` steht da, wenn der Fehler keinen eigenen Satz mitbringt. */
export function gescheitert(f: unknown, sonst: string) {
	if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
	console.error(sonst, f);
	return fail(502, { fehler: sonst });
}
