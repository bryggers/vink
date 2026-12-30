import { expect, it } from 'vitest';
import { absender, adresse_von } from '#lib/server/absender';

it.each([
	['192.168.1.20', '192.168.1.20'],
	['::ffff:192.168.1.20', '192.168.1.20'],
	// Aus dem Internet: ein Anschluss, ein Zähler.
	['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
	['2001:0DB8:0001:0002::1', '2001:db8:1:2::/64'],
	['2001:db8::1', '2001:db8:0:0::/64'],
	['2001:db8:1:2::', '2001:db8:1:2::/64'],
	['::1', '0:0:0:0::/64'],
	// Im Haus und bei Tailscale: jedes Gerät für sich.
	['fd00::1', 'fd00::1'],
	['fd7a:115c:a1e0::1234:5678', 'fd7a:115c:a1e0::1234:5678'],
	['fe80::1%eth0', 'fe80::1'],
	['unbekannt', 'unbekannt'],
	['', '']
])('zählt %s als %s', (adresse, wer) => expect(absender(adresse)).toBe(wer));

it('merkt sich von einer Kopfzeile, die nur so tut, höchstens hundert Zeichen', () => expect(absender('x'.repeat(1_000_000))).toHaveLength(100));

it('nimmt die Verbindung selbst, wenn die Kopfzeile des Proxys fehlt', () => {
	const ohne = () => {
		throw new Error('Address header was specified with ADDRESS_HEADER=x-forwarded-for but is absent from request');
	};
	const von = (remoteAddress?: string) => ({ req: { socket: { remoteAddress } } });
	expect(adresse_von({ getClientAddress: () => '203.0.113.7', platform: von('172.18.0.1') })).toBe('203.0.113.7');
	expect(adresse_von({ getClientAddress: ohne, platform: von('192.168.1.51') })).toBe('192.168.1.51');
	expect(adresse_von({ getClientAddress: ohne, platform: von() })).toBe('unbekannt');
	expect(adresse_von({ getClientAddress: ohne })).toBe('unbekannt');
	// An einem Unix-Socket.
	expect(adresse_von({ getClientAddress: () => undefined as never })).toBe('unbekannt');
});
