/** Ohne Anmeldung geht nur wenig hinein (lib/server/zu_gross.ts). */
import { describe, expect, it } from 'vitest';
import { zu_gross } from '#lib/server/zu_gross';

/** Wie sie der Server baut: Der Inhalt ist ein Strom, und was die Kopfzeile sagt, muss nicht stimmen. */
function anfrage(stuecke: Uint8Array[], kopf: Record<string, string> = {}) {
	let gelesen = 0;
	const body = new ReadableStream<Uint8Array>(
		{
			pull(c) {
				const s = stuecke[gelesen];
				if (!s) return c.close();
				gelesen++;
				c.enqueue(s);
			}
		},
		{ highWaterMark: 0 }
	);
	const event = { request: new Request('http://app.test/anmelden', { method: 'POST', body, headers: kopf, duplex: 'half' } as RequestInit) };
	return { event, gelesen: () => gelesen };
}
const text = (s: string) => new TextEncoder().encode(s);
const FORMULAR = { 'content-type': 'application/x-www-form-urlencoded' };

describe('Anfrage ohne Anmeldung', () => {
	it('ein Formular geht durch und lässt sich danach lesen', async () => {
		const { event } = anfrage([text('benutzername=an'), text('na&passwort=ge%26heim')], { ...FORMULAR, 'content-length': '36' });
		expect(await zu_gross(event)).toBeNull();
		expect(event.request.method).toBe('POST');
		expect(Object.fromEntries(await event.request.formData())).toEqual({ benutzername: 'anna', passwort: 'ge&heim' });
	});
	it('auch eins mit Trennern, und ohne Länge in der Kopfzeile', async () => {
		const teile = '--x\r\nContent-Disposition: form-data; name="benutzername"\r\n\r\nJörg\r\n--x--\r\n';
		const { event } = anfrage([text(teile)], { 'content-type': 'multipart/form-data; boundary=x' });
		expect(await zu_gross(event)).toBeNull();
		expect((await event.request.formData()).get('benutzername')).toBe('Jörg');
	});
	it('ohne Inhalt bleibt sie, wie sie ist', async () => {
		const event = { request: new Request('http://app.test/anmelden') };
		const vorher = event.request;
		expect(await zu_gross(event)).toBeNull();
		expect(event.request).toBe(vorher);
	});
	it('sagt die Kopfzeile schon, dass es zu viel ist, liest niemand', async () => {
		const { event, gelesen } = anfrage([text('x')], { ...FORMULAR, 'content-length': '64000000' });
		expect((await zu_gross(event))?.status).toBe(413);
		expect(gelesen()).toBe(0);
	});
	it('sagt sie nichts, ist nach 100 kB Schluss', async () => {
		const { event, gelesen } = anfrage(Array.from({ length: 1000 }, () => new Uint8Array(16_384)), FORMULAR);
		expect((await zu_gross(event))?.status).toBe(413);
		expect(gelesen()).toBe(7);
	});
	it('auch, wenn sie zu wenig angibt', async () => {
		const { event } = anfrage([new Uint8Array(100_001)], { ...FORMULAR, 'content-length': '20' });
		expect((await zu_gross(event))?.status).toBe(413);
	});
});
