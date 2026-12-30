/**
 * Meldungen, die an einem falschen Schlüssel scheiterten. Die Quelle erfährt es, sonst niemand: Alertmanager versucht es nach einer Abweisung
 * kein zweites Mal. Der Alarm steht nach dem nächsten Abgleich trotzdem da, und kein Handy hat geklingelt.
 *
 * Es steht nur im Speicher und einen Tag lang, oder bis von derselben Adresse wieder etwas mit gültigem Schlüssel kommt. Gemerkt wird nur, was
 * aussieht wie ein Schlüssel von Vink: Wer im Netz irgendwelche Türen probiert, soll hier niemanden beunruhigen.
 */
import { melden } from './live';

const TAG = 86_400_000;
const HOECHSTENS = 50;
const von = new Map<string, Date>();

export function abgewiesen_merken(schluessel: string, adresse: string) {
	if (!/^vink_[\w-]{20,60}$/.test(schluessel)) return;
	const neu = !von.has(adresse);
	von.delete(adresse);
	if (von.size >= HOECHSTENS) von.delete(von.keys().next().value!);
	von.set(adresse, new Date());
	if (!neu) return;
	console.warn(`[eingang] Eine Meldung von ${adresse} abgewiesen: Ihr Schlüssel gilt nicht.`);
	melden();
}

/** Von dort kam wieder etwas Gültiges. */
export function abgewiesen_vorbei(adresse: string) {
	if (von.delete(adresse)) melden();
}

/** Die letzte, die noch zählt. */
export function abgewiesen(jetzt = Date.now()): { am: string; von: string } | null {
	for (const [a, am] of von) if (jetzt - am.getTime() > TAG) von.delete(a);
	const [letzte] = [...von].slice(-1);
	return letzte ? { am: letzte[1].toISOString(), von: letzte[0] } : null;
}

/** Für Tests. */
export const abgewiesen_vergessen = () => von.clear();
