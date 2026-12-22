/** Womit eine Anfrage hereinkam, und ob das noch gilt: Daran hängt, wie lange ihr Ereignisstrom offen bleibt. */
import { absender_kennung, schluessel_da } from './api_schluessel';
import { sitzung_da } from './auth';
import { strom_von_sitzung, type Stromzugang } from './live';

export function strom_zugang({ schluessel, sitzung }: Pick<App.Locals, 'schluessel' | 'sitzung'>): Stromzugang {
	if (schluessel) return { wem: absender_kennung(schluessel.id), gilt: () => schluessel_da(schluessel.id) };
	if (sitzung) return { wem: strom_von_sitzung(sitzung), gilt: () => sitzung_da(sitzung) };
	// Die Schein-Anmeldung in `npm run dev` hat keine Sitzung.
	return { wem: null, gilt: async () => true };
}
