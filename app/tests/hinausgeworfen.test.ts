/**
 * Wer das Passwort ändert, weil es jemand kennt, wirft ihn hinaus. Dazu gehören
 * die Mitteilungen auf seinem Gerät: Sie hängen nicht an der Sitzung und kämen
 * dort sonst weiter an.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db';
import { pushAnmeldung, type Benutzer } from '#lib/server/db/schema';
import { konfig_bilden, konfig_setzen } from '#lib/server/anmeldung_konfig';
import { sitzung_anlegen, SITZUNGS_COOKIE } from '#lib/server/auth';
import { einladung_anlegen } from '#lib/server/einladung';
import { erstes_konto_anlegen, konto_mit_einladung } from '#lib/server/konten';
import { bremse_zuruecksetzen } from '#lib/server/passwort';
import { passwort_link_anlegen } from '#lib/server/personen';
import { actions as aendern } from '../src/routes/einstellungen/profil/+page.server';
import { actions as ueber_den_link } from '../src/routes/passwort/[token]/+page.server';
import { fangen, leeren } from './hilfe';

beforeEach(async () => {
	await leeren();
	bremse_zuruecksetzen();
	konfig_setzen(konfig_bilden({}));
	vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
	konfig_setzen(undefined);
	vi.restoreAllMocks();
});

const ALT = 'noch ein Passwort';
const NEU = 'ganz neues Passwort';
const ziel = (geraet: string) => `https://push.example.net/${geraet}`;

/** Wer noch Mitteilungen bekommt. */
const geraete = async () => (await db.select({ e: pushAnmeldung.endpunkt }).from(pushAnmeldung)).map((z) => z.e.split('/').pop()).sort();

const cookies = (id = '') => ({ get: (name: string) => (name === SITZUNGS_COOKIE ? id : undefined), set: () => {}, delete: () => {} });
const anfrage = (felder: Record<string, string>) => ({ method: 'POST', formData: async () => Object.entries(felder).reduce((f, [k, v]) => (f.set(k, v), f), new FormData()) });

const WEGE: [string, (ben: Benutzer, anna: Benutzer, endpunkt: string) => Promise<unknown>][] = [
	[
		'selbst geändert',
		async (ben, _, endpunkt) => {
			const { id } = await sitzung_anlegen(ben.id);
			return aendern.passwort({ locals: { benutzer: ben }, cookies: cookies(id), request: anfrage({ alt: ALT, neu: NEU, endpunkt }), url: new URL('https://vink.test/einstellungen') } as never);
		}
	],
	[
		'über einen Link',
		async (ben, anna, endpunkt) => {
			const { token } = await passwort_link_anlegen(ben.id, anna.id);
			return fangen(() => ueber_den_link.default({ locals: {}, params: { token }, cookies: cookies(), request: anfrage({ passwort: NEU, endpunkt }), url: new URL(`https://vink.test/passwort/${token}`) } as never));
		}
	]
];

it.each(WEGE)('%s: Nur das eigene Gerät bekommt noch Mitteilungen', async (_, tun) => {
	const anna = await erstes_konto_anlegen({ anzeigename: 'Anna', benutzername: 'anna', passwort: 'ein langes Passwort' });
	const ben = await konto_mit_einladung((await einladung_anlegen(anna.id)).token, { anzeigename: 'Ben', benutzername: 'ben', passwort: ALT });
	const an = (b: Benutzer, ...namen: string[]) => db.insert(pushAnmeldung).values(namen.map((n) => ({ benutzerId: b.id, endpunkt: ziel(n), p256dh: 'x', auth: 'y', geraetename: n })));
	await an(anna, 'annas');
	await an(ben, 'hier', 'fremd');
	await tun(ben, anna, ziel('hier'));
	expect(await geraete()).toEqual(['annas', 'hier']);
});

it.each(WEGE)('%s, ohne Mitteilungen auf diesem Gerät: Keins bekommt mehr welche, und die der anderen bleiben', async (_, tun) => {
	const anna = await erstes_konto_anlegen({ anzeigename: 'Anna', benutzername: 'anna', passwort: 'ein langes Passwort' });
	const ben = await konto_mit_einladung((await einladung_anlegen(anna.id)).token, { anzeigename: 'Ben', benutzername: 'ben', passwort: ALT });
	await db.insert(pushAnmeldung).values([
		{ benutzerId: anna.id, endpunkt: ziel('annas'), p256dh: 'x', auth: 'y' },
		{ benutzerId: ben.id, endpunkt: ziel('fremd'), p256dh: 'x', auth: 'y' }
	]);
	await tun(ben, anna, '');
	expect(await geraete()).toEqual(['annas']);
});
