import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { json, redirect } from '@sveltejs/kit';
import { dev } from '$app/env';
import { AUFTRAG_KOPF, gefragt_lesen, GEFRAGT_KOPF, STAND_KOPF, stand_schreiben, ZWEIFEL_KOPF } from '#lib/frische';
import { ist_uuid } from '#lib/uuid';
import { SCHEIN_BENUTZER } from '$app/env/private';
import { abgewiesen_merken, abgewiesen_vorbei } from '#lib/server/abgewiesen';
import { absender, adresse_von } from '#lib/server/absender';
import { abgleich_wenn_faellig, alle_wenn_faellig } from '#lib/server/abgleich';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { aus_kopfzeile, schluessel_aufloesen, type Bereich, type SchluesselBereich } from '#lib/server/api_schluessel';
import { nur_einmal } from '#lib/server/auftraege';
import { SITZUNGS_COOKIE, benutzer_nach_namen, benutzer_uebernehmen, sitzung_pruefen, sitzungs_cookie_setzen, sitzungs_hash } from '#lib/server/auth';
import { db_schliessen } from '#lib/server/db';
import { alle_stroeme_schliessen, stand } from '#lib/server/live';
import { log_schuetzen } from '#lib/server/protokoll';
import { push_bereit } from '#lib/server/push';
import { starten, stoppen } from '#lib/server/takt';
import { zu_gross } from '#lib/server/zu_gross';

let beenden_registriert = false;

export const init: ServerInit = () => {
	log_schuetzen();
	// Wirft mit einer Anleitung, wenn niemand hineinkäme (OIDC halb eingerichtet, lokale Konten aus).
	const a = anmeldung_konfig();
	console.log(`Vink: Anmeldung ${[a.lokal && 'mit lokalen Konten', a.oidc && `über ${a.oidc.name} (${a.oidc.issuer})`].filter(Boolean).join(' und ')}.`);
	if (!push_bereit()) console.warn('Vink: Keine Mitteilungen, es fehlt VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY oder VAPID_SUBJECT.');
	starten();
	if (beenden_registriert) return;
	beenden_registriert = true;
	// Offene Ereignisströme sofort schließen, sonst wartet der Server beim Beenden 30 s auf sie.
	process.on('SIGTERM', alle_stroeme_schliessen);
	process.on('SIGINT', alle_stroeme_schliessen);
	// Die Datenbank zuletzt: Wer sie danach noch braucht, bekommt einen Fehler.
	process.on('sveltekit:shutdown', () => {
		void stoppen().then(db_schliessen).catch((f) => console.error('Vink: Fehler beim Beenden:', f));
	});
};

/** Wege, die ohne Anmeldung erreichbar sein müssen. */
const offen = [
	// Anmeldeseite, OIDC-Ablauf, Rückruf und Fehlerseite.
	'/anmelden',
	'/abmelden',
	'/abgemeldet',
	// Erstes Konto, solange niemand angelegt ist.
	'/einrichten',
	// Einladung und Link zum neuen Passwort: Wer sie öffnet, kommt noch nicht hinein.
	'/einladung',
	'/passwort',
	'/gesundheit',
	// Pleje von nebenan (lib/server/klopfen.ts).
	'/api/v1/anklopfen',
	'/api/v1/home-assistant',
	'/manifest.webmanifest',
	// SvelteKit liefert den Service Worker unter diesem Namen aus. Er darf
	// nicht in den Login umgeleitet werden, sonst gibt es keine Mitteilungen.
	'/service-worker.js'
];

const unter = (pfad: string, wurzel: string) => pfad === wurzel || pfad.startsWith(`${wurzel}/`);

/**
 * Wege für Programme und welcher Bereich dort genügt. `null` heißt: kein solcher Weg. Prüfen, ob sich der
 * Schlüssel eignet, darf jeder (`GET /api/v1/info`). Der vom Anklopfen
 * taugt nur dafür und zum Verbinden.
 */
function verlangt(pfad: string, methode: string): Bereich[] | null {
	if (pfad === '/eingang') return ['melden', 'haushalt'];
	if (pfad === '/metrics') return ['lesen', 'haushalt'];
	if (!unter(pfad, '/api')) return null;
	if (pfad === '/api/v1/info') return ['melden', 'lesen', 'haushalt', 'klopfen'];
	if (methode === 'GET' || methode === 'HEAD') return ['lesen', 'haushalt'];
	// Eine verbundene App darf ihre eigene Verbindung erneuern und trennen. Ob es ihre ist, prüft der Weg.
	if (unter(pfad, '/api/v1/verbund')) return ['melden', 'haushalt', 'klopfen'];
	return pfad === '/api/v1/alarme' && methode === 'PUT' ? ['melden', 'haushalt'] : ['haushalt'];
}

// Neue Wege sind für eingeschränkte Schlüssel erst nach ausdrücklicher Freigabe offen.
// Welche Angaben und Aktionen erlaubt sind, prüfen die einzelnen Wege.
function ha_weg(pfad: string, methode: string) {
	if (methode === 'GET' || methode === 'HEAD') return /^\/api\/v1\/(info|alarme(?:\/[0-9]+)?|stumm|ereignisse|verbund)$/.test(pfad);
	if (methode === 'PUT') return pfad === '/api/v1/alarme';
	if (methode === 'POST') return /^\/api\/v1\/(stumm|wartung|verbund)$/.test(pfad);
	return methode === 'DELETE' && /^\/api\/v1\/(stumm\/[^/]+|wartung|verbund\/[^/]+)$/.test(pfad);
}

/** Niemand rahmt Vink ein, um einen Tipp auf „Stummschalten“ zu stehlen. */
const SCHUTZ = { 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };

const BEREICH_TEXT: Record<SchluesselBereich, string> = { melden: '„Alarme melden“', lesen: '„Nur lesen“', haushalt: '„Voller Zugriff“' };

export const handle: Handle = async (anfrage) => {
	const { event } = anfrage;
	// Vor dem Laden: Was währenddessen geschieht, steckt womöglich nicht mehr in der Antwort.
	event.locals.frische = { ...stand(), gefragt: gefragt_lesen(event.request.headers.get(GEFRAGT_KOPF)) };
	event.locals.zweifel = event.request.headers.has(ZWEIFEL_KOPF);
	const antwort = await einlassen(anfrage);
	// Und nach einer Aktion: So erkennt die Seite ihre eigene Änderung, wenn die Leitung sie meldet.
	if (event.request.headers.has('x-sveltekit-action')) antwort.headers.set(STAND_KOPF, stand_schreiben(stand()));
	for (const [k, w] of Object.entries(SCHUTZ)) if (!antwort.headers.has(k)) antwort.headers.set(k, w);
	return antwort;
};

const einlassen: Handle = async ({ event, resolve }) => {
	const pfad = event.url.pathname;
	const programm = verlangt(pfad, event.request.method);

	/*
	 * Mit Schlüssel (lib/server/api_schluessel.ts): Er gilt nur auf den
	 * Wegen für Programme und öffnet keine Seite. Die Antworten sind JSON,
	 * nie eine Umleitung zur Anmeldung.
	 */
	if (programm) {
		const klartext = aus_kopfzeile(event.request.headers.get('authorization'));
		if (klartext) {
			const treffer = await schluessel_aufloesen(klartext, { probe: pfad === '/api/v1/info' });
			// Wer Alarme schickt, und nur der: Kommt davon nichts an, sollen es auch die Menschen erfahren.
			const alarme = pfad === '/eingang' || (pfad === '/api/v1/alarme' && event.request.method === 'PUT');
			if (!treffer) {
				if (alarme) abgewiesen_merken(klartext, absender(adresse_von(event)));
				return json({ fehler: 'Dieser Schlüssel gilt nicht (mehr).' }, { status: 401 });
			}
			// Mit dem Schlüssel aus dem Verbund sieht Pleje nach, ob Vink es noch kennt und erreicht. Mehr zeigt der Weg ihm nicht.
			const eigene_verbindung = treffer.fuer === 'pleje' && treffer.bereich === 'melden' && pfad === '/api/v1/verbund' && event.request.method === 'GET';
			if (!programm.includes(treffer.bereich) && !eigene_verbindung) {
				return json({ fehler: `Dafür braucht es einen Schlüssel mit dem Bereich ${programm.flatMap((b) => (b === 'klopfen' ? [] : BEREICH_TEXT[b])).join(' oder ')}.` }, { status: 403 });
			}
			if (treffer.freigaben && !ha_weg(pfad, event.request.method)) {
				return json({ fehler: 'Dieser Weg ist für den Schlüssel nicht freigegeben.' }, { status: 403 });
			}
			if (alarme) abgewiesen_vorbei(absender(adresse_von(event)));
			event.locals.schluessel = treffer;
			return resolve(event);
		}
		if (pfad === '/eingang' || pfad === '/metrics') {
			return json({ fehler: 'Schlüssel fehlt (Authorization: Bearer …).' }, { status: 401, headers: { 'www-authenticate': 'Bearer' } });
		}
	}

	const sitzungs_id = event.cookies.get(SITZUNGS_COOKIE);
	if (dev && SCHEIN_BENUTZER) {
		// Nur in `npm run dev`: angemeldet ohne Anmeldung. Im gebauten Server ist `dev` falsch, dort greift das nie.
		event.locals.benutzer =
			(await benutzer_nach_namen(SCHEIN_BENUTZER)) ??
			(await benutzer_uebernehmen({
				sub: `schein:${SCHEIN_BENUTZER}`,
				benutzername: SCHEIN_BENUTZER,
				anzeigename: SCHEIN_BENUTZER.charAt(0).toUpperCase() + SCHEIN_BENUTZER.slice(1),
				email: null,
				bild_url: null
			}));
	} else if (sitzungs_id) {
		const ergebnis = await sitzung_pruefen(sitzungs_id);
		if (ergebnis) {
			event.locals.benutzer = ergebnis.benutzer;
			event.locals.sitzung = sitzungs_hash(sitzungs_id);
			// Name und Bild vom Anbieter, einmal am Tag im Hintergrund.
			abgleich_wenn_faellig(ergebnis.benutzer);
			alle_wenn_faellig();
			// Rollierende Verlängerung: Wer die App benutzt, bleibt drin.
			if (ergebnis.verlaengert_bis) sitzungs_cookie_setzen(event.cookies, event.url, sitzungs_id);
		} else {
			event.cookies.delete(SITZUNGS_COOKIE, { path: '/' });
		}
	}

	if (!event.locals.benutzer && !offen.some((o) => unter(pfad, o))) {
		if (programm) return json({ fehler: 'Schlüssel fehlt (Authorization: Bearer …).' }, { status: 401 });
		// Datenwege der Seiten bekommen 401 statt einer Umleitung.
		if (pfad === '/live' || unter(pfad, '/push') || event.request.headers.get('x-sveltekit-action')) {
			return json({ fehler: 'Nicht angemeldet.' }, { status: 401 });
		}
		redirect(303, `/anmelden?weiter=${encodeURIComponent(pfad + event.url.search)}`);
	}
	const nein = event.locals.benutzer ? null : await zu_gross(event);
	if (nein) return nein;

	const weiter = async () =>
		resolve(event, {
			// Unter welcher Adresse Vink sich kennt; AdressHinweis.svelte vergleicht sie mit der im Browser.
			transformPageChunk: ({ html }) => html.replace('%vink.adresse%', event.url.origin)
		});
	const auftrag = event.request.headers.get(AUFTRAG_KOPF) ?? '';
	// Nur wer angemeldet ist: Fremde sollen hier nichts hinterlassen können.
	return event.locals.benutzer && event.request.headers.has('x-sveltekit-action') && ist_uuid(auftrag) ? nur_einmal(auftrag, weiter) : weiter();
};
