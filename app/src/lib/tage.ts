/** Einträge unter ihrem Kalendertag, in der Reihenfolge, in der sie kommen: „Heute“, „Gestern“, „Mo., 15. Dez.“. Rein, getestet. */
import { tag_name, tag_schluessel } from './zeit';

export type Tagesgruppe<T> = { schluessel: string; name: string; eintraege: T[] };

export function nach_tagen<T>(liste: T[], zeit: (x: T) => string, jetzt: Date): Tagesgruppe<T>[] {
	const tage: Tagesgruppe<T>[] = [];
	for (const x of liste) {
		const k = tag_schluessel(zeit(x));
		let t = tage.at(-1);
		if (!t || t.schluessel !== k) {
			t = { schluessel: k, name: tag_name(zeit(x), jetzt), eintraege: [] };
			tage.push(t);
		}
		t.eintraege.push(x);
	}
	return tage;
}
