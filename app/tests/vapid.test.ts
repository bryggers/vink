/** Mit unbrauchbaren VAPID-Werten scheiterte jeder Alarm an ihnen, noch vor dem Ersatzweg. Eigene Datei: Vink prüft sie einmal je Prozess. */
import { expect, it, vi } from 'vitest';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung } from '#lib/server/db/schema';
import { stand_lesen, stand_uebernehmen, webhook_annehmen } from '#lib/server/eingang';
import { an_benutzer, push_bereit } from '#lib/server/push';
import { gegenstelle, leeren, verbinden } from './hilfe';

const VAPID = vi.hoisted(() => ({
	VAPID_PUBLIC_KEY: 'BDfakEIBTMAg_XImBcW_fZBNhs9WdhYla216RWuoh2hJHjq5Rg5IqPIqWFtEhlHAzhEBfFWGaT3xUiZmBXhkQAA',
	VAPID_PRIVATE_KEY: '2HjFjrX_g6XtR1KbNYUwhc_WFgvmKzrG3Zcst6UnOz4',
	// Ohne „mailto:“, leicht vergessen.
	VAPID_SUBJECT: 'anna@example.org'
}));
vi.mock('$app/env/private', async (echt) => ({ ...(await echt<object>()), ...VAPID }));
vi.mock('$app/env/public', async (echt) => ({ ...(await echt<object>()), ...VAPID }));

it('unbrauchbare VAPID-Werte: Der Alarm nimmt den Ersatzweg', async () => {
	await leeren();
	const fehler = vi.spyOn(console, 'error').mockImplementation(() => {});
	const ersatz = await gegenstelle(() => ({ json: {} }));
	await verbinden('ersatz', ersatz.url);
	const [b] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning();
	await db.insert(pushAnmeldung).values({ benutzerId: b.id, endpunkt: 'https://push.example.org/a', p256dh: 'p', auth: 'a' });

	const e = { version: '4', groupKey: 'k', status: 'firing' as const, groupLabels: { alertname: 'A' }, commonLabels: {}, commonAnnotations: {}, alerts: [{ status: 'firing' as const, labels: { alertname: 'A' }, annotations: {}, startsAt: '2026-12-20T10:00:00Z', endsAt: '', fingerprint: 'f' }] };
	expect(await webhook_annehmen(e, JSON.stringify(e), 'schluessel:x')).toMatchObject({ ersatz: true });
	expect(await stand_uebernehmen('schluessel:app', stand_lesen({ alarme: [{ labels: { alertname: 'B' } }] }))).toMatchObject({ neu: 1 });
	expect(ersatz.anfragen).toHaveLength(2);
	expect(push_bereit()).toBe(false);
	expect(await an_benutzer(b.id, { titel: 'Probe' })).toBe(0);
	// Einmal im Log, woran es liegt, nicht bei jedem Alarm.
	expect(fehler.mock.calls.filter((c) => String(c[0]).includes('VAPID'))).toHaveLength(1);
	fehler.mockRestore();
	await ersatz.zu();
});
