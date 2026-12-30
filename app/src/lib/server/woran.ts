/**
 * Woran es lag, in einer Zeile fürs Log. „fetch failed“ allein hilft niemandem: Der Grund steht eine Ebene tiefer, und was die Gegenseite
 * dazu sagt, hängt am Fehler. Die Werte einer Datenbankabfrage kommen nie mit, darunter kann ein Schlüssel sein.
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe.
 */
export function woran(fehler: unknown): string {
	const teile: string[] = [];
	for (let f = fehler, tiefe = 0; f && typeof f === 'object' && tiefe < 5; f = (f as { cause?: unknown }).cause, tiefe++) {
		const o = f as { message?: unknown; error?: unknown; error_description?: unknown; code?: unknown };
		for (const t of 'params' in f ? ['Datenbank'] : [o.message, o.error, o.error_description, o.code]) {
			if (typeof t === 'string' && t && !teile.some((x) => x.includes(t))) teile.push(t);
		}
	}
	return ohne_zugang(teile.join(', ') || String(fehler)).replace(/\s+/g, ' ').slice(0, 400);
}

/** `fetch` schreibt in seine Meldung, was ihm nicht passt: die ganze Kopfzeile samt Schlüssel oder die Adresse samt Passwort. */
export const ohne_zugang = (text: string): string =>
	text
		.replace(/"[^]*" is an invalid header value\.?/, 'Der Schlüssel enthält einen Umbruch oder ein Zeichen, das nicht hineingehört.')
		.replace(/\/\/[^\s/]+@/g, '//…@');

/** So nennt Node es, wenn es die Stelle nicht kennt, die ein Zertifikat ausgestellt hat. */
export const fremde_stelle = (fehler: unknown): boolean => /UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT/.test(woran(fehler));

/** Was unter einer eingetippten Adresse steht, wenn keine Antwort kam. */
export const keine_antwort = (fehler: unknown): string =>
	fremde_stelle(fehler)
		? 'Das Zertifikat unter dieser Adresse kommt von einer unbekannten Stelle. Bei einer eigenen hilft NODE_EXTRA_CA_CERTS, siehe Anleitung.'
		: 'Unter dieser Adresse antwortet niemand.';
