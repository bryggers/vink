import { afterEach, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { kopplung, serveradresse } from '#lib/server/ha_kopplung';
import { integration } from '#lib/server/ha_integration';
import { db } from '#lib/server/db';
import { apiSchluessel, benutzer } from '#lib/server/db/schema';
import { schluessel_aufloesen } from '#lib/server/api_schluessel';

const app = 'vink';
const post = (body: object) => new Request('https://haus.test/api/v1/home-assistant', {
	method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app, ...body })
});
const start = () => post({ action: 'start' });
const abholen = (device_code: string) => post({ action: 'redeem', device_code });
const anmelden = async (k = integration) => {
	const r = await k.anfrage(start());
	expect(r.status).toBe(200);
	expect(r.headers.get('cache-control')).toBe('no-store');
	const { user_code, device_code, expires_in } = await r.json();
	expect(user_code).toMatch(/^[0-9]{6}$/);
	expect(expires_in).toBe(300);
	const a = k.ansehen(user_code)!;
	expect(a).toEqual({ zahl: user_code, id: expect.any(String) });
	return { ...a, code: device_code as string };
};
afterEach(() => vi.useRealTimers());

it('erst nach der Bestätigung erhält genau ein Abruf einen gültigen Haushaltsschlüssel', async () => {
	const [b] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning();
	const a = await anmelden();
	expect((await integration.anfrage(abholen(a.code))).status).toBe(202);
	expect(integration.entscheiden(a.id, a.zahl, b.id)).toBe(true);
	expect(integration.entscheiden(a.id, a.zahl, b.id)).toBe(false);
	expect(await db.$count(apiSchluessel)).toBe(0);
	const antworten = await Promise.all([integration.anfrage(abholen(a.code)), integration.anfrage(abholen(a.code))]);
	expect(antworten.map((r) => r.status).sort()).toEqual([200, 410]);
	const r = antworten.find((r) => r.ok)!;
	expect(r.headers.get('cache-control')).toBe('no-store');
	const { api_key } = await r.json();
	expect(await schluessel_aufloesen(api_key)).toMatchObject({
		bereich: 'haushalt',
		freigaben: { details: false, verlauf: false, melden: true, stumm: false, wartung: false, kritisch: false, ersatzweg: false, pleje: false }
	});
	expect(await db.$count(apiSchluessel)).toBe(1);
});

it('eine Ablehnung lässt sich nicht mit einer zweiten Bestätigung übergehen', async () => {
	const a = await anmelden();
	expect(integration.entscheiden(a.id, a.zahl, null)).toBe(true);
	expect(integration.entscheiden(a.id, a.zahl, 'anna')).toBe(false);
	expect((await integration.anfrage(abholen(a.code))).status).toBe(410);
});

it('die Zahl allein gibt keinen Zugriff und zwei Anfragen lassen sich nicht vertauschen', async () => {
	const a = await anmelden();
	const b = await anmelden();
	expect(integration.entscheiden(a.id, b.zahl, 'anna')).toBe(false);
	expect((await integration.anfrage(abholen(a.zahl))).status).toBe(400);
	expect((await integration.anfrage(abholen('f'.repeat(64)))).status).toBe(410);
	expect((await integration.anfrage(abholen(a.code))).status).toBe(202);
});

it('nach fünf Minuten verfallen offene und schon erlaubte Anfragen', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const a = await anmelden();
	const b = await anmelden();
	integration.entscheiden(a.id, a.zahl, 'anna');
	vi.setSystemTime(Date.now() + 300_000);
	expect(integration.entscheiden(b.id, b.zahl, 'anna')).toBe(false);
	expect((await integration.anfrage(abholen(a.code))).status).toBe(410);
});

it('wer inzwischen entfernt wurde, kann keinen Zugriff mehr erteilen', async () => {
	const [b] = await db.insert(benutzer).values({ benutzername: 'ben', anzeigename: 'Ben' }).returning();
	const a = await anmelden();
	integration.entscheiden(a.id, a.zahl, b.id);
	await db.update(benutzer).set({ entferntAm: new Date() }).where(eq(benutzer.id, b.id));
	expect((await integration.anfrage(abholen(a.code))).status).toBe(409);
});

it('zu viele Anfragen sperren nur neue Starts und geben den Platz wieder frei', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const k = kopplung(app, async () => null);
	const a = await anmelden(k);
	for (let i = 1; i < 10; i++) await k.anfrage(start());
	expect((await k.anfrage(start())).status).toBe(429);
	expect((await k.anfrage(abholen(a.code))).status).toBe(202);
	vi.setSystemTime(Date.now() + 60_000);
	expect((await k.anfrage(start())).status).toBe(200);
});

it('falsche App und Formularanfragen starten keine Kopplung', async () => {
	expect((await integration.anfrage(post({ app: 'andere', action: 'start' }))).status).toBe(400);
	const r = new Request('https://haus.test', { method: 'POST', body: 'action=start' });
	expect((await integration.anfrage(r)).status).toBe(415);
});

it.each(['127.0.0.1', '127.0.0.2', 'localhost', 'haus.localhost', '[::1]', '0.0.0.0'])('schlägt %s nicht für einen anderen Rechner vor', (host) => {
	expect(serveradresse(new URL(`http://${host}:3100`))).toBeNull();
});

it('schlägt nur die Basisadresse mit Port vor, ohne Pfad und Zahl', () => {
	expect(serveradresse(new URL('https://haus.example.net:3100/home-assistant?code=123456'))).toBe('https://haus.example.net:3100');
});
