/**
 * Wettläufe und Ausfälle rund um Konten: zwei Personen entfernen sich
 * gegenseitig, die Datenbank schweigt beim Anmelden, ein Schlüssel endet,
 * während sein Strom noch offen ist.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { schluessel_anlegen, schluessel_widerrufen } from '#lib/server/api_schluessel';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { SITZUNGSDAUER_MS, sitzung_anlegen, sitzung_beenden, sitzung_pruefen, sitzungs_hash } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { benutzer, einladung, passwortLink, sitzung } from '#lib/server/db/schema';
import { einladung_anlegen, einladung_einloesen, einladung_lesen } from '#lib/server/einladung';
import { melden } from '#lib/server/live';
import { bremse_zuruecksetzen, lokal_anmelden, passwort_hashen, SPERRE_MS } from '#lib/server/passwort';
import { passwort_link_anlegen, passwort_link_lesen, passwort_neu_setzen, person_entfernen, person_zurueckholen, PersonFehler } from '#lib/server/personen';
import { passwort_aendern } from '#lib/server/profil';
import { GET as ereignisse } from '../src/routes/api/v1/ereignisse/+server';
import { GET as live } from '../src/routes/live/+server';
import { leeren } from './hilfe';

const PASSWORT = 'richtig-langes-passwort';
const NEU = 'ganz-neues-passwort';

beforeEach(async () => {
	await leeren();
	bremse_zuruecksetzen();
	konfig_setzen({ oidc: null, lokal: true });
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => konfig_setzen(undefined));

const person = async (benutzername: string) =>
	(await db.insert(benutzer).values({ benutzername, anzeigename: benutzername, passwortHash: await passwort_hashen(PASSWORT) }).returning())[0];
const dabei = async () => (await db.select().from(benutzer)).filter((b) => !b.entferntAm).map((b) => b.benutzername);

describe('Gegenseitig entfernen', () => {
	it('lässt immer jemanden übrig', async () => {
		const [anna, ben, cem] = [await person('anna'), await person('ben'), await person('cem')];
		const e = await Promise.allSettled([person_entfernen(anna.id, ben.id), person_entfernen(ben.id, cem.id), person_entfernen(cem.id, anna.id)]);
		expect((await dabei()).length).toBeGreaterThan(0);
		for (const x of e) if (x.status === 'rejected') expect(x.reason).toBeInstanceOf(PersonFehler);
	});

	it('wer selbst schon entfernt ist, entfernt niemanden mehr', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		await Promise.allSettled([person_entfernen(anna.id, ben.id), person_entfernen(ben.id, anna.id)]);
		expect(await dabei()).toHaveLength(1);
	});
});

describe('Links von Entfernten', () => {
	it('gelten nicht, auch wenn sie erst nach dem Entfernen entstehen', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		await person_entfernen(ben.id, anna.id);
		// Eine Anfrage, die beim Entfernen schon an der Anmeldung vorbei war.
		const e = await einladung_anlegen(ben.id);
		const l = await passwort_link_anlegen(anna.id, ben.id);
		expect((await einladung_lesen(e.token)).stand).toBe('unbekannt');
		expect(await einladung_einloesen(db, e.token, anna.id)).toBe(false);
		expect((await passwort_link_lesen(l.token)).stand).toBe('unbekannt');
		await expect(passwort_neu_setzen(l.token, NEU)).rejects.toBeInstanceOf(PersonFehler);
		expect((await lokal_anmelden('anna', PASSWORT, 'a')).ok).toBe(true);
	});

	it('was beim Entfernen offen war, lebt mit dem Zurückholen nicht wieder auf', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		const e = await einladung_anlegen(ben.id);
		await person_entfernen(ben.id, anna.id);
		await person_zurueckholen(ben.id, anna.id);
		expect((await einladung_lesen(e.token)).stand).toBe('unbekannt');
		expect(await db.select().from(einladung)).toHaveLength(0);
	});
});

describe('Bremse', () => {
	it('zählt nicht, wenn die Datenbank nicht antwortet', async () => {
		await person('anna');
		const s = vi.spyOn(db, 'select').mockImplementation(() => {
			throw new Error('Connection terminated');
		});
		for (let i = 0; i < 25; i++) await expect(lokal_anmelden('anna', PASSWORT, 'daheim')).rejects.toThrow(/terminated/);
		s.mockRestore();
		expect((await lokal_anmelden('anna', PASSWORT, 'daheim')).ok).toBe(true);
	});

	it('nimmt bei einem Ausfall nur den eigenen Versuch zurück', async () => {
		await person('anna');
		for (let i = 0; i < 4; i++) await lokal_anmelden('anna', 'falsch-falsch', 'daheim');
		const s = vi.spyOn(db, 'select').mockImplementation(() => {
			throw new Error('Connection terminated');
		});
		for (let i = 0; i < 3; i++) await lokal_anmelden('anna', PASSWORT, 'daheim').catch(() => undefined);
		s.mockRestore();
		expect(await lokal_anmelden('anna', 'falsch-falsch', 'daheim')).toEqual({ ok: false, grund: 'gesperrt', warten_ms: SPERRE_MS });
	});

	it('gilt auch für das bisherige Passwort beim Ändern', async () => {
		const anna = await person('anna');
		for (let i = 0; i < 4; i++) await expect(passwort_aendern(anna, `falsch-${i}-xxxxx`, NEU, undefined)).rejects.toThrow(/stimmt nicht/);
		await expect(passwort_aendern(anna, 'falsch-5-xxxxx', NEU, undefined)).rejects.toThrow(/Zu viele Fehlversuche.*15\u00a0Minuten/);
		await expect(passwort_aendern(anna, PASSWORT, NEU, undefined)).rejects.toThrow(/Zu viele Fehlversuche/);
	});
});

describe('Passwort ändern', () => {
	it('macht einen offenen Link zum neuen Passwort ungültig', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		const { token } = await passwort_link_anlegen(anna.id, ben.id);
		await passwort_aendern(anna, PASSWORT, NEU, undefined);
		expect((await passwort_link_lesen(token)).stand).toBe('unbekannt');
		expect(await db.select().from(passwortLink)).toHaveLength(0);
	});
});

describe('Sitzungen', () => {
	it('stehen nicht so in der Datenbank, wie sie im Cookie stehen', async () => {
		const anna = await person('anna');
		const { id } = await sitzung_anlegen(anna.id);
		const [z] = await db.select().from(sitzung);
		expect(z.id).toMatch(/^[0-9a-f]{64}$/);
		expect(z.id).not.toBe(id);
		expect((await sitzung_pruefen(id))?.benutzer.id).toBe(anna.id);
		// Was in der Datenbank oder in einer Sicherung steht, öffnet nichts.
		expect(await sitzung_pruefen(z.id)).toBeNull();
	});

	it('verlängern sich und enden wie bisher', async () => {
		const anna = await person('anna');
		const { id } = await sitzung_anlegen(anna.id);
		await db.update(sitzung).set({ laeuftAbAm: new Date(Date.now() + SITZUNGSDAUER_MS / 3) });
		expect((await sitzung_pruefen(id))?.verlaengert_bis).toBeInstanceOf(Date);
		expect((await sitzung_pruefen(id))?.verlaengert_bis).toBeUndefined();
		// Zwei Tage später wieder: Die 90 Tage zählen ab dem letzten Öffnen.
		await db.update(sitzung).set({ laeuftAbAm: new Date(Date.now() + SITZUNGSDAUER_MS - 2 * 86_400_000) });
		// Lässt sich das gerade nicht eintragen, gilt die Anmeldung trotzdem.
		vi.spyOn(db, 'update').mockImplementationOnce(() => ({ set: () => ({ where: () => Promise.reject(new Error('No space left on device')) }) }) as never);
		expect(await sitzung_pruefen(id)).toEqual({ benutzer: expect.objectContaining({ id: anna.id }) });
		expect((await sitzung_pruefen(id))?.verlaengert_bis).toBeInstanceOf(Date);
		const andere = await sitzung_anlegen(anna.id);
		expect(await passwort_aendern(anna, PASSWORT, NEU, id)).toBe(1);
		expect(await sitzung_pruefen(andere.id)).toBeNull();
		expect(await sitzung_pruefen(id)).not.toBeNull();
		await sitzung_beenden(id);
		expect(await sitzung_pruefen(id)).toBeNull();
	});

	it('enden alle, wenn jemand entfernt wird', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		await sitzung_anlegen(ben.id);
		await sitzung_anlegen(ben.id);
		await person_entfernen(ben.id, anna.id);
		expect(await db.select().from(sitzung).where(eq(sitzung.benutzerId, ben.id))).toHaveLength(0);
	});
});

describe('Offene Ereignisströme', () => {
	type Aufruf = Parameters<typeof ereignisse>[0];
	const oeffnen = async (get: typeof ereignisse | typeof live, locals: object) => {
		const r = await (get as typeof ereignisse)({ request: new Request('http://x/'), url: new URL('http://x/'), locals } as unknown as Aufruf);
		const leser = r.body!.pipeThrough(new TextDecoderStream()).getReader();
		await leser.read();
		return leser;
	};
	/** Liest, bis der Strom endet; `offen`, wenn er das nach 300 ms nicht tat. */
	const ende = async (leser: Awaited<ReturnType<typeof oeffnen>>) => {
		let gesehen = '';
		const zu = (async () => {
			for (;;) {
				const { done, value } = await leser.read();
				if (done) return 'zu';
				gesehen += value;
			}
		})();
		const stand = await Promise.race([zu, new Promise<string>((f) => setTimeout(() => f('offen'), 300))]);
		return { stand, gesehen };
	};
	const schluessel = async () => {
		const { id } = await schluessel_anlegen({ name: 'Sensor', bereich: 'lesen' });
		return { id, name: 'Sensor', bereich: 'lesen', fuer: null };
	};

	it('enden mit ihrem Schlüssel, andere bleiben offen', async () => {
		const [a, b] = [await schluessel(), await schluessel()];
		const [strom_a, strom_b] = [await oeffnen(ereignisse, { schluessel: a }), await oeffnen(ereignisse, { schluessel: b })];
		await schluessel_widerrufen(a.id);
		melden({ art: 'mitteilung', daten: { art: 'alarm', name: 'X', titel: 'geheim', text: '', schwere: 'info', feuernd: 1, behoben: 0, alarm_ids: [1] } });
		const e = await ende(strom_a);
		expect(e.stand).toBe('zu');
		expect(e.gesehen).not.toContain('geheim');
		const f = await ende(strom_b);
		expect(f.stand).toBe('offen');
		expect(f.gesehen).toContain('geheim');
	});

	it('enden auch, wenn der Schlüssel beim Öffnen gerade verschwand', async () => {
		const a = await schluessel();
		await schluessel_widerrufen(a.id);
		expect((await ende(await oeffnen(ereignisse, { schluessel: a }))).stand).toBe('zu');
	});

	const mit_sitzung = async (b: typeof benutzer.$inferSelect) => {
		const { id } = await sitzung_anlegen(b.id);
		return { cookie: id, locals: { benutzer: b, sitzung: sitzungs_hash(id) } };
	};

	it('enden mit der Person', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		const [a, b] = [await mit_sitzung(anna), await mit_sitzung(ben)];
		const [von_anna, von_ben] = [await oeffnen(live, a.locals), await oeffnen(ereignisse, b.locals)];
		await person_entfernen(ben.id, anna.id);
		expect((await ende(von_ben)).stand).toBe('zu');
		expect((await ende(von_anna)).stand).toBe('offen');
	});

	it('enden, wenn jemand das Passwort ändert, nur der eigene nicht', async () => {
		const anna = await person('anna');
		const [hier, dieb] = [await mit_sitzung(anna), await mit_sitzung(anna)];
		const [eigener, fremder] = [await oeffnen(live, hier.locals), await oeffnen(ereignisse, dieb.locals)];
		await passwort_aendern(anna, PASSWORT, NEU, hier.cookie);
		expect((await ende(fremder)).stand).toBe('zu');
		expect((await ende(eigener)).stand).toBe('offen');
	});

	it('enden beim Abmelden und mit einem neuen Passwort über den Link', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		const a = await mit_sitzung(anna);
		const erster = await oeffnen(live, a.locals);
		await sitzung_beenden(a.cookie);
		expect((await ende(erster)).stand).toBe('zu');
		const zweiter = await oeffnen(live, (await mit_sitzung(anna)).locals);
		await passwort_neu_setzen((await passwort_link_anlegen(anna.id, ben.id)).token, NEU);
		expect((await ende(zweiter)).stand).toBe('zu');
	});

	it('bleiben mit der Schein-Anmeldung offen', async () => {
		expect((await ende(await oeffnen(live, { benutzer: await person('anna') }))).stand).toBe('offen');
	});
});
