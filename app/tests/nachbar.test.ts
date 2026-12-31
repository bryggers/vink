/** Aus der eigenen Adresse die der Nachbarn (lib/nachbar.ts). In allen vier Apps derselbe Test. */
import { expect, it } from 'vitest';
import { ist_zahl, nachbar, nachbarn } from '#lib/nachbar';

it('tauscht den Namen im ersten Teil, alles andere bleibt', () => {
	expect(nachbar('https://pleje.example.net', 'pleje', 'vink')).toBe('https://vink.example.net');
	expect(nachbar('https://vink.haus.example.net:8443', 'vink', 'pleje')).toBe('https://pleje.haus.example.net:8443');
	expect(nachbar('http://pleje:3000', 'pleje', 'styr')).toBe('http://styr:3000');
	expect(nachbar('https://PLEJE.example.net/faellig?x=1', 'pleje', 'vink')).toBe('https://vink.example.net');
});
it('hin und zurück ist es dieselbe Adresse', () => {
	for (const a of ['https://pleje.example.net', 'http://mein-pleje:3000', 'http://pleje-2.lan:444', 'http://pleje.heimnetz', 'https://pleje.fritz.box']) expect(nachbar(nachbar(a, 'pleje', 'vink')!, 'vink', 'pleje')).toBe(a);
});
it('ohne den eigenen Namen als ganzes Wort gibt es keinen Nachbarn', () => {
	for (const a of ['http://192.168.1.5:3000', 'https://plejehaus.example.net', 'https://haus.pleje.example.net', 'http://[::1]:3000', 'https://example.net', 'ftp://pleje.example.net', 'pleje', '']) expect(nachbar(a, 'pleje', 'vink'), a).toBeNull();
});
it('ein Name, den sich jeder holen kann, ist kein Nachbar', () => {
	for (const a of ['https://pleje-mueller.duckdns.org', 'https://pleje.app', 'https://pleje.app.', 'https://mein-pleje.example.net', 'http://mein-pleje.home.example']) expect(nachbar(a, 'pleje', 'vink'), a).toBeNull();
});
it('gibt zu jeder eigenen Adresse die passende', () => {
	expect(nachbarn(['http://pleje:3000', 'http://10.0.0.4', 'https://pleje.example.net'], 'pleje', 'vink')).toEqual([
		{ eigene: 'http://pleje:3000', dort: 'http://vink:3000' },
		{ eigene: 'https://pleje.example.net', dort: 'https://vink.example.net' }
	]);
});
it('die Zahl hat zwei Stellen und keine Null vorn', () => {
	expect(['10', '47', '99'].every(ist_zahl)).toBe(true);
	expect(['07', '7', '100', '4 7', 47, null, '４７'].some(ist_zahl)).toBe(false);
});

it('wechselt auf einem Rechner die Standardports in beiden Richtungen', () => {
	const ports = { styr: 3000, pleje: 3100, vink: 3300, kvit: 3400 };
	const apps = Object.keys(ports) as (keyof typeof ports)[];
	for (const ich of apps) for (const wer of apps) {
		if (ich === wer) continue;
		for (const host of ['192.0.2.1', '[2001:db8::1]', 'haus.lan', 'haus.example.net', ich + '.lan']) {
			const hier = 'https://' + host + ':' + ports[ich];
			const dort = 'https://' + host.replace(ich + '.lan', wer + '.lan') + ':' + ports[wer];
			expect(nachbar(hier, ich, wer)).toBe(dort);
			expect(nachbar(dort, wer, ich)).toBe(hier);
		}
	}
});
it('bewahrt den Rückweg bei gleichem Docker-Port und verschiedenen Namen', () => {
	expect(nachbarn(['http://styr:3000'], 'styr', 'pleje')).toContainEqual({ eigene: 'http://styr:3000', dort: 'http://pleje:3000' });
	expect(nachbar('http://pleje:3000', 'pleje', 'styr')).toBe('http://styr:3000');
});
it('rät bei mehrdeutigen Namen und freien Ports keine Adresse', () => {
	for (const a of ['http://vink.lan:3100', 'http://pleje-vink.lan:3100', 'http://haus.lan:8443', 'http://haus.lan:3300', 'ftp://haus.lan:3100']) {
		expect(nachbarn([a], 'pleje', 'vink')).toEqual([]);
	}
});
it('behält den DNS-Schlusspunkt und tauscht keine Teile von Punycode aus', () => {
	expect(nachbar('http://pleje.lan.:3100', 'pleje', 'vink')).toBe('http://vink.lan.:3300');
	expect(nachbar('http://büro-pleje.lan:3100', 'pleje', 'vink')).toBe(new URL('http://büro-pleje.lan:3300').origin);
});

for (const lokal of [false, true]) {
	it('nutzt ausschließlich die ' + (lokal ? 'lokalen' : 'offiziellen') + ' Supervisor-Adressen', () => {
		const ids = { styr: 'caed59fb', pleje: '58ade7f9', vink: 'fd31855b', kvit: '8a37b347' };
		const apps = Object.keys(ids) as (keyof typeof ids)[];
		const adresse = (app: keyof typeof ids) => 'http://' + (lokal ? 'local' : ids[app]) + '-' + app + ':3000';
		for (const ich of apps) for (const wer of apps) {
			const eigene = adresse(ich);
			expect(nachbarn([eigene], ich, wer)).toEqual(ich === wer ? [] : [{ eigene, dort: adresse(wer) }]);
		}
	});
}

it('behandelt eigene Docker-Namen und öffentliche Adressen wie gewohnt', () => {
	expect(nachbar('http://lokal-pleje:3000', 'pleje', 'styr')).toBe('http://lokal-styr:3000');
	expect(nachbar('https://58ade7f9-pleje.example.net', 'pleje', 'styr')).toBeNull();
});
