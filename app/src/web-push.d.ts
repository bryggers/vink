/**
 * `web-push` 4 ist reines JavaScript ohne Typen, und ein
 * `@types/web-push` gibt es fuer diese Fassung nicht. Deklariert ist
 * deshalb nur, was Vink wirklich benutzt – eine erfundene Vollfassung
 * waere eine Behauptung, die beim naechsten Update bricht.
 *
 * Eigene Datei, weil app.d.ts durch seine Importe ein Modul ist –
 * dort waere `declare module` eine Erweiterung eines vorhandenen
 * Moduls und keine Deklaration eines fehlenden.
 */
declare module 'web-push' {
	export class WebPushError extends Error {
		statusCode: number;
		headers: Record<string, string>;
		body: string;
		endpoint: string;
	}

	export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;

	export function sendNotification(
		abonnement: { endpoint: string; keys: { p256dh: string; auth: string } },
		nutzlast?: string,
		optionen?: { TTL?: number; timeout?: number; urgency?: string; topic?: string }
	): Promise<{ statusCode: number; body: string; headers: Record<string, string> }>;
}
