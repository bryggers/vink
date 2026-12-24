/**
 * Personen entfernen und zurückholen, und der Link zum neuen
 * Passwort, lib/server/personen.ts.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { apiSchluessel, benutzer, passwortLink, pushAnmeldung, sitzung } from '#lib/server/db/schema';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { bremse_zuruecksetzen, lokal_anmelden, passwort_hashen } from '#lib/server/passwort';
import { oidc_zulassen } from '#lib/server/konten';
import { einladung_anlegen, einladung_lesen } from '#lib/server/einladung';
import { AnmeldeFehler } from '#lib/server/anmeldefehler';
import { ansprueche_lesen, sitzung_pruefen, sitzungs_hash } from '#lib/server/auth';
import { schluessel_anlegen, schluessel_aufloesen } from '#lib/server/api_schluessel';
import {
	passwort_link_anlegen,
	passwort_link_lesen,
	passwort_neu_setzen,
	person_entfernen,
	person_zurueckholen,
	PersonFehler
} from '#lib/server/personen';
import { actions as personen_aktionen, load as personen_laden } from '../src/routes/einstellungen/personen/+page.server';
import { actions as passwort_aktionen } from '../src/routes/passwort/[token]/+page.server';
import { leeren } from './hilfe';

const OIDC = {
	issuer: 'https://sso.test/realms/vink',
	client_id: 'vink',
	name: 'SSO',
	anmeldung: 'alle' as const,
	gruppen: [] as string[],
	emails: [] as string[]
};
const PASSWORT = 'richtig-langes-passwort';
const NEU = 'ganz-neues-passwort';

beforeEach(async () => {
	await leeren();
	bremse_zuruecksetzen();
	konfig_setzen({ oidc: OIDC, lokal: true });
});
afterAll(() => konfig_setzen(undefined));

async function lokale_person(name: string) {
	const [b] = await db
		.insert(benutzer)
		.values({ benutzername: name, anzeigename: name[0].toUpperCase() + name.slice(1), passwortHash: await passwort_hashen(PASSWORT) })
		.returning();
	return b;
}

async function sitzungen(benutzerId: string, ...ids: string[]) {
	for (const id of ids) {
		await db.insert(sitzung).values({ id: sitzungs_hash(id), benutzerId, laeuftAbAm: new Date(Date.now() + 60_000) });
	}
}

/** Ruft eine Aktion der Seite auf, angemeldet als `ich`. */
async function aktion(
	aktionen: Record<string, (e: any) => any>,
	name: string,
	felder: Record<string, string>,
	ich: typeof benutzer.$inferSelect | null,
	params: Record<string, string> = {}
) {
	const request = new Request('http://vink.test/', { method: 'POST', body: new URLSearchParams(felder) });
	const gesetzt: Record<string, string> = {};
	const cookies = { set: (n: string, w: string) => (gesetzt[n] = w), get: () => undefined, delete: () => {} };
	try {
		const wert = await aktionen[name]({
			request,
			params,
			locals: { benutzer: ich ?? undefined },
			url: new URL('https://vink.test/einstellungen/personen'),
			cookies
		});
		return { wert, gesetzt };
	} catch (wurf) {
		return { wurf: wurf as { status?: number; location?: string }, gesetzt };
	}
}

describe('Person entfernen', () => {
	it('beendet Sitzungen und Mitteilungen; Schlüssel für Programme bleiben', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		await sitzungen(anna.id, 'anna-handy', 'anna-ipad');
		await sitzungen(cem.id, 'cem-handy');
		const { klartext } = await schluessel_anlegen({ name: 'Alertmanager', bereich: 'melden', von: anna.id });
		await db.insert(pushAnmeldung).values({ benutzerId: anna.id, endpunkt: 'https://push.test/a', p256dh: 'x', auth: 'y' });

		await person_entfernen(anna.id, cem.id);

		const [a] = await db.select().from(benutzer).where(eq(benutzer.id, anna.id));
		expect(a.entferntAm).not.toBeNull();
		expect((await db.select().from(sitzung)).map((s) => s.id)).toEqual([sitzungs_hash('cem-handy')]);
		expect(await db.select().from(apiSchluessel)).toHaveLength(1);
		expect(await schluessel_aufloesen(klartext)).toMatchObject({ bereich: 'melden' });
		expect(await db.select().from(pushAnmeldung)).toHaveLength(0);
		expect((await lokal_anmelden('anna', PASSWORT, 'a')).ok).toBe(false);
	});

	it('lässt sich nicht selbst entfernen', async () => {
		const cem = await lokale_person('cem');
		await expect(person_entfernen(cem.id, cem.id)).rejects.toBeInstanceOf(PersonFehler);
		const { wert } = await aktion(personen_aktionen, 'entfernen', { id: cem.id }, cem);
		expect(wert).toMatchObject({ status: 400 });
	});

	it('sperrt auch eine Sitzung, die beim Entfernen durchrutscht', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		await sitzungen(anna.id, 'spaet');
		await db.update(benutzer).set({ entferntAm: new Date() }).where(eq(benutzer.id, anna.id));
		expect(await sitzung_pruefen('spaet')).toBeNull();
		expect(cem.entferntAm).toBeNull();
	});

	it('lässt über OIDC niemanden zurück, auch nicht mit OIDC_ANMELDUNG=alle, außer mit Einladung', async () => {
		const cem = await lokale_person('cem');
		const ben_a = ansprueche_lesen({ sub: 's-ben', preferred_username: 'ben', name: 'Ben' });
		const ben = await oidc_zulassen(ben_a);
		await person_entfernen(ben.id, cem.id);

		await expect(oidc_zulassen(ben_a)).rejects.toSatisfy((f) => f instanceof AnmeldeFehler && f.grund === 'entfernt');

		const { token } = await einladung_anlegen(cem.id);
		const zurueck = await oidc_zulassen(ben_a, token);
		expect(zurueck.id).toBe(ben.id);
		expect(zurueck.entferntAm).toBeNull();
		expect(await db.select().from(benutzer)).toHaveLength(2);
	});

	it('holt zurück, danach geht die Anmeldung wieder', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		await aktion(personen_aktionen, 'entfernen', { id: anna.id }, cem);

		const geladen = (await personen_laden({ locals: { benutzer: cem } } as any)) as any;
		expect(geladen.personen.map((p: { id: string }) => p.id)).toEqual([cem.id]);
		expect(geladen.entfernt.map((p: { id: string }) => p.id)).toEqual([anna.id]);

		const { wert } = await aktion(personen_aktionen, 'zurueckholen', { id: anna.id }, cem);
		expect(wert).toEqual({ zurueckgeholt: 'Anna' });
		expect((await lokal_anmelden('anna', PASSWORT, 'a')).ok).toBe(true);
		await person_zurueckholen(anna.id, cem.id);
	});
});

describe('Link zum neuen Passwort', () => {
	it('gilt einmal, setzt das Passwort, beendet alle Sitzungen und meldet hier an', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		await sitzungen(anna.id, 'alt-1', 'alt-2');

		const { wert } = await aktion(personen_aktionen, 'passwort_link', { id: anna.id }, cem);
		const adresse = (wert as { passwort_link: { adresse: string; fuer: string } }).passwort_link;
		expect(adresse.fuer).toBe('Anna');
		const token = adresse.adresse.split('/passwort/')[1];

		expect(await passwort_link_lesen(token)).toMatchObject({
			stand: 'gueltig',
			person: { anzeigename: 'Anna', benutzername: 'anna' },
			von: 'Cem'
		});

		const r = await aktion(passwort_aktionen, 'default', { passwort: NEU }, null, { token });
		expect(r.wurf).toMatchObject({ status: 303, location: '/' });
		expect(Object.keys(r.gesetzt)).toEqual(['vink_sitzung']);
		const rest = await db.select().from(sitzung);
		expect(rest).toHaveLength(1);
		expect(rest[0].id).toBe(sitzungs_hash(r.gesetzt.vink_sitzung));

		expect((await lokal_anmelden('anna', NEU, 'a')).ok).toBe(true);
		expect((await lokal_anmelden('anna', PASSWORT, 'a')).ok).toBe(false);
		expect((await passwort_link_lesen(token)).stand).toBe('benutzt');
		await expect(passwort_neu_setzen(token, 'noch-ein-passwort')).rejects.toThrow(/schon neu gesetzt/);
	});

	it('verlangt zehn Zeichen und verbraucht den Link dabei nicht', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		const { token } = await passwort_link_anlegen(anna.id, cem.id);
		const r = await aktion(passwort_aktionen, 'default', { passwort: 'kurz' }, null, { token });
		expect(r.wert).toMatchObject({ status: 400, data: { fehler: expect.stringMatching(/10 Zeichen/) } });
		expect((await passwort_link_lesen(token)).stand).toBe('gueltig');
	});

	it('nur für lokale Konten anderer Personen, und der neueste ersetzt den älteren', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		const ben = await oidc_zulassen(ansprueche_lesen({ sub: 's-ben', preferred_username: 'ben' }));

		await expect(passwort_link_anlegen(cem.id, cem.id)).rejects.toThrow(/Profil/);
		await expect(passwort_link_anlegen(ben.id, cem.id)).rejects.toThrow(/nicht mit Passwort/);

		const erster = await passwort_link_anlegen(anna.id, cem.id);
		const zweiter = await passwort_link_anlegen(anna.id, cem.id);
		expect((await passwort_link_lesen(erster.token)).stand).toBe('unbekannt');
		expect((await passwort_link_lesen(zweiter.token)).stand).toBe('gueltig');
		expect(await db.select().from(passwortLink)).toHaveLength(1);
	});

	it('gilt nach 24 Stunden nicht mehr, und nicht für eine entfernte Person', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		const alt = await passwort_link_anlegen(anna.id, cem.id, new Date(Date.now() - 25 * 60 * 60 * 1000));
		expect((await passwort_link_lesen(alt.token)).stand).toBe('abgelaufen');
		await expect(passwort_neu_setzen(alt.token, NEU)).rejects.toThrow(/abgelaufen/);

		const { token } = await passwort_link_anlegen(anna.id, cem.id);
		await person_entfernen(anna.id, cem.id);
		expect((await passwort_link_lesen(token)).stand).toBe('unbekannt');
		await expect(passwort_link_anlegen(anna.id, cem.id)).rejects.toThrow(/ist entfernt/);
	});

	it('hebt eine Sperre nach Fehlversuchen auf', async () => {
		const cem = await lokale_person('cem');
		const anna = await lokale_person('anna');
		for (let i = 0; i < 5; i++) await lokal_anmelden('anna', 'falsch-falsch-falsch', 'a');
		expect(await lokal_anmelden('anna', PASSWORT, 'b')).toMatchObject({ ok: false, grund: 'gesperrt' });

		const { token } = await passwort_link_anlegen(anna.id, cem.id);
		await passwort_neu_setzen(token, NEU);
		expect((await lokal_anmelden('anna', NEU, 'b')).ok).toBe(true);
	});
});

describe('Notweg aus docs/anmeldung.md', () => {
	it('legt auf dem Server einen gültigen Link an', async () => {
		await db.insert(benutzer).values({ benutzername: 'Anna', anzeigename: 'Anna', passwortHash: await passwort_hashen(PASSWORT) });
		const doku = readFileSync(new URL('../../docs/anmeldung.md', import.meta.url), 'utf8');
		const befehl = /psql -U vink -d vink -c "(insert into passwort_link[^"]+)"/.exec(doku)![1];
		// Wie `openssl rand -hex 16`.
		const token = randomBytes(16).toString('hex');
		await db.execute(sql.raw(befehl.replace('$T', token)));
		const [zeile] = await db.select().from(passwortLink);
		expect(zeile.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
		expect((await passwort_link_lesen(token)).stand).toBe('gueltig');
		await passwort_neu_setzen(token, NEU);
		expect((await lokal_anmelden('anna', NEU, 'test')).ok).toBe(true);
	});
});

describe('Entfernen macht offene Links ungültig', () => {
	it('auch die, die sie selbst erzeugt hat', async () => {
		const [anna, cem] = await db
			.insert(benutzer)
			.values([
				{ benutzername: 'anna', anzeigename: 'Anna', passwortHash: 'x' },
				{ benutzername: 'cem', anzeigename: 'Cem', passwortHash: 'x' }
			])
			.returning();
		const von_cem = await einladung_anlegen(cem.id);
		const von_anna = await einladung_anlegen(anna.id);
		// Mit einem Link für Anna käme Cem sonst in ihr Konto.
		const fuer_anna = await passwort_link_anlegen(anna.id, cem.id);
		await person_entfernen(cem.id, anna.id);
		expect((await einladung_lesen(von_cem.token)).stand).not.toBe('gueltig');
		expect((await einladung_lesen(von_anna.token)).stand).toBe('gueltig');
		expect((await passwort_link_lesen(fuer_anna.token)).stand).toBe('unbekannt');
	});
});
