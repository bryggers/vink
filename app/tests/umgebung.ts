/**
 * Ersatz für `$app/env/private` und `$app/env/public` in den Tests
 * (vitest.config.ts). Alles Freiwillige ist leer: kein Push, keine
 * Metriken, kein Alertmanager. Tests, die etwas davon brauchen, verbinden
 * es selbst (lib/server/verbindungen.ts).
 */
export const DATABASE_URL = 'pglite://speicher';
export const DB_VERBINDUNGEN = 1;
export const SCHEIN_BENUTZER: string | undefined = undefined;
export const TZ = 'Europe/Berlin';
export const OIDC_ISSUER: string | undefined = 'https://sso.test/realms/vink';
export const OIDC_CLIENT_ID: string | undefined = 'vink-test';
export const OIDC_CLIENT_SECRET: string | undefined = 'nicht-geheim';
export const OIDC_NAME = 'SSO';
export const OIDC_SCOPES: string[] | undefined = undefined;
export const OIDC_ANMELDUNG: 'eingeladen' | 'alle' | undefined = 'eingeladen';
export const OIDC_GRUPPEN: string[] = [];
export const OIDC_EMAILS: string[] = [];
export const LOKALE_KONTEN: boolean | undefined = undefined;
export const VAPID_PUBLIC_KEY: string | undefined = undefined;
export const VAPID_PRIVATE_KEY: string | undefined = undefined;
export const VAPID_SUBJECT: string | undefined = undefined;
export const EINGANG_SCHLUESSEL: string | undefined = 'fester-schluessel';
export const ALERTMANAGER_URL: string | undefined = undefined;
export const ALERTMANAGER_TOKEN: string | undefined = undefined;
export const IGNORIEREN: string[] = ['Watchdog', 'InfoInhibitor'];
export const UEBERNAHME_AM: string | undefined = '2026-12-18T00:00:00Z';
export const REGELN_URL: string | undefined = undefined;
export const REGELN_TOKEN: string | undefined = undefined;
export const REGELN_OEFFENTLICH: string | undefined = undefined;
export const MESSWERTE_URL: string | undefined = undefined;
export const MESSWERTE_TOKEN: string | undefined = undefined;
export const ERSATZ_URL: string | undefined = undefined;
export const ERSATZ_TOKEN: string | undefined = undefined;
export const ERSATZ_NAME = 'Ersatzweg';
export const METRIK_URL: string | undefined = undefined;
export const HAUSHALT_NAME: string | undefined = undefined;
export const EIGENE_ADRESSE: string | undefined = undefined;
