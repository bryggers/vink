import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * Alle Umgebungsvariablen von Vink an einer Stelle, mit Prüfung beim
 * Start. Fährt der Server hoch, stimmt die Konfiguration – statt dass der
 * erste Alarm in einen Fehler läuft. Pflicht ist nur DATABASE_URL.
 *
 * Alertmanager, Regeln, Messwerte und Ersatzweg lassen sich auch in der
 * App verbinden (Einstellungen › Quellen). Was dort gesichert ist, hat
 * Vorrang vor den Variablen hier.
 *
 * Was von mehreren Variablen zusammen abhängt (OIDC halb eingerichtet,
 * gar keine Anmeldung möglich), prüft `anmeldung_konfig()` in
 * lib/server/anmeldung_konfig.ts beim Start.
 */

/** Pflichtwert: muss gesetzt und nicht leer sein. */
const pflicht = (name: string) => (wert: string | undefined) => {
	if (!wert) throw new Error(`${name} fehlt.`);
	return wert;
};

/** Darf fehlen – dann ist die zugehörige Funktion schlicht aus. */
const freiwillig = (wert: string | undefined) => wert?.trim() || undefined;

/** Kommaliste, leer = keine Einträge. */
const liste = (wert: string | undefined) =>
	(wert ?? '')
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);

/** Einer aus einer festen Auswahl, sonst Fehler mit den erlaubten Werten. */
const auswahl =
	<T extends string>(name: string, werte: readonly T[], standard?: T) =>
	(wert: string | undefined): T | undefined => {
		const w = wert?.trim().toLowerCase();
		if (!w) return standard;
		if (!(werte as readonly string[]).includes(w)) {
			throw new Error(`${name} kennt nur ${werte.map((x) => `"${x}"`).join(' oder ')}, nicht "${wert}".`);
		}
		return w as T;
	};

/** http(s)-Adresse ohne Schrägstrich am Ende, oder leer. */
const adresse = (name: string) => (wert: string | undefined) => {
	const w = freiwillig(wert);
	if (!w) return undefined;
	let url: URL;
	try {
		url = new URL(w);
	} catch {
		throw new Error(`${name} ist keine Adresse: "${w}".`);
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`${name} muss mit http:// oder https:// beginnen.`);
	return w.replace(/\/+$/, '');
};

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'Postgres-Verbindung, z. B. postgres://vink:passwort@db:5432/vink',
		schema: pflicht('DATABASE_URL')
	},
	DB_VERBINDUNGEN: {
		description: 'Höchstzahl gleichzeitiger Datenbankverbindungen. Standard 10; mit PGlite in der Entwicklung 1.',
		schema: (wert) => Number(wert) || 10
	},
	SCHEIN_BENUTZER: {
		description: 'Nur in `npm run dev`: ohne Anmeldung als dieser Benutzername angemeldet. Im gebauten Server ohne Wirkung.',
		schema: freiwillig
	},
	TZ: {
		description:
			'Zeitzone für Uhrzeiten, Tage und die Nachtruhe, für alle Geräte gleich, z. B. Europe/Zurich. Standard: Europe/Berlin.',
		public: true,
		schema: (wert) => {
			const zone = wert?.trim() || 'Europe/Berlin';
			try {
				new Intl.DateTimeFormat('de-DE', { timeZone: zone });
			} catch {
				throw new Error(`TZ kennt die Zeitzone "${zone}" nicht. Beispiel: Europe/Berlin.`);
			}
			return zone;
		}
	},

	/* --- Anmeldung über OpenID Connect (freiwillig) ------------------- */
	OIDC_ISSUER: {
		description:
			'Adresse des OpenID-Connect-Anbieters (Issuer), unter der /.well-known/openid-configuration liegt, z. B. https://sso.example.org/realms/haushalt. Leer = keine Anmeldung über OIDC. Braucht OIDC_CLIENT_ID.',
		// Der Schrägstrich am Ende gehört bei manchen Anbietern dazu.
		schema: (wert) => {
			const w = freiwillig(wert);
			adresse('OIDC_ISSUER')(w);
			return w;
		}
	},
	OIDC_CLIENT_ID: { description: 'Client-ID von Vink beim Anbieter. Braucht OIDC_ISSUER.', schema: freiwillig },
	OIDC_CLIENT_SECRET: {
		description: 'Client-Secret. Leer = öffentlicher Client: Vink meldet sich dann nur mit PKCE an, ohne Secret.',
		schema: freiwillig
	},
	OIDC_NAME: {
		description: 'Beschriftung des Knopfs „Mit … anmelden“. Standard: SSO.',
		schema: (wert) => wert?.trim() || 'SSO'
	},
	OIDC_SCOPES: {
		description:
			'Scopes, durch Leerzeichen getrennt. Leer = "openid profile email", dazu offline_access und bei OIDC_GRUPPEN groups, wenn der Anbieter es anbietet. Ohne Refresh-Token gleicht Vink Name und Bild nur bei der Anmeldung ab, nicht täglich.',
		schema: (wert) => {
			const teile = (wert ?? '').split(/[\s,]+/).filter(Boolean);
			if (teile.length === 0) return undefined;
			if (!teile.includes('openid')) throw new Error('OIDC_SCOPES muss "openid" enthalten.');
			return teile;
		}
	},
	OIDC_ANMELDUNG: {
		description:
			'Wer sich über OIDC ein neues Konto anlegen darf. "eingeladen" (Standard): nur mit einer Einladung aus Einstellungen › Personen oder wer zu OIDC_GRUPPEN oder OIDC_EMAILS passt. "alle": jede Person, die der Anbieter durchlässt (sind OIDC_GRUPPEN oder OIDC_EMAILS gesetzt, nur wer dazu passt). Wer sich schon einmal darüber angemeldet hat, darf immer; die erste Anmeldung in einem leeren Vink legt das erste Konto an.',
		schema: auswahl('OIDC_ANMELDUNG', ['eingeladen', 'alle'] as const, 'eingeladen')
	},
	OIDC_GRUPPEN: {
		description: 'Kommaliste von Gruppen aus dem Anspruch `groups`. Wer in einer davon ist, darf ein Konto anlegen.',
		schema: liste
	},
	OIDC_EMAILS: {
		description:
			'Kommaliste von E-Mail-Adressen oder Domains ("@example.org"). Wer dazu passt (und deren Adresse der Anbieter nicht als unbestätigt meldet), darf ein Konto anlegen.',
		schema: (wert) => liste(wert).map((e) => e.toLowerCase())
	},

	/* --- Lokale Konten ------------------------------------------------ */
	LOKALE_KONTEN: {
		description:
			'"an" oder "aus": Anmeldung mit Benutzername und Passwort. Standard: an, wenn OIDC nicht eingerichtet ist, sonst aus.',
		schema: (wert) => {
			const w = auswahl('LOKALE_KONTEN', ['an', 'aus'] as const)(wert);
			return w === undefined ? undefined : w === 'an';
		}
	},

	/* --- Web Push. Fehlen die Schlüssel, gibt es keine Mitteilungen. --- */
	VAPID_PUBLIC_KEY: {
		description: 'Öffentlicher VAPID-Schlüssel für Web Push. Erzeugen mit `npx web-push generate-vapid-keys`.',
		public: true,
		schema: freiwillig
	},
	VAPID_PRIVATE_KEY: { description: 'Privater VAPID-Schlüssel. Leer = keine Mitteilungen.', schema: freiwillig },
	VAPID_SUBJECT: { description: 'Kontakt für den Push-Dienst, z. B. mailto:admin@example.org. Das Abbild nimmt sonst die Projektseite, ohne Docker gibt es ohne ihn keine Mitteilungen.', schema: freiwillig },

	/* --- Woher die Alarme kommen --------------------------------------- */
	EINGANG_SCHLUESSEL: {
		description:
			'Fester Schlüssel für den Webhook POST /eingang (Authorization: Bearer …), für Einrichtungen, die alles in Dateien halten. Sonst Schlüssel unter Einstellungen › Schlüssel anlegen.',
		schema: freiwillig
	},
	ALERTMANAGER_URL: {
		description:
			'API von Alertmanager, z. B. http://alertmanager:9093. Damit gleicht Vink die aktiven Alarme ab und schaltet dort stumm. Leer = Vink schaltet selbst stumm und verlässt sich auf den Webhook. Benutzer und Passwort gehen als https://name:passwort@host.',
		schema: adresse('ALERTMANAGER_URL')
	},
	ALERTMANAGER_TOKEN: { description: 'Bearer-Token für Alertmanager, wenn er einen verlangt.', schema: freiwillig },
	IGNORIEREN: {
		description:
			'Kommaliste von Alarmnamen, die Vink nie zeigt oder meldet. Standard: Watchdog,InfoInhibitor (dauerfeuernde Hilfsalarme aus kube-prometheus). "keine" = nichts ignorieren.',
		schema: (wert) => {
			const w = liste(wert);
			if (w.length === 0) return ['Watchdog', 'InfoInhibitor'];
			return w.length === 1 && w[0].toLowerCase() === 'keine' ? [] : w;
		}
	},
	UEBERNAHME_AM: {
		description:
			'Beim Umstieg von einem anderen Empfänger: ISO-Zeitpunkt der Umstellung. Alarme, die davor begannen und Vink schon aus dem Abgleich kennt, trägt es still ein, statt sie noch einmal zu melden.',
		schema: (wert) => {
			const w = freiwillig(wert);
			if (!w) return undefined;
			if (Number.isNaN(new Date(w).getTime())) throw new Error('UEBERNAHME_AM ist kein Zeitpunkt.');
			return w;
		}
	},

	/* --- Regeln und Messwerte (freiwillig) ------------------------------ */
	REGELN_URL: {
		description:
			'Woher Vink die Alarmregeln liest: vmalert oder Prometheus, z. B. http://vmalert:8880 oder http://prometheus:9090. Leer = MESSWERTE_URL, sonst gibt es den Bereich „Regeln“ nicht.',
		schema: adresse('REGELN_URL')
	},
	REGELN_TOKEN: { description: 'Bearer-Token dafür, wenn nötig.', schema: freiwillig },
	REGELN_OEFFENTLICH: {
		description:
			'Adresse derselben Oberfläche im Browser, z. B. https://vmalert.example.org, für Links aus Alarmen. Leer = Link nur, wenn die Quelle im Alarm selbst eine erreichbare Adresse nennt.',
		schema: adresse('REGELN_OEFFENTLICH')
	},
	MESSWERTE_URL: {
		description:
			'Prometheus-API zum Lesen, z. B. http://prometheus:9090 oder http://victoriametrics:8428. Für die Verlaufskurve im Alarm und „Schwelle ausprobieren“. Leer = REGELN_URL, wenn das ein Prometheus ist.',
		schema: adresse('MESSWERTE_URL')
	},
	MESSWERTE_TOKEN: { description: 'Bearer-Token dafür, wenn nötig.', schema: freiwillig },

	/* --- Ersatzweg (freiwillig) ----------------------------------------- */
	ERSATZ_URL: {
		description:
			'Webhook, an den Vink einen Alarm unverändert weitergibt, solange kein Gerät angemeldet ist oder keines erreicht wird, z. B. ein Webhook in Home Assistant.',
		schema: adresse('ERSATZ_URL')
	},
	ERSATZ_TOKEN: { description: 'Bearer-Token dafür, wenn nötig.', schema: freiwillig },
	ERSATZ_NAME: {
		description: 'Wie der Ersatzweg in der Oberfläche heißt, z. B. Home Assistant.',
		schema: (wert) => wert?.trim() || 'Ersatzweg'
	},

	/* --- Sonstiges ------------------------------------------------------ */
	METRIK_URL: {
		description:
			'Zahlen über Vink selbst jede Minute im Prometheus-Textformat dorthin schicken, z. B. http://victoriametrics:8428/api/v1/import/prometheus. Leer = aus. Dieselben Zahlen liest Prometheus unter /metrics (docs/betrieb.md).',
		schema: freiwillig
	},
	EIGENE_ADRESSE: {
		description:
			'Unter welcher Adresse andere Server Vink erreichen, z. B. http://vink:3000. Nur nötig, wenn sie sich von der im Browser (ORIGIN) unterscheidet. Pleje bekommt sie beim Verbinden genannt.',
		schema: adresse('EIGENE_ADRESSE')
	},
	HAUSHALT_NAME: {
		description: 'Name dieser Instanz für Programme (GET /api/v1/info). Leer = keiner.',
		schema: freiwillig
	}
});
