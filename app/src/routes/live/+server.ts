import type { RequestHandler } from './$types';
import { anmelden, strom_registrieren } from '#lib/server/live';

/**
 * Ereigniskanal (Server-Sent Events): offene Seiten laden neu, sobald
 * ein Alarm kommt oder geht. Alle 25 s ein Kommentar, damit Proxys und
 * Safari die Verbindung nicht für tot halten.
 */
export const GET: RequestHandler = ({ request }) => {
	let aufraeumen = () => {};
	const strom = new ReadableStream<string>({
		start(steuerung) {
			steuerung.enqueue('retry: 5000\n\n');
			const abmelden = anmelden((ereignis) => steuerung.enqueue(`event: ${ereignis}\ndata: {}\n\n`));
			const puls = setInterval(() => {
				try {
					steuerung.enqueue(': puls\n\n');
				} catch {
					clearInterval(puls);
				}
			}, 25_000);
			const schliessen = () => {
				aufraeumen();
				try {
					steuerung.close();
				} catch {
					/* schon zu */
				}
			};
			const austragen = strom_registrieren(schliessen);
			aufraeumen = () => {
				abmelden();
				austragen();
				clearInterval(puls);
			};
			request.signal.addEventListener('abort', schliessen);
		},
		cancel: () => aufraeumen()
	});
	return new Response(strom.pipeThrough(new TextEncoderStream()), {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no'
		}
	});
};
