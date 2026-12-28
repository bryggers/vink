/**
 * Was eine andere App beim Verbinden antwortet, gedeckelt: Vertraut hat ihr da vielleicht noch niemand (klopfen.ts, verbund.ts).
 *
 * Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe.
 */
export async function kurz_lesen(r: Response, hoechstens = 2 * 1024 * 1024): Promise<Record<string, unknown> | null> {
	const leser = r.body?.getReader();
	const teile: Uint8Array[] = [];
	for (let n = 0; leser; ) {
		const { done, value } = await leser.read();
		if (done) break;
		if ((n += value.length) > hoechstens) {
			void leser.cancel().catch(() => undefined);
			return null;
		}
		teile.push(value);
	}
	try {
		const d: unknown = JSON.parse(Buffer.concat(teile).toString());
		return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

/** Der Satz, mit dem sie ablehnt. Er steht so auf dem Bildschirm, ein Roman gehört da nicht hin. */
export const kurzer_satz = (d: Record<string, unknown> | null | undefined): string | null => (typeof d?.fehler === 'string' ? d.fehler.trim().slice(0, 200) || null : null);
