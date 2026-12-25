/** Was Vink von selbst tut, je Prozess ein Satz Zeitgeber. */
import { abgleich_stand, abgleichen, aufraeumen } from './alarme';
import { takt } from './eingang';
import { metriken_schicken } from './metriken';
import { batterien_bereithalten } from './pleje';
import { nachtruhe_pruefen } from './push';
import { verbund_nachholen } from './verbund';

/** Über `globalThis`, damit ein Neuladen in `npm run dev` die alten Zeitgeber anhält, statt sie zu verdoppeln. */
const halter = globalThis as { __vink_takt?: NodeJS.Timeout[] };
const laufend: NodeJS.Timeout[] = [];
/** Was davon gerade etwas tut. */
const dran = new Map<string, Promise<unknown>>();

function regelmaessig(was: string, lauf: () => Promise<unknown>, abstand: number, erster = abstand) {
	const tun = () => {
		// Ein Lauf, der länger dauert als sein Abstand, wird nicht überholt.
		if (dran.has(was)) return;
		const p = lauf()
			.catch((f) => console.error(`[${was}] gescheitert:`, (f as Error).message))
			.finally(() => dran.delete(was));
		dran.set(was, p);
	};
	const start = setTimeout(tun, erster);
	const zeit = setInterval(tun, abstand);
	for (const t of [start, zeit]) {
		t.unref();
		laufend.push(t);
	}
}

const MINUTE = 60_000;

export function starten() {
	if (laufend.length) return;
	for (const t of halter.__vink_takt ?? []) clearTimeout(t);
	halter.__vink_takt = laufend;
	// Getrennt: Wartet das Melden auf einen Push-Dienst, stimmt „Aktiv“ trotzdem.
	// Gleich als Erstes: Bis Alertmanager geantwortet hat, steht überall „Prüfe Alarme …“. Startet er selbst gerade erst, klappt es vielleicht beim zweiten Mal.
	regelmaessig('abgleich', abgleichen, MINUTE, 100);
	regelmaessig('abgleich', async () => abgleich_stand()?.ok || abgleichen(), MINUTE, 3000);
	regelmaessig('melden', () => takt({ nachholen: true }), MINUTE, 4000);
	regelmaessig('nachtruhe', nachtruhe_pruefen, MINUTE);
	regelmaessig('metriken', metriken_schicken, MINUTE);
	regelmaessig('pleje', batterien_bereithalten, 10 * MINUTE, 20_000);
	regelmaessig('verbund', verbund_nachholen, 24 * 60 * MINUTE, 15_000);
	regelmaessig('aufraeumen', aufraeumen, 24 * 60 * MINUTE, 10 * MINUTE);
}

/**
 * Beim Beenden: nichts Neues mehr, und warten, bis fertig ist, was gerade
 * läuft. Sonst ginge eine Mitteilung hinaus, stünde aber nirgends und käme
 * nach dem Neustart noch einmal.
 */
export async function stoppen() {
	for (const t of laufend.splice(0)) clearTimeout(t);
	await Promise.all(dran.values());
}
