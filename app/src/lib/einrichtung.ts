/**
 * Fertige Einträge für die, die Alarme schicken oder lesen, mit Adresse
 * und Schlüssel dieser Instanz. Ausführlicher in docs/quellen.md.
 */
export type Wofuer = 'alertmanager' | 'grafana' | 'home_assistant' | 'pleje' | 'app' | 'lesen' | 'voll';

export const WOFUER: Record<Wofuer, { wort: string; name: string; bereich: 'melden' | 'lesen' | 'haushalt'; erklaerung: string }> = {
	alertmanager: {
		wort: 'Alertmanager',
		name: 'Alertmanager',
		bereich: 'melden',
		erklaerung: 'Schickt Alarme aus Prometheus oder vmalert als Webhook. Den fertigen Eintrag für alertmanager.yml gibt es gleich dazu.'
	},
	grafana: {
		wort: 'Grafana',
		name: 'Grafana',
		bereich: 'melden',
		erklaerung: 'Schickt Alarme aus Grafana Alerting über einen Contact Point „Webhook“.'
	},
	home_assistant: {
		wort: 'Home Assistant',
		name: 'Home Assistant',
		bereich: 'haushalt',
		erklaerung: 'Für die Integration „Vink“. Sie zeigt dort, was aktiv ist, schaltet stumm und meldet eigene Alarme.'
	},
	pleje: {
		wort: 'Pleje',
		name: 'Pleje',
		bereich: 'haushalt',
		erklaerung: 'Zum Eintragen in Pleje. Danach kennen sich beide Seiten.'
	},
	app: {
		wort: 'App oder Skript',
		name: 'App',
		bereich: 'melden',
		erklaerung: 'Meldet, was gerade gilt. Vink merkt selbst, was neu und was vorbei ist.'
	},
	lesen: {
		wort: 'Nur lesen',
		name: 'Lesen',
		bereich: 'lesen',
		erklaerung: 'Liest die aktiven Alarme und die Metriken, etwa für Prometheus. Ändern kann er nichts.'
	},
	voll: {
		wort: 'Voller Zugriff',
		name: 'Programm',
		bereich: 'haushalt',
		erklaerung: 'Lesen und melden mit einem Schlüssel, für Programme, die beides brauchen. Nur vergeben, wenn es nötig ist.'
	}
};

export function einrichtung(w: Wofuer, adresse: string, schluessel: string): { titel: string; text: string; hinweis: string } {
	switch (w) {
		case 'alertmanager':
			return {
				titel: 'Für alertmanager.yml',
				text: `route:
  receiver: vink
  group_by: [alertname]

receivers:
  - name: vink
    webhook_configs:
      - url: ${adresse}/eingang
        send_resolved: true
        http_config:
          authorization:
            credentials: ${schluessel}`,
				hinweis:
					'group_by: [alertname] macht aus jeder Alarmart eine Mitteilung. Laufen beide im selben Docker-Netz, geht auch die Adresse des Containers, z. B. http://vink:3000/eingang.'
			};
		case 'grafana':
			return {
				titel: 'Contact Point in Grafana',
				text: `Integration:                      Webhook
URL:                              ${adresse}/eingang
HTTP Method:                      POST
Authorization Header - Scheme:    Bearer
Authorization Header - Credentials: ${schluessel}`,
				hinweis: 'Unter Alerting › Notification configuration › Contact points, in älteren Fassungen gleich unter Contact points. Scheme und Credentials stehen unter „Optional Webhook settings“. „Disable resolved message“ aus lassen, sonst kommt keine Entwarnung.'
			};
		case 'home_assistant':
			return {
				titel: 'In Home Assistant eintragen',
				text: `Adresse:    ${adresse}
Schlüssel:  ${schluessel}`,
				hinweis: 'Einstellungen › Geräte & Dienste › Integration hinzufügen › Vink. Fehlt sie dort, erst die Integration installieren (Marketplace oder von Hand).'
			};
		case 'pleje':
			return {
				titel: 'In Pleje eintragen',
				text: `Server:     ${adresse}
Schlüssel:  ${schluessel}`,
				hinweis: 'In Pleje auf dein Profilbild, dann Verbindungen › Vink. Andersherum geht es genauso, hier unter Einstellungen › Apps.'
			};
		case 'app':
			return {
				titel: 'Den Stand melden',
				text: `curl -X PUT ${adresse}/api/v1/alarme \\
  -H 'Authorization: Bearer ${schluessel}' \\
  -H 'Content-Type: application/json' \\
  -d '{"alarme": [{
    "labels": {"alertname": "BackupAlt", "severity": "warning", "host": "nas"},
    "annotations": {"summary": "Sicherung ist alt", "description": "nas: seit 3 Tagen"}
  }]}'`,
				hinweis: 'Immer alles schicken, was gerade gilt. Was fehlt, gilt als behoben, eine leere Liste heißt: alles gut.'
			};
		case 'lesen':
		case 'voll':
			return {
				titel: 'Lesen',
				text: `curl ${adresse}/api/v1/alarme \\
  -H 'Authorization: Bearer ${schluessel}'

# Prometheus, scrape_configs:
- job_name: vink
  scheme: ${adresse.startsWith('https') ? 'https' : 'http'}
  static_configs: [{targets: ['${adresse.replace(/^https?:\/\//, '')}']}]
  authorization:
    credentials: ${schluessel}`,
				hinweis: 'Was sich sonst noch lesen lässt, steht in der Doku unter „Schnittstelle“.'
			};
	}
}
