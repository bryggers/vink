/**
 * Was bei der Anmeldung über OIDC schiefgehen kann, als Grund mit einer
 * Anleitung. Die Fehlerseite (/anmelden/fehler?grund=…) zeigt Titel und
 * Text, das Log bekommt die Einzelheiten.
 */
import { woran } from './woran';

export type FehlerGrund =
	| 'issuer'
	| 'zertifikat'
	| 'redirect'
	| 'client'
	| 'scope'
	| 'uhr'
	| 'verboten'
	| 'abgelehnt'
	| 'abgelaufen'
	| 'einladung'
	| 'entfernt'
	| 'unbekannt';

export const FEHLERGRUENDE: readonly FehlerGrund[] = [
	'issuer',
	'zertifikat',
	'redirect',
	'client',
	'scope',
	'uhr',
	'verboten',
	'abgelehnt',
	'abgelaufen',
	'einladung',
	'entfernt',
	'unbekannt'
];

export class AnmeldeFehler extends Error {
	constructor(
		readonly grund: FehlerGrund,
		message: string,
		options?: { cause?: unknown }
	) {
		super(message, options);
		this.name = 'AnmeldeFehler';
	}
}

/** Was die Fehlerseite braucht, um konkret zu werden. */
export type FehlerUmfeld = {
	issuer: string | null;
	name: string;
	rueckruf: string;
	anmeldung: 'eingeladen' | 'alle';
	gruppen: string[];
	emails: string[];
};

export function fehler_text(grund: FehlerGrund, u: FehlerUmfeld): { titel: string; text: string; hilfe?: string } {
	switch (grund) {
		case 'issuer':
			return {
				titel: `${u.name} ist nicht erreichbar`,
				text: `Vink erreicht den Anbieter unter ${u.issuer ?? '(OIDC_ISSUER fehlt)'} nicht.`,
				hilfe:
					'OIDC_ISSUER prüfen: Unter dieser Adresse plus /.well-known/openid-configuration muss der Server von Vink aus eine Antwort bekommen (DNS, Netz, Zertifikat).'
			};
		case 'zertifikat':
			return {
				titel: 'Zertifikat nicht anerkannt',
				text: `Vink kennt die Stelle nicht, die das Zertifikat von ${u.issuer ?? u.name} ausgestellt hat.`,
				hilfe: 'Eine eigene Zertifizierungsstelle braucht Vink als Datei, siehe NODE_EXTRA_CA_CERTS in der Anleitung.'
			};
		case 'redirect':
			return {
				titel: 'Rücksprungadresse abgelehnt',
				text: `${u.name} kennt die Rücksprungadresse von Vink nicht.`,
				hilfe: `Beim Anbieter als Redirect-URI eintragen: ${u.rueckruf}`
			};
		case 'client':
			return {
				titel: `${u.name} kennt Vink nicht`,
				text: 'Der Anbieter hat die Zugangsdaten von Vink abgelehnt (invalid_client).',
				hilfe:
					'OIDC_CLIENT_ID und OIDC_CLIENT_SECRET mit dem Client beim Anbieter vergleichen. Ein öffentlicher Client braucht kein Secret, ein vertraulicher eins.'
			};
		case 'scope':
			return {
				titel: `${u.name} lehnt die Anfrage ab`,
				text: 'Vink darf dort nicht nach allem fragen, was es braucht (invalid_scope).',
				hilfe: 'Dem Client beim Anbieter die Scopes openid, profile und email erlauben, für OIDC_GRUPPEN auch groups. Oder OIDC_SCOPES anpassen.'
			};
		case 'uhr':
			return {
				titel: 'Die Uhr geht falsch',
				text: 'Die Zeitangaben im Anmeldetoken passen nicht zur Uhr des Servers.',
				hilfe: 'Die Uhrzeit auf dem Server von Vink und beim Anbieter prüfen (NTP).'
			};
		case 'verboten': {
			const wege = [
				u.anmeldung === 'alle' && !u.gruppen.length && !u.emails.length ? null : 'eine Einladung aus Einstellungen › Personen',
				// Welche, steht nur im Log: Diese Seite sieht jeder, auch ohne Anmeldung.
				u.gruppen.length ? 'eine freigegebene Gruppe' : null,
				u.emails.length ? 'eine freigegebene E-Mail-Adresse' : null
			].filter(Boolean);
			return {
				titel: 'Kein Zugang',
				text: 'Für dieses Konto gibt es in Vink noch keinen Zugang.',
				hilfe: `Neue Konten brauchen ${wege.join(' oder ') || 'eine Einladung'}. Wer schon in Vink ist, kann unter Einstellungen › Personen einladen. Einrichten lässt es sich mit OIDC_ANMELDUNG, OIDC_GRUPPEN und OIDC_EMAILS.`
			};
		}
		case 'abgelehnt':
			return {
				titel: 'Anmeldung abgebrochen',
				text: `${u.name} hat die Anmeldung nicht bestätigt.`
			};
		case 'abgelaufen':
			return {
				titel: 'Anmeldung abgelaufen',
				text: 'Der Anmeldeversuch ist älter als zehn Minuten oder wurde in einem anderen Fenster begonnen.'
			};
		case 'einladung':
			return {
				titel: 'Einladung gilt nicht mehr',
				text: 'Die Einladung ist abgelaufen, schon benutzt oder zurückgezogen.',
				hilfe: 'Um eine neue Einladung bitten.'
			};
		case 'entfernt':
			return {
				titel: 'Kein Zugang mehr',
				text: 'Dieses Konto wurde aus Vink entfernt.',
				hilfe: 'Wer noch dabei ist, kann dich unter Einstellungen › Personen zurückholen oder dir eine Einladung schicken.'
			};
		default:
			return {
				titel: 'Anmeldung gescheitert',
				text: `${u.name} hat die Anmeldung nicht abgeschlossen.`,
				hilfe: 'Bleibt es dabei, hilft, wer den Server betreut.'
			};
	}
}

const text_von = (x: unknown) => {
	const o = x as { error?: unknown; error_description?: unknown; message?: unknown } | null;
	return [o?.error, o?.error_description, o?.message].filter((t) => typeof t === 'string').join(' ');
};

/**
 * Ordnet einen Fehler von openid-client einem Grund zu. Die Bibliothek
 * wirft `ResponseBodyError` (mit `error`) für Antworten des Anbieters und
 * `OperationProcessingError` (mit `code`) für eigene Prüfungen.
 */
export function grund_von(ursache: unknown): FehlerGrund {
	if (ursache instanceof AnmeldeFehler) return ursache.grund;
	const o = ursache as { error?: unknown; code?: unknown; cause?: unknown } | null;
	const fehler = typeof o?.error === 'string' ? o.error : '';
	const alles = `${text_von(ursache)} ${text_von(o?.cause)}`.toLowerCase();
	if (fehler === 'invalid_client' || fehler === 'unauthorized_client' || o?.code === 'OAUTH_WWW_AUTHENTICATE_CHALLENGE') return 'client';
	if (fehler === 'invalid_scope') return 'scope';
	if (/redirect[_ ]?ur[il]/.test(alles)) return 'redirect';
	if (o?.code === 'OAUTH_JWT_TIMESTAMP_CHECK_FAILED') return 'uhr';
	if (fehler === 'access_denied' || fehler === 'login_required' || fehler === 'consent_required') return 'abgelehnt';
	if (o?.code === 'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED' || o?.code === 'OAUTH_INVALID_RESPONSE') {
		return /state/.test(alles) ? 'abgelaufen' : 'unbekannt';
	}
	return 'unbekannt';
}

/**
 * Für das Log: Was openid-client wirft, ausgepackt. Die Bibliothek hängt
 * die Antwort des Anbieters als `cause` an, und ein `Response` landet
 * sonst als nichtssagendes "[object Response]" im Log.
 */
export async function fehler_ins_log(wo: string, ursache: unknown) {
	// Die erste Zeile sagt schon alles: Wer das Log nach „[anmeldung]“ durchsucht, sieht nur sie.
	console.error(`[anmeldung] ${wo}: ${woran(ursache)}\n`, ursache);
	const inneres = (ursache as { cause?: unknown })?.cause;
	for (const kandidat of [ursache, inneres]) {
		if (kandidat instanceof Response) {
			const text = await kandidat.text().catch(() => '(nicht lesbar)');
			console.error(
				`[anmeldung] Antwort des Anbieters: HTTP ${kandidat.status} ${kandidat.statusText} – ${text.slice(0, 600)}`
			);
		}
	}
}
