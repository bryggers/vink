/**
 * Migration 0004: Eine Datenbank aus der Zeit, als Vink nur eine Quelle
 * und nur OpenID Connect kannte, muss danach genauso weiterlaufen –
 * gleiche Personen, Sitzungen, Geräte und Alarme, keine neue Mitteilung.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { sitzungs_hash } from '#lib/server/auth';

const ORDNER = './drizzle';
const dateien = readdirSync(ORDNER)
	.filter((d) => /^\d{4}_.*\.sql$/.test(d))
	.sort();

async function einspielen(pg: PGlite, datei: string) {
	for (const teil of readFileSync(`${ORDNER}/${datei}`, 'utf8').split('--> statement-breakpoint')) if (teil.trim()) await pg.exec(teil);
}

describe('Migration 0004', () => {
	it('behält den Bestand', async () => {
		const pg = new PGlite();
		for (const d of dateien.filter((d) => d < '0004')) await einspielen(pg, d);
		const {
			rows: [{ id }]
		} = await pg.query<{ id: string }>(`insert into benutzer (authentik_sub, benutzername, anzeigename) values ('sub-anna', 'anna', 'Anna') returning id`);
		await pg.query(`insert into sitzung (id, benutzer_id, laeuft_ab_am, refresh_token) values ('s1', $1, now() + interval '90 days', 'rt')`, [id]);
		await pg.query(`insert into push_anmeldung (benutzer_id, endpunkt, p256dh, auth, umfang, ruhe_von, ruhe_bis) values ($1, 'https://push.test/1', 'p', 'a', 'kritisch', 22, 7)`, [id]);
		await pg.query(`insert into benutzer_bild (benutzer_id, mime, daten) values ($1, 'image/png', '\\x00')`, [id]);
		await pg.exec(`insert into alarm (fingerabdruck, name, zustand, beginn, labels, annotationen, meldungen) values
			('a', 'Laut', 'feuert', now(), '{}', '{}', 2), ('b', 'Stumm', 'feuert', now(), '{}', '{}', 0)`);
		await pg.exec(`insert into meldung (status, gruppe, name, schwere, titel, text, anzahl) values ('firing', 'g', 'Laut', 'warning', 't', 'x', 1)`);

		await einspielen(pg, dateien.find((d) => d.startsWith('0004'))!);

		expect((await pg.query(`select oidc_sub, passwort_hash, entfernt_am from benutzer`)).rows).toEqual([{ oidc_sub: 'sub-anna', passwort_hash: null, entfernt_am: null }]);
		expect((await pg.query(`select id, refresh_token from sitzung where benutzer_id = $1`, [id])).rows).toEqual([{ id: 's1', refresh_token: 'rt' }]);
		expect((await pg.query(`select umfang, ruhe_von from push_anmeldung`)).rows).toEqual([{ umfang: 'kritisch', ruhe_von: 22 }]);
		expect((await pg.query(`select eigen from benutzer_bild`)).rows).toEqual([{ eigen: false }]);
		// Beide gelten als gemeldet: Darum kümmert sich weiter Alertmanager.
		expect((await pg.query(`select absender, gemeldet_am is not null as gemeldet, meldungen from alarm order by id`)).rows).toEqual([
			{ absender: 'alertmanager', gemeldet: true, meldungen: 2 },
			{ absender: 'alertmanager', gemeldet: true, meldungen: 0 }
		]);
		expect((await pg.query(`select stumm from meldung`)).rows).toEqual([{ stumm: false }]);

		// Neu möglich: ein lokales Konto ohne sub, aber jeder Name nur einmal.
		await pg.query(`insert into benutzer (benutzername, anzeigename, passwort_hash) values ('ben', 'Ben', 'h')`);
		await expect(pg.query(`insert into benutzer (benutzername, anzeigename, passwort_hash) values ('BEN', 'B', 'h')`)).rejects.toThrow();
		await expect(pg.query(`insert into benutzer (oidc_sub, benutzername, anzeigename) values ('sub-anna', 'x', 'X')`)).rejects.toThrow();
		await pg.close();
	});
});

describe('Migration 0007', () => {
	it('rechnet Sitzungen so um, dass alle angemeldet bleiben', async () => {
		const pg = new PGlite();
		for (const d of dateien.filter((d) => d < '0007')) await einspielen(pg, d);
		const im_cookie = ['0b0f5c1e-7c55-4a3e-9d0b-3d1f0a5f7a110f8b6c1e5a524c1e9d0b3d1f0a5f7a11', 'kurz'];
		const {
			rows: [{ id }]
		} = await pg.query<{ id: string }>(`insert into benutzer (oidc_sub, benutzername, anzeigename) values ('sub-anna', 'anna', 'Anna') returning id`);
		for (const s of im_cookie) await pg.query(`insert into sitzung (id, benutzer_id, laeuft_ab_am, refresh_token) values ($1, $2, now() + interval '90 days', 'rt')`, [s, id]);

		await einspielen(pg, dateien.find((d) => d.startsWith('0007'))!);

		const { rows } = await pg.query<{ id: string; refresh_token: string }>(`select id, refresh_token from sitzung`);
		expect(rows.map((r) => r.id).sort()).toEqual(im_cookie.map(sitzungs_hash).sort());
		expect(rows.every((r) => r.refresh_token === 'rt')).toBe(true);
		await pg.close();
	});
});

describe('Migration 0008', () => {
	it('kommt nur dazu: Der Bestand bleibt, es steht keine alte Entwarnung aus, und eine ältere Fassung schreibt weiter', async () => {
		const pg = new PGlite();
		for (const d of dateien.filter((d) => d < '0008')) await einspielen(pg, d);
		await pg.exec(`insert into alarm (fingerabdruck, name, zustand, beginn, ende, labels, annotationen, meldungen, gemeldet_am, absender) values
			('a', 'Laut', 'feuert', now(), null, '{}', '{}', 2, now(), 'schluessel:x'), ('b', 'Vorbei', 'behoben', now(), now(), '{}', '{}', 1, now(), 'schluessel:x')`);

		await einspielen(pg, dateien.find((d) => d.startsWith('0008'))!);

		expect((await pg.query(`select name, meldungen, mal, entwarnung_offen from alarm order by id`)).rows).toEqual([
			{ name: 'Laut', meldungen: 2, mal: 1, entwarnung_offen: false },
			{ name: 'Vorbei', meldungen: 1, mal: 1, entwarnung_offen: false }
		]);
		expect((await pg.query(`select nextval('push_folge')::int as n`)).rows).toEqual([{ n: 1 }]);
		// So schreibt die Fassung davor, wenn jemand zurückgeht.
		await pg.exec(`insert into alarm (fingerabdruck, name, zustand, beginn, labels, annotationen) values ('c', 'Neu', 'feuert', now(), '{}', '{}')`);
		expect((await pg.query(`select count(*)::int as n from alarm where mal = 1 and not entwarnung_offen`)).rows).toEqual([{ n: 3 }]);
		await pg.close();
	});
});

describe('Migration 0009', () => {
	it('bringt nur eine leere Tabelle mit, der Bestand bleibt', async () => {
		const pg = new PGlite();
		for (const d of dateien.filter((d) => d < '0009')) await einspielen(pg, d);
		await pg.exec(`insert into benutzer (benutzername, anzeigename, passwort_hash) values ('anna', 'Anna', 'h')`);
		await pg.exec(`insert into stummschaltung (abgleicher, beginn, ende, von, kommentar) values ('[]', now(), now() + interval '1 hour', 'anna', 'Vink: A')`);
		const bestand = async () => Object.fromEntries(await Promise.all(['benutzer', 'stummschaltung'].map(async (t) => [t, (await pg.query(`select * from ${t}`)).rows])));
		const vorher = await bestand();

		await einspielen(pg, dateien.find((d) => d.startsWith('0009'))!);

		expect(await bestand()).toEqual(vorher);
		await pg.exec(`insert into auftrag (id) values ('00000000-0000-4000-8000-000000000001')`);
		expect((await pg.query(`select status, antwort, angelegt_am is not null as wann from auftrag`)).rows).toEqual([{ status: null, antwort: null, wann: true }]);
		await pg.close();
	});
});

describe('Migration 0010', () => {
	it('bringt nur eine Spalte mit: Von keinem alten Alarm heißt es, er habe still geendet, und eine ältere Fassung schreibt weiter', async () => {
		const pg = new PGlite();
		for (const d of dateien.filter((d) => d < '0010')) await einspielen(pg, d);
		await pg.exec(`insert into alarm (fingerabdruck, name, zustand, unterdrueckt, beginn, ende, labels, annotationen) values
			('a', 'Stumm', 'feuert', true, now(), null, '{}', '{}'), ('b', 'Vorbei', 'behoben', false, now(), now(), '{}', '{}')`);
		const vorher = (await pg.query(`select * from alarm order by id`)).rows as object[];

		await einspielen(pg, dateien.find((d) => d.startsWith('0010'))!);

		expect((await pg.query(`select * from alarm order by id`)).rows).toEqual(vorher.map((z) => ({ ...z, still_geendet: false })));
		await pg.exec(`insert into alarm (fingerabdruck, name, zustand, beginn, labels, annotationen) values ('c', 'Neu', 'feuert', now(), '{}', '{}')`);
		expect((await pg.query(`select count(*)::int as n from alarm where not still_geendet`)).rows).toEqual([{ n: 3 }]);
		await pg.close();
	});
});

describe('Migration 0012', () => {
	it('belässt die bisherigen Schlüssel und den Ersatzweg beim vollen Zugriff', async () => {
		const pg = new PGlite();
		for (const d of dateien.filter((d) => d < '0012')) await einspielen(pg, d);
		await pg.exec(`insert into api_schluessel (name, hash, anfang, bereich) values
			('Home Assistant', 'a', 'eins', 'haushalt'), ('App', 'b', 'zwei', 'melden')`);
		await pg.exec(`insert into verbindung (dienst, url) values ('ersatz', 'https://ha.example.org/hook')`);
		await einspielen(pg, dateien.find((d) => d.startsWith('0012'))!);
		expect((await pg.query('select bereich, freigaben from api_schluessel order by hash')).rows).toEqual([
			{ bereich: 'haushalt', freigaben: null }, { bereich: 'melden', freigaben: null }
		]);
		expect((await pg.query('select url, ersatz_schluessel from verbindung')).rows).toEqual([{ url: 'https://ha.example.org/hook', ersatz_schluessel: null }]);
		await pg.close();
	});
});
