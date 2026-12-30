import { expect, it } from 'vitest';
import { dort_oeffnen } from '#lib/adresse';

it.each([
	['https hinter einem Proxy', 'https://app.musterhaus.test', 'http://192.168.1.20:3100', true],
	['https am selben Namen, der Proxy leitet http nicht um', 'https://app.musterhaus.test', 'http://app.musterhaus.test', true],
	['Tailscale am selben Port', 'https://nas.tail1234.ts.net:3100', 'http://192.168.1.20:3100', true],
	['ORIGIN fehlt, der Server nimmt https an', 'https://192.168.1.20:3100', 'http://192.168.1.20:3100', false],
	['das Beispiel aus der Vorlage steht noch da', 'https://app.example.net', 'http://192.168.1.20:3100', false],
	['zwei Adressen im Heimnetz', 'http://192.168.1.20:3100', 'http://nas.local:3100', false],
	['umgezogen auf einen neuen Namen', 'https://alt.musterhaus.test', 'https://neu.musterhaus.test', false]
])('%s', (_, eingestellt, hier, dort) => {
	expect(dort_oeffnen(eingestellt, hier)).toBe(dort);
});
