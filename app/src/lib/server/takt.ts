/** Was Vink von selbst tut, je Prozess ein Satz Zeitgeber. */
import { abgleichen, aufraeumen } from './alarme';
import { takt } from './eingang';
import { metriken_schicken } from './metriken';
import { batterien_bereithalten } from './pleje';
import { nachtruhe_pruefen } from './push';
import { verbund_nachholen } from './verbund';

/** Über `globalThis`, damit ein Neuladen in `npm run dev` die alten Zeitgeber anhält, statt sie zu verdoppeln. */
const halter = globalThis as { __vink_takt?: NodeJS.Timeout[] };
const laufend: NodeJS.Timeout[] = [];

function regelmaessig(was: string, lauf: () => Promise<unknown>, abstand: number, erster = abstand) {
	// Ein Lauf, der länger dauert als sein Abstand, wird nicht überholt.
	let beschaeftigt = false;
	const tun = async () => {
		if (beschaeftigt) return;
		beschaeftigt = true;
		try {
			await lauf();
		} catch (f) {
			console.error(`[${was}] gescheitert:`, (f as Error).message);
		} finally {
			beschaeftigt = false;
		}
	};
	const start = setTimeout(() => void tun(), erster);
	const zeit = setInterval(() => void tun(), abstand);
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
	regelmaessig('abgleich', async () => {
		await abgleichen();
		await takt();
	}, MINUTE, 3000);
	regelmaessig('nachtruhe', nachtruhe_pruefen, MINUTE);
	regelmaessig('metriken', metriken_schicken, MINUTE);
	regelmaessig('pleje', batterien_bereithalten, 10 * MINUTE, 20_000);
	regelmaessig('verbund', verbund_nachholen, 24 * 60 * MINUTE, 15_000);
	regelmaessig('aufraeumen', aufraeumen, 24 * 60 * MINUTE, 10 * MINUTE);
}

export function stoppen() {
	for (const t of laufend.splice(0)) clearTimeout(t);
}
