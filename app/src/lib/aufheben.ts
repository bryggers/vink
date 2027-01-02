import { aktion } from './aktion';
import { hinweis_zeigen } from './hinweis.svelte';
import { nachladen } from './nachladen';

/** Der Hinweis bleibt beim Seitenwechsel. Ziel und Zeiten gehören zur Schaltung beim Tipp. */
export async function mit_rueckgaengig_aufheben(
	ziel: string,
	{ id, bis, ab }: { id: string; bis: string; ab?: string },
	text: (noch_stumm: boolean) => string
) {
	const r = await aktion<{ ids: string; noch_stumm: boolean }>(`${ziel}?/aufheben`, { id, erwartet: bis });
	if (!r.ok) return hinweis_zeigen({ text: r.fehler });
	await nachladen();
	const { ids, noch_stumm } = r.daten;
	hinweis_zeigen({
		text: text(noch_stumm),
		rueckgaengig: async () => {
			const z = await aktion(`${ziel}?/wiederherstellen`, { id: ids, bis, ...(ab ? { ab } : {}) });
			if (!z.ok) return hinweis_zeigen({ text: z.fehler });
			await nachladen();
		}
	});
}
