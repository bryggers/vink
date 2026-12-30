/**
 * Wen die Bremse gegen Passwortraten zusammenzählt. Die Datei ist in Kvit, Pleje, Styr und Vink dieselbe.
 *
 * Aus dem Internet zählt bei IPv6 das ganze /64: So viel bekommt jeder Anschluss mindestens, und wer rät, nähme sich sonst für jeden
 * Versuch eine neue Adresse. Im Haus und bei Tailscale (`fc00::/7`, `fe80::/10`) teilen sich alle Geräte ein solches Netz, dort zählt
 * jedes für sich. IPv4 bleibt, wie es ist, auch wenn es als `::ffff:192.0.2.1` ankommt.
 */
import { isIPv6 } from 'node:net';

export function absender(adresse: string): string {
	const a = adresse.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, '').replace(/%.*$/, '');
	if (!isIPv6(a) || /^(f[cd]|fe[89ab])/.test(a)) return a.slice(0, 100);
	const [vorn, hinten = ''] = a.split('::').map((t) => (t ? t.split(':') : []));
	const luecke = a.includes('::') ? Array<string>(Math.max(0, 8 - vorn.length - hinten.length)).fill('0') : [];
	return `${[...vorn, ...luecke, ...hinten].slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/**
 * Von wo eine Anfrage kommt. Steht ADDRESS_HEADER, sagt es die Kopfzeile des Proxys. Kam jemand an ihm vorbei, etwa im Haus unter
 * http://192.168.1.20:3000, fehlt sie, und es zählt die Verbindung selbst. Sonst teilten sich alle, die so kommen, einen Zähler.
 */
export function adresse_von({ getClientAddress, platform }: { getClientAddress: () => string; platform?: unknown }): string {
	try {
		// An einem Unix-Socket (SOCKET_PATH) gibt es keine.
		return getClientAddress() || 'unbekannt';
	} catch {
		return (platform as { req?: { socket?: { remoteAddress?: string } } } | undefined)?.req?.socket?.remoteAddress ?? 'unbekannt';
	}
}
