/**
 * Ein kleiner OpenID-Connect-Anbieter für die Tests: Discovery, Schlüssel,
 * Token (prüft Client, Code und PKCE, signiert mit RS256, wechselt
 * Refresh-Tokens), Userinfo und Widerruf.
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { gegenstelle } from './hilfe';

const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');

export async function anbieter(person: Record<string, unknown>, client = { id: 'vink', secret: 'geheim' }) {
	const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const codes = new Map<string, string>();
	const refresh = new Set<string>();
	const widerrufen: string[] = [];
	const stand = { person };
	const g = await gegenstelle((a) => {
		const wurzel = g.url;
		switch (a.pfad) {
			case '/.well-known/openid-configuration':
				return {
					json: {
						issuer: wurzel,
						authorization_endpoint: `${wurzel}/auth`,
						token_endpoint: `${wurzel}/token`,
						userinfo_endpoint: `${wurzel}/userinfo`,
						revocation_endpoint: `${wurzel}/revoke`,
						jwks_uri: `${wurzel}/jwks`,
						scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
						response_types_supported: ['code'],
						code_challenge_methods_supported: ['S256'],
						id_token_signing_alg_values_supported: ['RS256']
					}
				};
			case '/jwks':
				return { json: { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] } };
			case '/token': {
				const f = new URLSearchParams(a.koerper);
				const [id, secret] = a.kopf.authorization?.startsWith('Basic ')
					? Buffer.from(a.kopf.authorization.slice(6), 'base64').toString().split(':').map(decodeURIComponent)
					: [f.get('client_id'), f.get('client_secret')];
				if (id !== client.id || secret !== client.secret) return { status: 401, json: { error: 'invalid_client' } };
				if (f.get('grant_type') === 'refresh_token') {
					if (!refresh.delete(f.get('refresh_token') ?? '')) return { status: 400, json: { error: 'invalid_grant' } };
				} else {
					const probe = codes.get(f.get('code') ?? '');
					codes.delete(f.get('code') ?? '');
					const stimmt = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') === probe;
					if (!stimmt) return { status: 400, json: { error: 'invalid_grant' } };
				}
				const jetzt = Math.floor(Date.now() / 1000);
				const teil = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${b64({ iss: wurzel, aud: client.id, iat: jetzt, exp: jetzt + 300, ...stand.person })}`;
				const neu = randomUUID();
				refresh.add(neu);
				return {
					json: {
						token_type: 'Bearer',
						access_token: 'zugriff',
						expires_in: 300,
						refresh_token: neu,
						id_token: `${teil}.${sign('RSA-SHA256', Buffer.from(teil), privateKey).toString('base64url')}`
					}
				};
			}
			case '/userinfo':
				return a.kopf.authorization === 'Bearer zugriff' ? { json: stand.person } : { status: 401 };
			case '/revoke':
				widerrufen.push(new URLSearchParams(a.koerper).get('token') ?? '');
				return { json: {} };
		}
	});
	return {
		...g,
		client,
		stand,
		refresh,
		widerrufen,
		/** Die Person sagt beim Anbieter ja: Code zu dieser Anfrage, als Adresse für den Rückruf. */
		zustimmen(ziel: string) {
			const q = new URL(ziel).searchParams;
			const code = randomUUID();
			codes.set(code, q.get('code_challenge') ?? '');
			return new URL(`${q.get('redirect_uri')}?${new URLSearchParams({ code, state: q.get('state') ?? '' })}`);
		}
	};
}
