import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { hole_konfiguration, oidc_konfig } from '#lib/server/anbieter';
import { anmeldung_beginnen, cookie_optionen, weiter_lesen } from '#lib/server/auth';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { fehler_ins_log, grund_von } from '#lib/server/anmeldefehler';
import { ist_token } from '#lib/server/einladung';

/**
 * Beginn der Anmeldung über OIDC: PKCE und State in kurzlebige Cookies,
 * dann zum Anbieter. Mit `?einladung=<token>` (von /einladung/[token])
 * reist die Einladung im Cookie mit und ordnet die Identität im Rückruf
 * dieser Einladung zu.
 *
 * SvelteKit 3 verbietet Weiterleitungen auf fremde Adressen, solange sie
 * nicht ausdrücklich erlaubt sind. Erlaubt sind nur der Ursprung des
 * Issuers und der des Autorisierungs-Endpunkts aus seiner Discovery.
 */
export const GET: RequestHandler = async ({ url, cookies, locals }) => {
	const weiter = weiter_lesen(url.searchParams.get('weiter'));
	if (locals.benutzer) redirect(303, weiter);
	if (!anmeldung_konfig().oidc) redirect(303, '/anmelden');

	let beginn;
	let erlaubt: string[];
	try {
		beginn = await anmeldung_beginnen(new URL('/anmelden/rueckruf', url.origin).href, Number(url.searchParams.get('versuch')) || 0);
		const auth_ende = (await hole_konfiguration()).serverMetadata().authorization_endpoint;
		erlaubt = [new URL(oidc_konfig().issuer).origin, ...(auth_ende ? [new URL(auth_ende).origin] : [])];
	} catch (ursache) {
		await fehler_ins_log('Anmeldung nicht begonnen', ursache);
		redirect(303, `/anmelden/fehler?grund=${grund_von(ursache)}`);
	}

	const optionen = cookie_optionen(url, 600);
	cookies.set('vink_pkce', beginn.code_verifier, optionen);
	cookies.set('vink_state', beginn.state, optionen);
	cookies.set('vink_weiter', weiter, optionen);
	const einladung = url.searchParams.get('einladung');
	if (einladung && ist_token(einladung)) cookies.set('vink_einladung', einladung, optionen);
	else cookies.delete('vink_einladung', { path: '/' });

	redirect(303, beginn.ziel, { external: erlaubt });
};
