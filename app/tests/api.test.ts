/** Die Schnittstelle für Programme (docs/api.md): Alarme, Stummschalten, Wartung, Ereignisse. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { GET as alarme, PUT as alarme_melden } from '../src/routes/api/v1/alarme/+server';
import { GET as ein_alarm } from '../src/routes/api/v1/alarme/[id]/+server';
import { GET as ereignisse } from '../src/routes/api/v1/ereignisse/+server';
import { GET as info } from '../src/routes/api/v1/info/+server';
import { GET as stumm, POST as stummschalten } from '../src/routes/api/v1/stumm/+server';
import { DELETE as stumm_aufheben } from '../src/routes/api/v1/stumm/[id]/+server';
import { DELETE as wartung_beenden, POST as wartung_beginnen } from '../src/routes/api/v1/wartung/+server';
import { GET as verbund, POST as verbinden } from '../src/routes/api/v1/verbund/+server';
import { DELETE as verbund_trennen } from '../src/routes/api/v1/verbund/[app]/+server';
import { schluessel_anlegen, schluessel_aufloesen, type SchluesselBereich, type Treffer } from '#lib/server/api_schluessel';
import { db } from '#lib/server/db';
import { benutzer } from '#lib/server/db/schema';
import { stand_uebernehmen } from '#lib/server/eingang';
import { alarm_stummschalten } from '#lib/server/alarm_stumm';
import { pleje_zugang } from '#lib/server/verbund';
import { falsches_pleje, SCHLUESSEL } from './falsches_pleje';
import { leeren } from './hilfe';

const VINK = 'https://vink.example.net';
let ha: Treffer;

async function schluessel(name: string, bereich: SchluesselBereich = 'haushalt'): Promise<Treffer> {
	return (await schluessel_aufloesen((await schluessel_anlegen({ name, bereich })).klartext))!;
}

/** Ruft einen Weg auf, wie es hooks.server.ts nach dem Einlass täte. */
async function ruf(weg: unknown, o: { pfad?: string; koerper?: unknown; params?: Record<string, string>; als?: Treffer; kopf?: Record<string, string> } = {}) {
	const url = new URL(o.pfad ?? '/api/v1/', VINK);
	const request = new Request(url, { headers: o.kopf, ...(o.koerper === undefined ? {} : { method: 'POST', body: typeof o.koerper === 'string' ? o.koerper : JSON.stringify(o.koerper) }) });
	const r = await (weg as (e: RequestEvent) => Promise<Response>)({ request, url, params: o.params ?? {}, locals: { schluessel: o.als ?? ha } } as unknown as RequestEvent);
	return { status: r.status, daten: (await r.json()) as Record<string, any> };
}

const melden = (als: Treffer, ...alarme: { name: string; schwere?: string; id?: string }[]) =>
	ruf(alarme_melden, {
		als,
		koerper: { alarme: alarme.map((a) => ({ labels: { alertname: a.name, severity: a.schwere ?? 'warning', id: a.id ?? '1' }, annotations: { summary: `${a.name} gemeldet`, description: `${a.name} ${a.id ?? '1'}` } })) }
	});

beforeEach(async () => {
	await leeren();
	vi.spyOn(console, 'log').mockImplementation(() => {});
	ha = await schluessel('Home Assistant');
});

describe('Alarme', () => {
	it('zählt laut und stumm getrennt und sagt, was von einem selbst kommt', async () => {
		const pleje = await schluessel('Pleje', 'melden');
		await melden(ha, { name: 'Rauch', schwere: 'critical' }, { name: 'Batterie', id: 'a' });
		await melden(pleje, { name: 'Pflege' });
		await ruf(stummschalten, { koerper: { name: 'Batterie', minuten: 10 } });

		const { daten } = await ruf(alarme);
		expect(daten.zahlen).toEqual({ alle: 3, laut: 2, kritisch: 1, warnung: 1, info: 0, stumm: 1, gilt: true, stand_um: expect.any(String) });
		expect(daten.alarme.map((a: any) => [a.name, a.stumm, a.von_dir])).toEqual([
			['Rauch', false, true],
			['Pflege', false, false],
			['Batterie', true, true]
		]);
		expect(daten.alarme[0]).toMatchObject({ titel: 'Rauch gemeldet', text: 'Rauch 1', schwere: 'critical', zustand: 'feuert', ende: null, link: `${VINK}/alarm/${daten.alarme[0].id}`, pfad: `/alarm/${daten.alarme[0].id}` });
	});

	it('zeigt mit zustand=alle auch Behobenes, die Zahlen gelten trotzdem für jetzt', async () => {
		await melden(ha, { name: 'Rauch' });
		await melden(ha);
		const { daten } = await ruf(alarme, { pfad: '/api/v1/alarme?zustand=alle&tage=1' });
		expect(daten.zahlen.alle).toBe(0);
		expect(daten.alarme).toMatchObject([{ name: 'Rauch', zustand: 'behoben', ende: expect.any(String) }]);
		expect((await ruf(alarme, { pfad: '/api/v1/alarme?zustand=quatsch' })).status).toBe(400);
		expect((await ruf(alarme, { pfad: '/api/v1/alarme?zustand=alle&tage=999' })).status).toBe(400);
	});

	it('zeigt mit zustand=alle auch, was schon länger feuert', async () => {
		await stand_uebernehmen('schluessel:x', [{ labels: { alertname: 'Alt' }, annotations: {}, startsAt: '2026-01-01T00:00:00Z', generatorURL: null }]);
		expect((await ruf(alarme, { pfad: '/api/v1/alarme?zustand=alle&tage=1' })).daten.alarme.map((a: any) => a.name)).toEqual(['Alt']);
	});

	it('einzeln, sonst 404', async () => {
		await melden(ha, { name: 'Rauch' });
		const id = (await ruf(alarme)).daten.alarme[0].id;
		expect((await ruf(ein_alarm, { params: { id: String(id) } })).daten.alarm.name).toBe('Rauch');
		expect((await ruf(ein_alarm, { params: { id: '4711' } })).status).toBe(404);
		expect((await ruf(ein_alarm, { params: { id: 'x' } })).status).toBe(400);
	});
});

describe('Für Programme heißt alles weiter, wie es heißt, auch wenn die Seiten andere Wörter nehmen', () => {
	it('der Zustand, der Benutzername, die Sätze bei Fehlern, gewöhnliche Leerzeichen', async () => {
		await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna Muster', oidcSub: 'a' });
		await melden(ha, { name: 'Rauch', schwere: 'critical' }, { name: 'Batterie' });
		await alarm_stummschalten({ name: 'Batterie', labels: {} }, 'alle', new Date(Date.now() + 3600_000), 'anna');

		const [liste, schaltungen] = [await ruf(alarme), await ruf(stumm)];
		expect(liste.daten.alarme.map((a: any) => a.zustand)).toEqual(['feuert', 'feuert']);
		expect(schaltungen.daten.stumm.map((s: any) => s.wer)).toEqual(['anna']);
		const saetze = [await ruf(ein_alarm, { params: { id: '4711' } }), await ruf(stumm_aufheben, { params: { id: '11111111-1111-4111-8111-111111111111' } }), await ruf(alarme, { pfad: '/api/v1/alarme?zustand=aktiv' })];
		expect(saetze.map((s) => s.daten.fehler)).toEqual(['Diesen Alarm gibt es nicht (mehr).', 'Diese Stummschaltung gibt es nicht (mehr).', '„zustand“ kennt nur feuert und alle.']);
		expect(JSON.stringify([liste, schaltungen, await ruf(info), ...saetze])).not.toContain('\u00a0');
	});
});

describe('Stummschalten', () => {
	it('einen, und wieder laut', async () => {
		await melden(ha, { name: 'Batterie', id: 'a' }, { name: 'Batterie', id: 'b' });
		const [a] = (await ruf(alarme)).daten.alarme;
		const s = await ruf(stummschalten, { koerper: { alarm_id: a.id, minuten: 60 } });
		expect(new Date(s.daten.bis).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
		expect((await ruf(alarme)).daten.zahlen).toMatchObject({ laut: 1, stumm: 1 });
		expect((await ruf(stumm)).daten).toMatchObject({ wartung: null, stumm: [{ id: s.daten.id, titel: 'Batterie gemeldet', geplant: false, wartung: false, wer: 'Home Assistant' }] });

		expect((await ruf(stumm_aufheben, { params: { id: s.daten.id } })).daten).toEqual({ id: s.daten.id, aufgehoben: true });
		expect((await ruf(alarme)).daten.zahlen).toMatchObject({ laut: 2, stumm: 0 });
		expect((await ruf(stumm_aufheben, { params: { id: s.daten.id } })).status).toBe(404);
	});

	it('läuft sie schon so lange, ändert sich nichts. Ein behobener Alarm wird nicht mehr stumm, auch wenn seine Schaltung noch läuft', async () => {
		await melden(ha, { name: 'Rauch' });
		const [a] = (await ruf(alarme)).daten.alarme;
		const s = await ruf(stummschalten, { koerper: { alarm_id: a.id, minuten: 60 } });
		expect((await ruf(stummschalten, { koerper: { alarm_id: a.id, minuten: 30 } })).daten).toEqual(s.daten);
		expect((await ruf(stumm)).daten.stumm).toHaveLength(1);

		await melden(ha);
		expect((await ruf(stummschalten, { koerper: { alarm_id: a.id, minuten: 30 } })).status).toBe(409);
	});

	it('alle dieser Art, auch künftige', async () => {
		await ruf(stummschalten, { koerper: { alarm_id: null, name: 'Batterie', minuten: 5 } });
		await melden(ha, { name: 'Batterie', id: 'neu' }, { name: 'Rauch' });
		expect((await ruf(alarme)).daten.zahlen).toMatchObject({ laut: 1, stumm: 1 });
	});

	it('lehnt Unklares ab', async () => {
		await melden(ha, { name: 'Rauch' });
		const [a] = (await ruf(alarme)).daten.alarme;
		for (const koerper of [{}, { minuten: 5 }, { alarm_id: a.id }, { alarm_id: a.id, name: 'Rauch', minuten: 5 }, { alarm_id: a.id, minuten: 0 }, { alarm_id: a.id, minuten: 5, umfang: 'halb' }, { alarm_id: null, minuten: 5 }, '[]', '{']) {
			expect((await ruf(stummschalten, { koerper })).status, JSON.stringify(koerper)).toBe(400);
		}
		expect((await ruf(stummschalten, { koerper: { alarm_id: 4711, minuten: 5 } })).status).toBe(404);
		await melden(ha);
		expect((await ruf(stummschalten, { koerper: { alarm_id: a.id, minuten: 5 } })).status).toBe(409);
	});
});

describe('Wartung', () => {
	it('schaltet alles stumm, nur Kritisches und Vink selbst bleiben laut', async () => {
		const bis = (await ruf(wartung_beginnen, { koerper: { minuten: 30 } })).daten.bis;
		await melden(ha, { name: 'Batterie' }, { name: 'Rauch', schwere: 'critical' }, { name: 'VinkBackupVeraltet' });
		expect((await ruf(alarme)).daten.alarme.filter((a: any) => !a.stumm).map((a: any) => a.name)).toEqual(['Rauch', 'VinkBackupVeraltet']);
		expect((await ruf(stumm)).daten.wartung).toEqual({ bis, anlass: 'Wartung', auch_kritisches: false });

		expect((await ruf(wartung_beenden)).daten).toEqual({ beendet: true });
		expect((await ruf(alarme)).daten.zahlen.stumm).toBe(0);
		expect((await ruf(wartung_beenden)).daten).toEqual({ beendet: false });
	});

	it('mit Anlass und auch für Kritisches; eine neue löst die alte ab', async () => {
		await ruf(wartung_beginnen, { koerper: { minuten: 600 } });
		await ruf(wartung_beginnen, { koerper: { minuten: 10, anlass: 'Umbau', auch_kritisches: true } });
		await melden(ha, { name: 'Rauch', schwere: 'critical' });
		expect((await ruf(alarme)).daten.zahlen).toMatchObject({ laut: 0, stumm: 1 });
		const { wartung, stumm: liste } = (await ruf(stumm)).daten;
		expect(wartung).toMatchObject({ anlass: 'Umbau', auch_kritisches: true });
		expect(liste).toMatchObject([{ titel: 'Umbau', wartung: true }]);
		for (const koerper of [{}, { minuten: 99999 }, { minuten: 5, anlass: 'A · B' }, { minuten: 5, auch_kritisches: 'ja' }]) {
			expect((await ruf(wartung_beginnen, { koerper })).status).toBe(400);
		}
	});
});

describe('Ereignisse', () => {
	async function mithoeren(tun: () => Promise<unknown>) {
		const abbruch = new AbortController();
		const url = new URL('/api/v1/ereignisse', VINK);
		const r = (await (ereignisse as unknown as (e: unknown) => Response | Promise<Response>)({ request: new Request(url, { signal: abbruch.signal }), url, locals: { schluessel: ha } })) as Response;
		expect(r.headers.get('content-type')).toBe('text/event-stream');
		const leser = r.body!.pipeThrough(new TextDecoderStream()).getReader();
		let text = '';
		const lesen = (async () => {
			for (;;) {
				const { value, done } = await leser.read();
				if (done) return;
				text += value;
			}
		})();
		await tun();
		await new Promise((f) => setTimeout(f, 20));
		abbruch.abort();
		await lesen;
		return [...text.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map(([, name, daten]) => ({ name, daten: JSON.parse(daten) }));
	}

	it('melden genau das, was aufs Handy geht', async () => {
		const e = await mithoeren(async () => {
			await melden(ha, { name: 'Batterie', id: 'a' });
			await melden(ha, { name: 'Batterie', id: 'a' });
			await melden(ha);
		});
		const m = e.filter((x) => x.name === 'mitteilung').map((x) => x.daten);
		expect(m).toEqual([
			{ art: 'alarm', name: 'Batterie', titel: 'Batterie gemeldet', text: 'Batterie a', schwere: 'warning', feuernd: 1, behoben: 0, alarm_ids: [1], link: `${VINK}/alarm/1` },
			{ art: 'entwarnung', name: 'Batterie', titel: 'Behoben: Batterie gemeldet', text: 'Batterie a', schwere: 'warning', feuernd: 0, behoben: 1, alarm_ids: [1], link: `${VINK}/alarm/1` }
		]);
		expect(e.filter((x) => x.name === 'alarme').length).toBeGreaterThan(0);
	});

	it('schweigen über Stummgeschaltetes', async () => {
		await ruf(stummschalten, { koerper: { name: 'Batterie', minuten: 5 } });
		const e = await mithoeren(() => melden(ha, { name: 'Batterie' }));
		expect(e.filter((x) => x.name === 'mitteilung')).toEqual([]);
	});
});

describe('Info und Verbund', () => {
	it('nennt den Bereich des Schlüssels', async () => {
		expect((await ruf(info)).daten).toMatchObject({ app: 'vink', bereich: 'haushalt', link: VINK, funktionen: { pleje: false, home_assistant: false } });
	});

	it('Home Assistant an- und abmelden', async () => {
		expect((await ruf(verbinden, { koerper: { app: 'home_assistant', link: 'https://ha.example.net' } })).daten).toMatchObject({ app: 'vink', gegenseitig: true });
		expect((await ruf(info)).daten.funktionen.home_assistant).toBe(true);
		expect((await ruf(verbund)).daten).toEqual({
			pleje: { stand: 'aus', url: null, gegenseitig: false, melden: null, instanz_id: null },
			home_assistant: { stand: 'verbunden', url: 'https://ha.example.net', ersatzweg: false }
		});
		expect((await ruf(verbinden, { koerper: { app: 'styr' } })).status).toBe(400);
		expect((await ruf(verbinden, { koerper: { app: 'pleje', url: 'https://pleje.example.net' } })).status).toBe(400);

		// Ein Schlüssel zum Melden darf nur die eigene Verbindung sehen und trennen.
		const fremd = { ...(await schluessel('Pleje', 'melden')), fuer: 'pleje' };
		expect((await ruf(verbund, { als: fremd })).daten).toEqual({ pleje: { stand: 'aus', url: null, gegenseitig: false, melden: null, instanz_id: null } });
		expect((await ruf(verbund_trennen, { params: { app: 'home_assistant' }, als: fremd })).status).toBe(403);
		expect((await ruf(verbund_trennen, { params: { app: 'pleje' }, als: fremd })).status).toBe(200);
		expect((await ruf(verbund_trennen, { params: { app: 'home_assistant' } })).daten).toEqual({ app: 'home_assistant', getrennt: true });
		expect((await ruf(verbund)).daten.home_assistant.stand).toBe('aus');
	});

	describe('wer Plejes Verbindung ändern darf', () => {
		let p: Awaited<ReturnType<typeof falsches_pleje>>;
		beforeEach(async () => {
			p = await falsches_pleje();
			// Home Assistant vermittelt, wie es seine Integration tut.
			expect((await ruf(verbinden, { koerper: { app: 'pleje', url: p.url, schluessel: SCHLUESSEL, leihweise: true, melden: false } })).daten).toMatchObject({ gegenseitig: true });
		});
		afterEach(() => p.zu());
		const plejes = async () => (await schluessel_aufloesen(p.welt.vink!.schluessel))!;
		const abgemeldet = () => p.anfragen.filter((a) => a.methode === 'DELETE').length;

		it('Pleje selbst, mit dem Schlüssel, den Vink ihm gab, aber nur seine eigene', async () => {
			const s = await plejes();
			p.gueltig.add('pleje_neu');
			const neu = { app: 'pleje', url: p.url, schluessel: 'pleje_neu' };
			expect((await ruf(verbinden, { als: s, koerper: neu })).daten).toMatchObject({ app: 'vink', gegenseitig: true });
			expect((await pleje_zugang())!.schluessel).toBe('pleje_neu');
			expect((await ruf(verbinden, { als: s, koerper: { app: 'home_assistant', link: 'https://ha.example.net' } })).status).toBe(403);
			// Der Schlüssel von Alertmanager darf auch nur melden, gehört aber niemandem im Verbund.
			expect(await ruf(verbinden, { als: await schluessel('Alertmanager', 'melden'), koerper: neu })).toMatchObject({ status: 403, daten: { fehler: 'Dieser Schlüssel darf nur seine eigene Verbindung ändern.' } });
		});

		it('Wer Plejes Schlüssel in die Hände bekommt, führt „Pleje öffnen“ damit nicht woandershin, auch nicht mit „ersetzen“', async () => {
			const fremdes = await falsches_pleje({ instanz: 'fremd' });
			const koerper = { app: 'pleje', url: fremdes.url, schluessel: SCHLUESSEL, link: 'https://anmelden.example.net', ersetzen: true };
			expect((await ruf(verbinden, { als: await plejes(), koerper })).status).toBe(409);
			expect((await pleje_zugang())!.url).toBe(p.url);
			// Zieht das echte um, geht es weiter: Es weist sich mit seiner Kennung aus.
			fremdes.welt.instanz = 'pleje-1';
			expect((await ruf(verbinden, { als: await plejes(), koerper: { ...koerper, link: null, ersetzen: false } })).status).toBe(200);
			expect((await pleje_zugang())!.url).toBe(fremdes.url);
			await fremdes.zu();
		});

		it('trennt jemand anderes, erfährt es Pleje', async () => {
			expect((await ruf(verbund_trennen, { params: { app: 'pleje' } })).daten).toEqual({ app: 'pleje', getrennt: true });
			expect(abgemeldet()).toBe(1);
			expect(p.welt.vink).toBeNull();
		});

		it('meldet sich ein anderes Pleje ab, das Vink nie angenommen hat, bleibt die Verbindung', async () => {
			const abmelden = (instanz: string) => ruf(verbund_trennen, { params: { app: 'pleje' }, kopf: { 'x-instanz': instanz } });
			await abmelden('pleje-2');
			expect(abgemeldet()).toBe(0);
			expect(p.welt.vink).not.toBeNull();
			expect(await schluessel_aufloesen(p.welt.vink!.schluessel)).not.toBeNull();
			await abmelden('pleje-1');
			expect(await pleje_zugang()).toBeNull();
			// Auch Vink sagt dazu, wer sich abmeldet.
			expect(p.anfragen.at(-1)).toMatchObject({ methode: 'DELETE', kopf: { 'x-instanz': (await ruf(info)).daten.instanz_id } });
		});

		it('trennt Pleje selbst, gibt es keinen Rückruf', async () => {
			await ruf(verbund_trennen, { params: { app: 'pleje' }, als: await plejes() });
			expect(abgemeldet()).toBe(0);
			expect(await pleje_zugang()).toBeNull();
		});
	});

	it('gibt den Stand eines Absenders nicht als fremden aus', async () => {
		await stand_uebernehmen('schluessel:umgebung', [{ labels: { alertname: 'X' }, annotations: {}, startsAt: null, generatorURL: null }]);
		expect((await ruf(alarme)).daten.alarme[0].von_dir).toBe(false);
	});
});
