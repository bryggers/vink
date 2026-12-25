import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { verbindung } from '#lib/server/db/schema';
import { verbindungen_vergessen, type Dienst } from '#lib/server/verbindungen';

/** Leert alle Tabellen, damit jeder Test bei null anfängt. */
export async function leeren() {
	await db.execute(sql`
		truncate table benutzer, benutzer_bild, sitzung, einladung, passwort_link, push_anmeldung, alarm, meldung,
		stummschaltung, verbindung, verbund, api_schluessel, bereich, instanz, auftrag restart identity cascade
	`);
	verbindungen_vergessen();
}

/** Verbindet ohne die Prüfung aus den Einstellungen. */
export async function verbinden(dienst: Dienst, url: string, mehr: { token?: string; link?: string } = {}) {
	await db.insert(verbindung).values({ dienst, url, token: mehr.token ?? null, link: mehr.link ?? null });
	verbindungen_vergessen();
}

type Antwort = { status?: number; json?: unknown; kopf?: Record<string, string> };
export type Anfrage = { methode: string; pfad: string; kopf: IncomingMessage['headers']; koerper: string };

/** Ein kleiner HTTP-Server für Gegenstellen; merkt sich, was ankam. */
export async function gegenstelle(antworten: (a: Anfrage) => Antwort | undefined | Promise<Antwort | undefined>) {
	const anfragen: Anfrage[] = [];
	const server = createServer((req, res) => {
		let b = '';
		req.on('data', (c) => (b += c));
		req.on('end', async () => {
			const a = { methode: req.method ?? '', pfad: req.url ?? '', kopf: req.headers, koerper: b };
			anfragen.push(a);
			const r = (await antworten(a)) ?? { status: 404 };
			res.writeHead(r.status ?? 200, { 'content-type': 'application/json', ...r.kopf });
			res.end(r.json === undefined ? '' : JSON.stringify(r.json));
		});
	});
	await new Promise<void>((fertig) => server.listen(0, '127.0.0.1', fertig));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		anfragen,
		zu: () => new Promise((fertig) => server.close(fertig))
	};
}

/** Fängt, was SvelteKit wirft (redirect, error), und gibt es zurück. */
export async function fangen<T>(f: () => T | Promise<T>): Promise<{ wert?: T; wurf?: { status?: number; location?: string } }> {
	try {
		return { wert: await f() };
	} catch (e) {
		return { wurf: e as { status?: number; location?: string } };
	}
}
