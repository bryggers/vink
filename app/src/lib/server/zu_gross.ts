/**
 * Wie viel jemand schicken darf, der nicht angemeldet ist. BODY_SIZE_LIMIT lässt Fotos und Anhänge durch. Könnte jeder so viel schicken,
 * wäre der Speicher mit ein paar Dutzend Anfragen zugleich voll.
 */

/** Ein Formular mit Name und Passwort hat ein paar hundert Bytes. */
const OHNE_ANMELDUNG = 100_000;

/**
 * Vor den Wegen, die ohne Anmeldung offen sind. Antwortet nur, wenn es zu viel ist. Gelesen und gezählt wird hier: Kommt die Anfrage über die
 * Seitenleiste von Home Assistant, fehlt die Länge in der Kopfzeile.
 */
export async function zu_gross(event: { request: Request }): Promise<Response | null> {
	const { request } = event;
	if (!request.body) return null;
	const nein = () => new Response('Das ist zu viel auf einmal.', { status: 413, headers: { 'content-type': 'text/plain; charset=utf-8' } });
	if (Number(request.headers.get('content-length')) > OHNE_ANMELDUNG) return nein();
	const leser = request.body.getReader();
	const teile: Uint8Array[] = [];
	for (let laenge = 0; ; ) {
		const { done, value } = await leser.read();
		if (done) break;
		laenge += value.byteLength;
		// Ohne `cancel()`: Das schlösse die Leitung, bevor die Antwort hinaus ist.
		if (laenge > OHNE_ANMELDUNG) return nein();
		teile.push(value);
	}
	event.request = new Request(request, { body: Buffer.concat(teile) });
	return null;
}
