/** Quellen verbinden (lib/server/verbindungen.ts), Regeln und Messwerte von dort lesen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ziel_aufteilen, adresse_zeigen, abrufen } from '#lib/server/abruf';
import { bereich_loeschen, bereich_sichern, bereich_verschieben, eigene_bereiche } from '#lib/server/bereiche';
import { db } from '#lib/server/db';
import { verbindung } from '#lib/server/db/schema';
import { kurve } from '#lib/server/kurve';
import { messwerte_zugang } from '#lib/server/messwerte';
import { quelle_link, regel_abgleicher, regel_link, regelwerk, stumm_fuer } from '#lib/server/regeln';
import { probieren } from '#lib/server/schwelle';
import { trennen, verbinden, verbindung_zeigen, zugang } from '#lib/server/verbindungen';
import { rules_antwort } from '../werkzeuge/probewelt/regeln.mjs';
import { gegenstelle, leeren, verbinden as eintragen, type Anfrage } from './hilfe';

type Gegenstelle = Awaited<ReturnType<typeof gegenstelle>>;
let offen: Gegenstelle[] = [];
beforeEach(leeren);
afterEach(async () => {
	for (const g of offen) await g.zu();
	offen = [];
});

/** Spielt Alertmanager, Regeln und Messwerte auf einem Port, verlangt auf Wunsch eine Anmeldung. */
async function dienst(o: { art?: 'vmalert' | 'prometheus'; anmeldung?: string; reihe?: (a: Anfrage) => unknown } = {}) {
	const g = await gegenstelle((a) => {
		if (o.anmeldung && a.kopf.authorization !== o.anmeldung) return { status: 401 };
		if (a.pfad === '/api/v2/status') return { json: { versionInfo: { version: '0.32.0' }, cluster: {} } };
		if (a.pfad === '/api/v1/rules') return { json: rules_antwort(o.art ?? 'vmalert') };
		if (a.pfad.startsWith('/api/v1/query_range')) return { json: { status: 'success', data: { result: o.reihe?.(a) ?? [] } } };
		if (a.pfad.startsWith('/api/v1/query')) return { json: { status: 'success', data: {} } };
		if (a.pfad === '/umleiten/api/v2/status') return { status: 302, kopf: { location: '/anmelden' } };
		if (a.pfad === '/hook') return { json: {} };
	});
	offen.push(g);
	return g;
}

describe('Verbinden', () => {
	it('fragt nach, sagt was es fand, und sichert', async () => {
		const g = await dienst();
		expect(await verbinden('alertmanager', { url: ` ${g.url}/ `, token: null, link: null })).toBe('Fassung 0.32.0');
		expect(await verbinden('regeln', { url: g.url.replace('http://', ''), token: null, link: 'https://vmalert.example.org/' })).toBe('vmalert, 17 Alarmregeln');
		expect(await verbinden('messwerte', { url: g.url, token: null, link: null })).toBe('Messwerte lesbar');
		expect(await zugang('regeln')).toEqual({ url: g.url, token: null, link: 'https://vmalert.example.org', aus: 'app' });
	});

	it('schickt an den Ersatzweg eine Probe', async () => {
		const g = await dienst();
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		await verbinden('ersatz', { url: `${g.url}/hook`, token: null, link: null });
		// Der Pfad ist beim Ersatzweg meist das Geheimnis und gehört nicht ins Log.
		const zeilen = log.mock.calls.flat().join(' ');
		log.mockRestore();
		expect(zeilen).toContain(g.url);
		expect(zeilen).not.toContain('/hook');
		expect(JSON.parse(g.anfragen[0].koerper)).toMatchObject({ version: '4', alerts: [{ labels: { alertname: 'VinkProbe' } }] });
	});

	it('sagt, woran es liegt, und sichert dann nichts', async () => {
		const g = await dienst({ anmeldung: 'Bearer richtig' });
		const versuch = (url: string, token: string | null = null) => verbinden('alertmanager', { url, token, link: null }).then(() => 'ging', (f) => f.message);
		expect(await versuch('')).toMatch(/fehlt/);
		expect(await versuch('ftp://x')).toMatch(/http:\/\//);
		const weg = await gegenstelle(() => undefined);
		await weg.zu();
		expect(await versuch(weg.url)).toMatch(/Keine Verbindung.*ECONNREFUSED/);
		expect(await versuch(g.url)).toMatch(/verlangt eine Anmeldung/);
		expect(await versuch(g.url, 'richtig')).toBe('ging');
		await trennen('alertmanager');
		const h = await dienst();
		expect(await versuch(`${h.url}/umleiten`)).toMatch(/leitet um/);
		expect(await versuch(`${h.url}/falsch`)).toMatch(/gibt es die Schnittstelle nicht/);
		const fremd = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed', { cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) }));
		expect(await versuch('https://am.example.net')).toMatch(/NODE_EXTRA_CA_CERTS/);
		fremd.mockRestore();
		expect(await db.select().from(verbindung)).toHaveLength(0);
	});

	it('lehnt den in Grafana eingebauten Alertmanager ab, seine Alarme stünden sonst doppelt da', async () => {
		const g = await gegenstelle(() => ({ json: { cluster: { peers: [], status: 'disabled' }, versionInfo: { version: 'N/A' } } }));
		offen.push(g);
		await expect(verbinden('alertmanager', { url: `${g.url}/api/alertmanager/grafana`, token: 'x', link: null })).rejects.toThrow(/Contact Point/);
		expect(await zugang('alertmanager')).toBeNull();
	});

	it('gibt Token und Passwort nie heraus und behält sie nur für dieselbe Gegenstelle', async () => {
		const g = await dienst({ anmeldung: 'Bearer geheim' });
		await verbinden('alertmanager', { url: g.url, token: 'geheim', link: null });
		expect(await verbindung_zeigen('alertmanager')).toEqual({ adresse: g.url, link: null, mit_token: true, aus: 'app' });
		// Ohne neues Token gilt das alte weiter …
		await verbinden('alertmanager', { url: g.url, token: null, link: null });
		expect((await zugang('alertmanager'))!.token).toBe('geheim');
		// … aber eine andere Adresse bekommt es nicht zu sehen.
		const fremd = await dienst();
		await verbinden('alertmanager', { url: fremd.url, token: null, link: null });
		expect(fremd.anfragen.map((a) => a.kopf.authorization)).toEqual([undefined]);
		// Auch derselbe Rechner nicht, wenn es dorthin nicht mehr verschlüsselt geht. Umgekehrt schon.
		const offen_lesbar = await dienst();
		await trennen('alertmanager');
		await eintragen('alertmanager', offen_lesbar.url.replace('http:', 'https:'), { token: 'geheim' });
		await verbinden('alertmanager', { url: offen_lesbar.url, token: null, link: null });
		expect(offen_lesbar.anfragen.map((a) => a.kopf.authorization)).toEqual([undefined]);

		const basic = await dienst({ anmeldung: `Basic ${Buffer.from('anna:pa ss').toString('base64')}` });
		await verbinden('messwerte', { url: basic.url.replace('://', '://anna:pa%20ss@'), token: null, link: null });
		const gezeigt = (await verbindung_zeigen('messwerte'))!.adresse;
		expect(gezeigt).toContain('anna:***@');
		// Unverändert gesichert, bleibt das Passwort bestehen.
		await verbinden('messwerte', { url: gezeigt, token: null, link: null });
		expect((await zugang('messwerte'))!.url).toContain('pa%20ss');
	});
});

describe('abruf', () => {
	it('nimmt Zugangsdaten aus der Adresse in die Kopfzeile', () => {
		expect(ziel_aufteilen({ url: 'https://a:b@host/pfad/' })).toEqual({ basis: 'https://host/pfad', kopf: { authorization: 'Basic YTpi' } });
		expect(ziel_aufteilen({ url: 'http://host:9093', token: 't' })).toEqual({ basis: 'http://host:9093', kopf: { authorization: 'Bearer t' } });
		expect(adresse_zeigen('https://a:geheim@host')).toBe('https://a:***@host');
	});
	it('nennt im Fehler den Host, nie das Passwort', async () => {
		const f = await abrufen({ url: 'http://anna:geheim@127.0.0.1:9' }, '/x').catch((e) => e);
		expect(f.message).toContain('127.0.0.1:9');
		expect(f.message).not.toContain('geheim');
	});
});

describe('Regeln', () => {
	it('kommen ohne eigene Verbindung aus den Messwerten, und umgekehrt', async () => {
		const g = await dienst({ art: 'prometheus' });
		await eintragen('messwerte', g.url);
		expect((await regelwerk()).art).toBe('prometheus');
		await leeren();
		await eintragen('regeln', g.url);
		expect((await messwerte_zugang())?.url).toBe(g.url);
		// vmalert selbst hat keine Messwerte.
		await leeren();
		await eintragen('regeln', (await dienst({ art: 'vmalert' })).url);
		expect(await messwerte_zugang()).toBeNull();
	});

	it('lassen sich genau treffen, auch wenn es zwei gleichen Namens gibt', async () => {
		await eintragen('regeln', (await dienst()).url);
		const werk = await regelwerk();
		const [warnung] = werk.regeln.filter((r) => r.name === 'PlatteFastVoll');
		expect(regel_abgleicher(warnung, werk.art).map((m) => `${m.name}=${m.value}`)).toEqual(['alertname=PlatteFastVoll', 'alertgroup=speicher', 'severity=warning']);
		const last = werk.regeln.find((r) => r.name === 'LastHoch')!;
		expect(regel_abgleicher(last, werk.art).map((m) => m.name)).toEqual(['alertname', 'alertgroup', 'severity']);
		const schaltung = { id: '1', startsAt: '', endsAt: '', updatedAt: '', createdBy: '', comment: '', status: { state: 'active' as const } };
		expect(stumm_fuer(last, werk.art, [{ ...schaltung, matchers: regel_abgleicher(last, werk.art) }])).toHaveLength(1);
		expect(stumm_fuer(last, werk.art, [{ ...schaltung, matchers: [{ name: 'host', value: 'nas', isRegex: false }] }])).toHaveLength(0);
	});

	it('verlinken nur, was ein Browser auch erreicht', async () => {
		const intern = 'http://3f2a91bc:8880/vmalert/alert?group_id=1&alert_id=2';
		expect(await quelle_link(intern, 'alertmanager')).toBeNull();
		expect(await quelle_link('https://prometheus.example.org/graph?g0.expr=up', 'alertmanager')).toBe('https://prometheus.example.org/graph?g0.expr=up');
		expect(await quelle_link('javascript:alert(1)', 'alertmanager')).toBeNull();
		expect(await quelle_link(null, 'alertmanager')).toBeNull();
		await eintragen('regeln', (await dienst()).url, { link: 'https://vmalert.example.org' });
		expect(await quelle_link(intern, 'alertmanager')).toBe('https://vmalert.example.org/vmalert/alert?group_id=1&alert_id=2');
		// Ein anderer Absender hat mit dieser Oberfläche nichts zu tun.
		expect(await quelle_link(intern, 'schluessel:x')).toBeNull();
		const werk = await regelwerk();
		expect(await regel_link(werk.regeln[0], 'vmalert')).toMatch(/^https:\/\/vmalert\.example\.org\/vmalert\/rule\?group_id=1000&rule_id=2000$/);
	});
});

describe('Messwerte', () => {
	const jetzt = Math.floor(Date.now() / 1000);
	it('ergeben die Kurve zum Alarm, mit Schwelle und Einheit', async () => {
		const g = await dienst({
			art: 'prometheus',
			reihe: () => [
				{ metric: { host: 'nas', device: 'sda' }, values: [[jetzt - 600, '50'], [jetzt - 300, '57']] },
				{ metric: { host: 'nas', device: 'sdb' }, values: [[jetzt - 300, '30']] }
			]
		});
		await eintragen('messwerte', g.url);
		const k = await kurve({ name: 'PlatteHeiss', labels: { severity: 'warning', host: 'nas', device: 'sda' }, beginn: new Date(), ende: null }, '6h');
		expect(k).toMatchObject({ schwelle: 55, vergleich: '>', einheit: '°C', punkte: [[jetzt - 600, 50], [jetzt - 300, 57]] });
		const q = new URL(g.anfragen.at(-1)!.pfad, g.url).searchParams.get('query');
		expect(q).toBe('smartctl_device_temperature{temperature_type="current"}');
		expect(await kurve({ name: 'OhneRegel', labels: {}, beginn: new Date(), ende: null }, '6h')).toBeNull();
	});

	it('rechnen eine andere Schwelle nach', async () => {
		const t = (n: number) => Array.from({ length: n }, (_, i) => [jetzt - 3600 + i * 60, '1']);
		const g = await dienst({ art: 'prometheus', reihe: (a) => [{ metric: {}, values: t(decodeURIComponent(a.pfad).includes('60') && a.pfad.includes('%3E+60') ? 2 : 20) }] });
		await eintragen('messwerte', g.url);
		const p = await probieren({ ausdruck: 'x > 50', wartezeit: 300 }, 60);
		expect(p).toMatchObject({ schwelle: 60, tage: 7, heute: { alarme: 1 }, neu: { alarme: 0 } });
		await expect(probieren({ ausdruck: 'a and b', wartezeit: 0 }, 1)).rejects.toThrow(/keine einfache Schwelle/);
	});
});

describe('Eigene Bereiche', () => {
	const sichern = (id: number | null, name: string, gruppen: string[], label: { name: string; wert: string } | null = null) => bereich_sichern(id, { name, gruppen, label });
	const namen = async () => (await eigene_bereiche()).map((b) => `${b.name}: ${b.gruppen.join(',')}`);

	it('anlegen, ändern, ordnen, löschen', async () => {
		const a = await sichern(null, ' Technik ', ['server', 'server', 'speicher']);
		const b = await sichern(null, 'Netz', ['netzwerk'], { name: 'quelle', wert: 'router' });
		expect(await namen()).toEqual(['Technik: server,speicher', 'Netz: netzwerk']);
		// Eine Gruppe gehört nur einem Bereich und wandert mit.
		await sichern(b, 'Netz', ['netzwerk', 'server'], { name: 'quelle', wert: 'router' });
		expect(await namen()).toEqual(['Technik: speicher', 'Netz: netzwerk,server']);
		await bereich_verschieben(b, -1);
		await bereich_verschieben(b, -1);
		expect((await eigene_bereiche()).map((x) => x.name)).toEqual(['Netz', 'Technik']);
		expect((await eigene_bereiche())[0].label).toEqual({ name: 'quelle', wert: 'router' });
		expect(await bereich_loeschen(a)).toBe(true);
		expect(await bereich_loeschen(a)).toBe(false);
	});

	it('verlangen einen Namen und mindestens eine Gruppe oder ein Label', async () => {
		await expect(sichern(null, ' ', ['a'])).rejects.toThrow(/Namen/);
		await expect(sichern(null, 'X', [])).rejects.toThrow(/Gruppe/);
		await expect(sichern(null, 'X', [], { name: 'kein label', wert: 'x' })).rejects.toThrow(/Label/);
		await expect(sichern(99, 'X', ['a'])).rejects.toThrow(/gibt es nicht/);
	});
});
