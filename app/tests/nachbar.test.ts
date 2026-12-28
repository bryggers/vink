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
