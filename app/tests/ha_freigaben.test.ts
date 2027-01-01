/** Von der Freigabe am Gerät bis zu den Antworten an Home Assistant, mit dem echten Einlass. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { POST as eingang } from '../src/routes/eingang/+server';
import { handle } from '../src/hooks.server';
import { actions as bestaetigen } from '../src/routes/home-assistant/+page.server';
import { actions as verwalten } from '../src/routes/einstellungen/schluessel/+page.server';
import { GET as info } from '../src/routes/api/v1/info/+server';
import { GET as alarme, PUT as melden } from '../src/routes/api/v1/alarme/+server';
import { GET as einzeln } from '../src/routes/api/v1/alarme/[id]/+server';
import { GET as stumm, POST as schalten } from '../src/routes/api/v1/stumm/+server';
import { DELETE as aufheben } from '../src/routes/api/v1/stumm/[id]/+server';
import { POST as beginnen, DELETE as beenden } from '../src/routes/api/v1/wartung/+server';
import { GET as ereignisse } from '../src/routes/api/v1/ereignisse/+server';
import { GET as verbund, POST as verbinden } from '../src/routes/api/v1/verbund/+server';
import { DELETE as trennen } from '../src/routes/api/v1/verbund/[app]/+server';
import { freigaben_stand, STANDARD_FREIGABEN, type Freigaben } from '#lib/freigaben';
import { ersatz_ohne_zuordnung, freigaben_sichern, schluessel_anlegen, schluessel_aufloesen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { integration } from '#lib/server/ha_integration';
import { db } from '#lib/server/db';
import { benutzer } from '#lib/server/db/schema';
import { melden as ansagen } from '#lib/server/live';
import { ha_annehmen } from '#lib/server/verbund';
import { zugang } from '#lib/server/verbindungen';
import { gegenstelle, leeren } from './hilfe';

const basis = 'https://vink.example.org';
const neu = (rechte: Partial<Freigaben> = {}) => schluessel_anlegen({ name: 'Home Assistant', bereich: 'haushalt', freigaben: { ...STANDARD_FREIGABEN, ...rechte } });
type Zugang = Awaited<ReturnType<typeof neu>>;
let ha: Zugang;
let voll: Zugang;
beforeEach(async () => {
	await leeren();
	vi.spyOn(console, 'log').mockImplementation(() => {});
	ha = await neu();
	voll = await schluessel_anlegen({ name: 'Home Assistant', bereich: 'haushalt' });
});

async function anfrage(wer: Zugang, ziel: unknown, pfad: string, method = 'GET', daten?: object) {
	const url = new URL(pfad.startsWith('/') ? pfad : '/api/v1/' + pfad, basis);
	const request = new Request(url, { method, headers: { authorization: 'Bearer ' + wer.klartext, 'content-type': 'application/json' }, body: JSON.stringify(daten) });
	const id = url.pathname.split('/').at(-1);
	const event = { url, request, params: { id, app: id }, locals: {} };
	return (handle as unknown as (o: object) => Promise<Response>)({ event, resolve: ziel });
}

const stand = (wer: Zugang, ...namen: string[]) => anfrage(wer, melden, 'alarme', 'PUT', {
	alarme: namen.map((name) => {
		const [alertname, severity] = name.split(':');
		return { labels: { alertname, severity, ort: 'Keller' }, annotations: { summary: 'Wasser im Keller', description: 'Unter dem Fenster' } };
	})
});
const liste = async (wer: Zugang) => (await anfrage(wer, alarme, 'alarme')).json();
const stummschalten = (wer: Zugang, wahl: object) => anfrage(wer, schalten, 'stumm', 'POST', { minuten: 30, ...wahl });
const wartung = (wer: Zugang, auch_kritisches = false) => anfrage(wer, beginnen, 'wartung', 'POST', { minuten: 30, anlass: 'Umbau', auch_kritisches });
const formular = (aktion: unknown, felder: Record<string, string>, locals = {}) => {
	const request = new Request(basis, { method: 'POST', body: new URLSearchParams(felder) });
	return (aktion as (e: unknown) => Promise<any>)({ request, locals });
};

it('übernimmt nur die Auswahl der angemeldeten Person, auch wenn Home Assistant mehr anfordert', async () => {
	const [b] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna' }).returning();
	const rufen = (action: string, device_code?: string) => integration.anfrage(new Request(basis, {
		method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ app: 'vink', action, device_code, freigaben: { details: true } })
	}));
	const { device_code, user_code } = await (await rufen('start')).json();
	const a = integration.ansehen(user_code)!;
	expect(await formular(bestaetigen.default, { ...a, wahl: 'ja', wartung: 'on', stumm: 'false' }, { benutzer: b })).toEqual({ erlaubt: true });
	const { api_key } = await (await rufen('redeem', device_code)).json();
	expect((await schluessel_aufloesen(api_key))?.freigaben).toEqual({ ...STANDARD_FREIGABEN, melden: false, wartung: true });
});

it('schränkt auch einen von Hand für Home Assistant angelegten Schlüssel ein, volle Schlüssel bleiben unverändert', async () => {
	const { klartext } = await formular(verwalten.anlegen, { wofuer: 'home_assistant', bereich: 'haushalt', name: 'Wohnung', stumm: 'on' });
	expect((await schluessel_aufloesen(klartext))?.freigaben).toEqual({ ...STANDARD_FREIGABEN, stumm: true, melden: false });
	expect(await (await anfrage(voll, info, 'info')).json()).not.toHaveProperty('freigaben');
	expect(await (await anfrage(ha, info, 'info')).json()).toMatchObject({ bereich: 'haushalt', freigaben: STANDARD_FREIGABEN });
});

it('lässt nur eigene Meldungen zu und behält die Zahlen samt Gültigkeit', async () => {
	await stand(voll, 'Wasser:critical');
	await stand(ha, 'Fenster');
	const { zahlen, alarme } = await liste(ha);
	expect(zahlen).toMatchObject({ alle: 2, laut: 2, kritisch: 1, gilt: true, stand_um: expect.any(String) });
	expect(alarme.map((a: { von_dir: boolean }) => a.von_dir)).toEqual([false, true]);
	expect(alarme[0]).toEqual({
		id: 1, schwere: 'critical', zustand: 'feuert', stumm: false, beginn: expect.any(String), ende: null, von_dir: false, name: '', titel: '', labels: {}
	});
	expect((await (await anfrage(ha, einzeln, 'alarme/1')).json()).alarm).toEqual(alarme[0]);
	expect((await stand(ha)).status).toBe(200);
	expect((await liste(voll)).alarme).toMatchObject([{ name: 'Wasser' }]);
	expect((await stand(await neu({ melden: false }), 'Licht')).status).toBe(403);
});

it.each([['/metrics', 'GET'], ['/eingang', 'POST'], ['anklopfen', 'POST'], ['home-assistant', 'POST'], ['neu', 'GET']])('öffnet keinen weiteren Weg über %s', async (pfad, methode) => {
	const alle = await neu({ details: true, verlauf: true, stumm: true, wartung: true, kritisch: true, ersatzweg: true, pleje: true });
	expect((await anfrage(alle, () => new Response(), pfad, methode)).status).toBe(403);
});

it('trennt Verlauf und Details auch beim einzelnen Alarm', async () => {
	await stand(voll, 'Wasser');
	const details = await neu({ details: true });
	expect((await liste(details)).alarme[0]).toMatchObject({ name: 'Wasser', text: 'Unter dem Fenster', labels: { ort: 'Keller' }, pfad: '/alarm/1' });
	await stand(voll);
	expect((await anfrage(details, alarme, 'alarme?zustand=alle')).status).toBe(403);
	expect((await anfrage(details, einzeln, 'alarme/1')).status).toBe(403);
	const verlauf = await neu({ verlauf: true });
	const { alarme: alt } = await (await anfrage(verlauf, alarme, 'alarme?zustand=alle')).json();
	expect(alt).toMatchObject([{ name: '', zustand: 'behoben', ende: expect.any(String) }]);
	expect((await (await anfrage(verlauf, einzeln, 'alarme/1')).json()).alarm).toEqual(alt[0]);
});

it('zeigt den Stand von Wartung und Stummschaltungen ohne Anlass, Titel oder Absender', async () => {
	await wartung(voll);
	const s = await (await anfrage(ha, stumm, 'stumm')).json();
	expect(s.wartung).toEqual({ bis: expect.any(String), auch_kritisches: false });
	expect(s.stumm).toEqual([{ id: expect.any(String), von: expect.any(String), bis: expect.any(String), geplant: false, wartung: true }]);
	const id = s.stumm[0].id;
	expect((await anfrage(await neu({ stumm: true }), aufheben, 'stumm/' + id, 'DELETE')).status).toBe(403);
	expect((await anfrage(ha, beenden, 'wartung', 'DELETE')).status).toBe(403);
	expect((await (await anfrage(await neu({ wartung: true }), beenden, 'wartung', 'DELETE')).json()).beendet).toBe(true);
});

it('verlangt jeweils die Aktion und für kritische Wartung beide Freigaben', async () => {
	const kritisch = await neu({ kritisch: true });
	expect((await stummschalten(kritisch, { name: 'Wasser' })).status).toBe(403);
	expect((await wartung(kritisch, true)).status).toBe(403);
	const darf = await neu({ wartung: true });
	expect((await wartung(darf, true)).status).toBe(403);
	expect((await wartung(darf)).status).toBe(200);
	expect((await wartung(await neu({ wartung: true, kritisch: true }), true)).status).toBe(200);
});

it('schützt Kritisches einzeln, über eine andere Meldung der Gruppe und über den Namen', async () => {
	await stand(voll, 'Wasser:warning', 'Wasser:page');
	const s = await neu({ stumm: true });
	for (const wahl of [{ alarm_id: 2 }, { alarm_id: 1, umfang: 'alle' }, { name: 'Wasser' }]) {
		expect((await stummschalten(s, wahl)).status).toBe(403);
	}
	expect((await stummschalten(s, { alarm_id: 1 })).status).toBe(200);
	expect((await stummschalten(await neu({ stumm: true, kritisch: true }), { alarm_id: 2 })).status).toBe(200);
});

it.each([{ alarm_id: 1 }, { alarm_id: 1, umfang: 'alle' }, { name: 'Wasser' }])('lässt künftige kritische Alarme laut bei %j', async (wahl) => {
	await stand(voll, 'Wasser');
	const s = await neu({ stumm: true });
	const r = await stummschalten(s, wahl);
	expect(r.status).toBe(200);
	await stand(voll, 'Wasser', 'Wasser: SeV1 ');
	expect((await liste(ha)).zahlen).toMatchObject({ alle: 2, kritisch: 1, stumm: 1 });
	const pfad = 'stumm/' + (await r.json()).id;
	expect((await anfrage(ha, aufheben, pfad, 'DELETE')).status).toBe(403);
	expect((await anfrage(s, aufheben, pfad, 'DELETE')).status).toBe(200);
});

it('erlaubt getrennt nur den jeweiligen Teil des Verbunds', async () => {
	expect((await anfrage(ha, verbund, 'verbund')).status).toBe(403);
	const p = await neu({ pleje: true });
	const h = await neu({ ersatzweg: true });
	for (const [wer, app] of [[p, 'home_assistant'], [h, 'pleje']] as const) {
		expect(await (await anfrage(wer, verbund, 'verbund')).json()).not.toHaveProperty(app);
		expect((await anfrage(wer, verbinden, 'verbund', 'POST', { app })).status).toBe(403);
		expect((await anfrage(wer, trennen, 'verbund/' + app, 'DELETE')).status).toBe(403);
	}
	expect((await anfrage(p, verbinden, 'verbund', 'POST', { app: 'pleje', url: basis, schluessel: 'test', brauche_schluessel: true })).status).toBe(403);
	expect((await anfrage(p, trennen, 'verbund/pleje', 'DELETE')).status).toBe(200);
	expect((await anfrage(h, verbinden, 'verbund', 'POST', { app: 'home_assistant' })).status).toBe(200);
});

it('wendet die aktuellen Freigaben auch auf den ausgehenden Ersatzweg an', async () => {
	const g = await gegenstelle(() => ({ status: 200 }));
	try {
		const s = await neu({ ersatzweg: true, details: true });
		const daten = { app: 'home_assistant', ersatz_url: g.url + '/hook' };
		expect((await anfrage(ha, verbinden, 'verbund', 'POST', daten)).status).toBe(403);
		expect(g.anfragen).toHaveLength(0);
		expect((await anfrage(s, verbinden, 'verbund', 'POST', daten)).status).toBe(200);
		await stand(voll, 'Wasser');
		expect(g.anfragen[1].koerper).toContain('Keller');
		await freigaben_sichern(s.id, 'details,melden,ersatzweg', { ...STANDARD_FREIGABEN, ersatzweg: true });
		await stand(voll, 'Wasser', 'Rauch:page');
		expect(JSON.parse(g.anfragen[2].koerper)).toEqual({
			version: '4', status: 'firing', commonLabels: { severity: 'critical' }, groupLabels: {}, commonAnnotations: {},
			alerts: [{ status: 'firing', labels: { severity: 'critical' }, annotations: {} }]
		});
		await freigaben_sichern(s.id, 'melden,ersatzweg', STANDARD_FREIGABEN);
		expect(await zugang('ersatz')).toBeNull();
		await stand(voll, 'Wasser', 'Rauch:page', 'Licht');
		expect(g.anfragen).toHaveLength(3);
	} finally {
		await g.zu();
	}
});

it('nimmt für den anonymen Ersatzweg die Schwere der noch offenen Alarme', async () => {
	const g = await gegenstelle(() => ({ status: 200 }));
	try {
		const s = await neu({ ersatzweg: true });
		await ha_annehmen({ link: null, ersatz_url: g.url + '/hook', ersetzen: false }, basis, s.id);
		const kritisch = { labels: { alertname: 'Wasser', severity: 'critical' }, startsAt: '2026-12-01T10:00:00Z' };
		const warnung = { labels: { alertname: 'Wasser', severity: 'warning' }, startsAt: '2026-12-01T11:00:00Z' };
		await anfrage(voll, eingang, '/eingang', 'POST', { alerts: [kritisch] });
		const ende = { ...kritisch, status: 'resolved', endsAt: '2026-12-01T11:00:00Z' };
		await anfrage(voll, eingang, '/eingang', 'POST', { alerts: [ende, warnung] });
		expect(JSON.parse(g.anfragen.at(-1)!.koerper)).toMatchObject({
			status: 'firing', commonLabels: { severity: 'warning' },
			alerts: [{ status: 'resolved' }, { status: 'firing' }]
		});
	} finally {
		await g.zu();
	}
});

it('liefert auch Grafana mit freigegebenen Details im Webhook-Format von Home Assistant', async () => {
	const g = await gegenstelle(() => ({ status: 200 }));
	try {
		const s = await neu({ ersatzweg: true, details: true });
		await ha_annehmen({ link: null, ersatz_url: g.url + '/hook', ersetzen: false }, basis, s.id);
		const alarm = { status: 'firing', labels: { alertname: 'Wasser' }, annotations: { summary: 'Wasser im Keller' } };
		await anfrage(voll, eingang, '/eingang', 'POST', { version: '1', status: 'firing', alerts: [alarm] });
		expect(JSON.parse(g.anfragen.at(-1)!.koerper)).toMatchObject({ version: '4', status: 'firing', alerts: [alarm] });
	} finally {
		await g.zu();
	}
});

it('ein Widerruf entfernt nur den Ersatzweg des betroffenen Schlüssels', async () => {
	const g = await gegenstelle(() => ({ status: 200 }));
	try {
		const s = await neu({ ersatzweg: true });
		await anfrage(s, verbinden, 'verbund', 'POST', { app: 'home_assistant', ersatz_url: g.url + '/hook' });
		await schluessel_widerrufen(ha.id);
		expect(await zugang('ersatz')).not.toBeNull();
		await schluessel_widerrufen(s.id);
		expect(await zugang('ersatz')).toBeNull();
	} finally {
		await g.zu();
	}
});

const nachricht = () => ansagen({ art: 'mitteilung', daten: {
	art: 'alarm', name: 'Wasser', titel: 'Wasser im Keller', text: 'Unter dem Fenster', schwere: 'critical', feuernd: 1, behoben: 0, alarm_ids: [1]
} });

it('schließt beim Sichern nur diesen Strom und sendet nach dem Neuverbinden keine Texte mehr', async () => {
	const lesen = async (s: Zugang) => {
		const r = await anfrage(s, ereignisse, 'ereignisse');
		const leser = r.body!.pipeThrough(new TextDecoderStream()).getReader();
		expect((await leser.read()).value).toContain('retry:');
		return leser;
	};
	const alt = await lesen(voll);
	const anderer = await lesen(ha);
	nachricht();
	expect((await alt.read()).value).toContain('Wasser');
	await anderer.read();
	expect(await formular(verwalten.freigaben, { id: voll.id, vorher: 'voll' })).toEqual({ gesichert: true });
	expect((await alt.read()).done).toBe(true);
	const aktualisiert = await lesen(voll);
	nachricht();
	for (const leser of [anderer, aktualisiert]) {
		const daten = JSON.parse((await leser.read()).value!.split('data: ')[1]);
		expect(daten).toEqual({ art: 'alarm', schwere: 'critical', feuernd: 1, behoben: 0, alarm_ids: [1] });
		await leser.cancel();
	}
	expect((await stand(voll, 'Wasser')).status).toBe(403);
});

it('lässt zwischen Einlass und Öffnen entzogene Details auch beim ersten Ereignis weg', async () => {
	const schluessel = await schluessel_aufloesen(voll.klartext);
	await freigaben_sichern(voll.id, 'voll', STANDARD_FREIGABEN);
	const url = new URL(basis);
	const r = (ereignisse as unknown as (e: RequestEvent) => Response)({ request: new Request(url), url, locals: { schluessel } } as RequestEvent);
	nachricht();
	expect(await r.text()).not.toContain('Wasser');
});

it('ein veraltetes Blatt überschreibt keine Freigaben und macht aus einem Meldeschlüssel keinen Haushaltsschlüssel', async () => {
	const vorher = freigaben_stand(STANDARD_FREIGABEN);
	await freigaben_sichern(ha.id, vorher, { ...STANDARD_FREIGABEN, melden: false });
	await expect(freigaben_sichern(ha.id, vorher, STANDARD_FREIGABEN)).rejects.toMatchObject({ status: 409 });
	const s = await schluessel_anlegen({ name: 'App', bereich: 'melden' });
	await expect(freigaben_sichern(s.id, 'voll', STANDARD_FREIGABEN)).rejects.toMatchObject({ status: 403 });
});

it.each([true, false])('stellt einen älteren Ersatzweg erst nach dem Hinweis im Formular um, Freigabe %s', async (ersatzweg) => {
	const g = await gegenstelle(() => ({ status: 200 }));
	try {
		await ha_annehmen({ link: null, ersatz_url: g.url + '/hook', ersetzen: false }, basis);
		expect(await ersatz_ohne_zuordnung()).toBe(true);
		const auswahl = { ...STANDARD_FREIGABEN, ersatzweg };
		await expect(freigaben_sichern(voll.id, 'voll', auswahl)).rejects.toMatchObject({ status: 409 });
		await freigaben_sichern(voll.id, 'voll', auswahl, true);
		expect(await ersatz_ohne_zuordnung()).toBe(false);
		if (ersatzweg) {
			expect((await zugang('ersatz'))?.ersatzSchluessel).toBe(voll.id);
			await stand(ha, 'Wasser');
			expect(g.anfragen[1].koerper).not.toContain('Keller');
		} else expect(await zugang('ersatz')).toBeNull();
	} finally {
		await g.zu();
	}
});

it('behält den Ersatzweg beim Anmelden eines zweiten Home Assistant und beim Entfernen des ersten nach einem Wechsel', async () => {
	const g = await gegenstelle(() => ({ status: 200 }));
	try {
		const eins = await neu({ ersatzweg: true });
		const zwei = await neu({ ersatzweg: true });
		const weg = (wer: Zugang, pfad?: string, ersetzen = false) =>
			anfrage(wer, verbinden, 'verbund', 'POST', { app: 'home_assistant', ersatz_url: pfad && g.url + pfad, ersetzen });
		expect((await weg(eins, '/eins')).status).toBe(200);
		await weg(zwei);
		expect((await zugang('ersatz'))?.ersatzSchluessel).toBe(eins.id);
		expect((await weg(zwei, '/zwei')).status).toBe(409);
		expect((await weg(zwei, '/zwei', true)).status).toBe(200);
		await anfrage(eins, trennen, 'verbund/home_assistant', 'DELETE');
		expect((await zugang('ersatz'))?.ersatzSchluessel).toBe(zwei.id);
		expect((await weg(zwei)).status).toBe(200);
		expect(await zugang('ersatz')).toBeNull();
	} finally {
		await g.zu();
	}
});
