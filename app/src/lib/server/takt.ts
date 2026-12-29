/** Was Vink von selbst tut, je Prozess ein Satz Zeitgeber. */
import { abgleich_stand, abgleichen, aufraeumen } from './alarme';
import { alles_hinaus, takt } from './eingang';
import { metriken_schicken } from './metriken';
import { batterien_bereithalten } from './pleje';
import { nachtruhe_pruefen, schlangen_aufloesen } from './push';
import { regeln_pruefen, regeln_schweigen } from './regeln';
import { nachsehen } from './stummschaltungen';
import { klopfschluessel_loeschen } from './api_schluessel';
import { verbund_nachholen } from './verbund';
import { nachziehen } from './wartung';

/** Über `globalThis`, damit ein Neuladen in `npm run dev` die alten Zeitgeber anhält, statt sie zu verdoppeln. */
const halter = globalThis as { __vink_takt?: Set<NodeJS.Timeout> };
const laufend = new Set<NodeJS.Timeout>();
/** Was davon gerade etwas tut. */
const dran = new Map<string, Promise<unknown>>();

function tun(was: string, lauf: () => Promise<unknown>) {
	// Ein Lauf, der länger dauert als sein Abstand, wird nicht überholt.
	if (dran.has(was)) return;
	const p = lauf()
		.catch((f) => console.error(`[${was}] gescheitert:`, (f as Error).message))
		.finally(() => dran.delete(was));
	dran.set(was, p);
}

function einmal(was: string, lauf: () => Promise<unknown>, nach: number) {
	const t = setTimeout(() => (laufend.delete(t), tun(was, lauf)), nach);
	laufend.add(t.unref());
}

function regelmaessig(was: string, lauf: () => Promise<unknown>, abstand: number, erster = abstand) {
	einmal(was, lauf, erster);
	laufend.add(setInterval(() => tun(was, lauf), abstand).unref());
}

const SEKUNDE = 1000;
const MINUTE = 60_000;

/** Startet Alertmanager selbst gerade erst, klappt es vielleicht beim zweiten Mal. Gerechnet ab dem Ende des ersten: Der kann lange dauern. */
async function abgleich() {
	await abgleichen();
	if (!abgleich_stand()?.ok) einmal('abgleich', abgleichen, 3 * SEKUNDE);
}

async function regeln() {
	await regeln_pruefen();
	if (regeln_schweigen()) einmal('regeln', regeln_pruefen, 3 * SEKUNDE);
}

export function starten() {
	if (laufend.size) return;
	for (const t of halter.__vink_takt ?? []) clearTimeout(t);
	halter.__vink_takt = laufend;
	// Gleich als Erstes: Bis Alertmanager geantwortet hat, steht überall „Prüfe Alarme …“.
	regelmaessig('abgleich', abgleich, MINUTE, 100);
	regelmaessig('regeln', regeln, MINUTE, 100);
	regelmaessig('nachsehen', async () => (await nachsehen()) && nachziehen(), SEKUNDE);
	// Getrennt: Wartet das Melden auf einen Push-Dienst, stimmt „Aktiv“ trotzdem.
	regelmaessig('melden', () => takt({ nachholen: true }), MINUTE, 4000);
	regelmaessig('nachtruhe', nachtruhe_pruefen, MINUTE);
	regelmaessig('metriken', metriken_schicken, MINUTE);
	regelmaessig('pleje', batterien_bereithalten, 10 * MINUTE, 20_000);
	void klopfschluessel_loeschen().catch((f) => console.warn('[takt] Schlüssel vom Anklopfen blieben liegen:', (f as Error).message));
	// Gefragt antwortet Pleje aus einem Stand, der bis zu 30 Sekunden alt ist. Hat Vink eine neue Adresse, soll er von nach dem Umzug sein.
	regelmaessig('verbund', verbund_nachholen, 24 * 60 * MINUTE, 45_000);
	regelmaessig('aufraeumen', aufraeumen, 24 * 60 * MINUTE, 10 * MINUTE);
}

/**
 * Beim Beenden: nichts Neues mehr, und warten, bis fertig ist, was gerade
 * läuft. Sonst ginge eine Mitteilung hinaus, stünde aber nirgends und käme
 * nach dem Neustart noch einmal.
 */
export async function stoppen() {
	for (const t of laufend) clearTimeout(t);
	await Promise.all(dran.values());
	// Erst jetzt: Der letzte Lauf kann noch einen geplant haben.
	for (const t of laufend) clearTimeout(t);
	laufend.clear();
	await alles_hinaus();
	schlangen_aufloesen();
}
