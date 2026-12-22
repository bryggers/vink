/**
 * Was als Bild hereinkommt und wie es wieder hinausgeht. Angenommen
 * werden nur Pixelformate (ein SVG könnte Skripte tragen); ausgeliefert
 * wird mit `nosniff` und einer CSP, die nichts ausführen lässt.
 */

export const BILDTYPEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Der Typ aus der Kopfzeile, wenn er erlaubt ist, sonst `null`. */
export function bildtyp(kopf: string | null | undefined): string | null {
	const typ = (kopf ?? '').split(';')[0].trim().toLowerCase();
	return BILDTYPEN.includes(typ) ? typ : null;
}

/** Kopfzeilen für ein gespeichertes Bild. Ein anderer Typ geht als Download hinaus, nicht als Seite. */
export function bild_koepfe(typ: string, groesse: number): Record<string, string> {
	const erlaubt = bildtyp(typ);
	return {
		'content-type': erlaubt ?? 'application/octet-stream',
		'content-length': String(groesse),
		'x-content-type-options': 'nosniff',
		'content-security-policy': "default-src 'none'; sandbox",
		...(erlaubt ? {} : { 'content-disposition': 'attachment' })
	};
}

/**
 * Der Typ aus den ersten Bytes, nicht aus einer Angabe des Absenders.
 * Für Hochgeladenes, das jemand anderes zu sehen bekommt (Benutzerbild).
 */
export function bildtyp_aus_bytes(d: Uint8Array): string | null {
	const ab = (...b: number[]) => b.every((x, i) => d[i] === x);
	if (ab(0xff, 0xd8, 0xff)) return 'image/jpeg';
	if (ab(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
	if (ab(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
	if (ab(0x52, 0x49, 0x46, 0x46) && d[8] === 0x57 && d[9] === 0x45 && d[10] === 0x42 && d[11] === 0x50) return 'image/webp';
	return null;
}
