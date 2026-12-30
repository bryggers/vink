/** Scheitert eine Meldung am Schlüssel, oder kam von Alertmanager noch nie eine, steht es unter „Aktiv“ (lib/server/abgewiesen.ts, `nie_gemeldet`). */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { abgewiesen, abgewiesen_merken, abgewiesen_vergessen, abgewiesen_vorbei } from '#lib/server/abgewiesen';
import { nie_gemeldet } from '#lib/server/alarme';
import { am_schluessel_merken, schluessel_anlegen } from '#lib/server/api_schluessel';
import { db } from '#lib/server/db';
import { alarm } from '#lib/server/db/schema';
import { handle } from '../src/hooks.server';
import { load as aktiv_laden } from '../src/routes/aktiv/+page.server';
import { leeren, verbinden } from './hilfe';

const FALSCH = `vink_${'a'.repeat(43)}`;
beforeEach(async () => {
	await leeren();
	abgewiesen_vergessen();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

async function senden(methode: string, pfad: string, schluessel: string, von = '192.0.2.30') {
	const url = new URL(pfad, 'https://vink.test');
	const event = { url, request: new Request(url, { method: methode, headers: { authorization: `Bearer ${schluessel}`, 'content-type': 'application/json' }, body: methode === 'GET' ? undefined : '{}' }), cookies: { get: () => undefined, set: () => {}, delete: () => {} }, locals: {}, getClientAddress: () => von };
	return (await handle({ event, resolve: async () => new Response('gut') } as never)).status;
}

describe('Abgewiesen', () => {
	it('merkt sich, von wo, und vergisst es, sobald von dort wieder ein gültiger Schlüssel kommt', async () => {
		expect(await senden('POST', '/eingang', FALSCH)).toBe(401);
		expect(abgewiesen()?.von).toBe('192.0.2.30');
		const { klartext } = await schluessel_anlegen({ name: 'Alertmanager', bereich: 'melden' });
		// Von einem anderen Gerät hilft es dem ersten nicht.
		expect(await senden('POST', '/eingang', klartext, '192.0.2.31')).toBe(200);
		expect(abgewiesen()?.von).toBe('192.0.2.30');
		// Einer, der nur lesen darf, auch nicht.
		expect(await senden('POST', '/eingang', (await schluessel_anlegen({ name: 'Grafana', bereich: 'lesen' })).klartext)).toBe(403);
		expect(abgewiesen()?.von).toBe('192.0.2.30');
		expect(await senden('POST', '/eingang', klartext)).toBe(200);
		expect(abgewiesen()).toBeNull();
	});
	it('nur, wer Alarme schickt, und nur mit etwas, das wie ein Schlüssel von Vink aussieht', async () => {
		for (const [m, p, s] of [['GET', '/api/v1/alarme', FALSCH], ['GET', '/metrics', FALSCH], ['POST', '/eingang', 'irgendwas'], ['POST', '/eingang', `vink_${'x'.repeat(400)}`]]) expect(await senden(m, p, s)).toBe(401);
		expect(abgewiesen()).toBeNull();
		expect(await senden('PUT', '/api/v1/alarme', FALSCH)).toBe(401);
		expect(abgewiesen()).not.toBeNull();
	});
	it('nach einem Tag ist es vorbei, und viele Adressen füllen den Speicher nicht', () => {
		for (let i = 0; i < 200; i++) abgewiesen_merken(FALSCH, `198.51.100.${i}`);
		expect(abgewiesen()?.von).toBe('198.51.100.199');
		for (let i = 150; i < 200; i++) abgewiesen_vorbei(`198.51.100.${i}`);
		expect(abgewiesen()).toBeNull();
		abgewiesen_merken(FALSCH, '192.0.2.1');
		expect(abgewiesen(Date.now() + 86_400_001)).toBeNull();
	});
});

describe('Alertmanager hat noch nie etwas geschickt', () => {
	const eintragen = (werte: Partial<typeof alarm.$inferInsert> = {}) =>
		db.insert(alarm).values({ fingerabdruck: String(Math.random()), name: 'PlatteVoll', schwere: 'warning', absender: 'alertmanager', labels: { alertname: 'PlatteVoll' }, annotationen: {}, beginn: new Date(Date.now() - 3_600_000), zustand: 'feuert', meldungen: 0, ...werte }).returning();
	it('steht da, wenn ein Alarm nur aus der Liste bekannt ist', async () => {
		const aktiv = await eintragen();
		expect(await nie_gemeldet(aktiv)).toBe(false);
		await verbinden('alertmanager', 'http://127.0.0.1:9');
		expect(await nie_gemeldet(aktiv)).toBe(true);
		expect(await nie_gemeldet([])).toBe(false);
	});
	it('nicht, solange es noch kommen kann, bei stummen Alarmen, bei anderen Absendern, und nie wieder nach dem ersten', async () => {
		await verbinden('alertmanager', 'http://127.0.0.1:9');
		for (const werte of [{ beginn: new Date() }, { unterdrueckt: true }, { absender: 'schluessel:1' }]) expect(await nie_gemeldet(await eintragen(werte)), JSON.stringify(werte)).toBe(false);
		const wartet = await eintragen();
		expect(await nie_gemeldet(wartet)).toBe(true);
		await eintragen({ meldungen: 1, zustand: 'behoben', ende: new Date() });
		expect(await nie_gemeldet(wartet)).toBe(false);
	});
	it('nicht auf der Seite, wenn er sich schon mit seinem Schlüssel gemeldet hat: Dann liegt es am Weg zum Handy', async () => {
		await verbinden('alertmanager', 'http://127.0.0.1:9');
		await eintragen();
		const seite = async () => ((await aktiv_laden({ depends: () => {}, locals: { benutzer: { id: randomUUID() } } } as never)) as { nie_gemeldet: boolean }).nie_gemeldet;
		expect(await seite()).toBe(true);
		await am_schluessel_merken('schluessel:umgebung');
		expect(await seite()).toBe(false);
	});
});
