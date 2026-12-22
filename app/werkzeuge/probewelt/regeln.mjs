/**
 * Erfundene Alarmregeln, wie sie in einem kleinen Netz üblich sind. Für
 * die lokale Entwicklung (server.mjs), die Tests und die Bildschirmfotos.
 * `reihe` sagt, wie der Messwert je Instanz über die Zeit aussieht:
 * eine Funktion von t (0 = vor einer Woche, 1 = jetzt).
 */
const welle = (t, n, stark) => Math.sin(t * Math.PI * 2 * n) * stark;

export const GRUPPEN = [
	{
		name: 'speicher',
		intervall: 60,
		regeln: [
			{
				name: 'PlatteFastVoll',
				query: '100 * (1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes) > 85',
				wartezeit: 900,
				labels: { severity: 'warning' },
				annotations: { summary: 'Platte fast voll', description: '{{ $labels.mountpoint }} auf {{ $labels.host }} ist zu {{ $value | printf "%.0f" }} % voll.' },
				reihe: { 'host=nas,mountpoint=/daten': (t) => 71 + 9 * t + 11 * Math.max(0, (t - 0.93) / 0.07) ** 1.4 + welle(t, 7, 0.6), 'host=docker1,mountpoint=/': (t) => 52 + welle(t, 7, 2) }
			},
			{
				name: 'PlatteFastVoll',
				query: '100 * (1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes) > 95',
				wartezeit: 300,
				labels: { severity: 'critical' },
				annotations: { summary: 'Platte fast voll', description: '{{ $labels.mountpoint }} auf {{ $labels.host }} ist zu {{ $value | printf "%.0f" }} % voll.' }
			},
			{
				name: 'PlatteHeiss',
				query: 'smartctl_device_temperature{temperature_type="current"} > 55',
				wartezeit: 1800,
				labels: { severity: 'warning' },
				annotations: { summary: 'Platte wird heiß', description: '{{ $labels.device }} auf {{ $labels.host }} hat {{ $value | printf "%.0f" }} °C.' },
				reihe: { 'host=nas,device=sda': (t) => 41 + welle(t, 7, 4) }
			},
			{
				name: 'SicherungAlt',
				query: 'time() - backup_last_success_timestamp_seconds > 172800',
				wartezeit: 600,
				labels: { severity: 'critical' },
				annotations: { summary: 'Sicherung ist alt', description: 'Die letzte Sicherung von {{ $labels.job }} ist {{ $value | humanizeDuration }} alt.' }
			}
		]
	},
	{
		name: 'server',
		intervall: 60,
		regeln: [
			{
				name: 'ServerWeg',
				query: 'up{job="node"} == 0',
				wartezeit: 300,
				labels: { severity: 'critical' },
				annotations: { summary: 'Server antwortet nicht', description: '{{ $labels.host }} liefert seit {{ $value | humanizeDuration }} keine Werte.' }
			},
			{
				name: 'ArbeitsspeicherKnapp',
				query: '100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) > 90',
				wartezeit: 900,
				labels: { severity: 'warning' },
				annotations: { summary: 'Arbeitsspeicher knapp', description: '{{ $labels.host }} nutzt {{ $value | printf "%.0f" }} % des Speichers.' },
				reihe: { 'host=docker1': (t) => 68 + 24 * Math.max(0, t - 0.97) * 33 + welle(t, 14, 3) }
			},
			{
				name: 'LastHoch',
				query: 'avg_over_time(node_load5[10m]) > 8',
				wartezeit: 1800,
				labels: { severity: 'warning' },
				annotations: { summary: 'Last ist hoch', description: '{{ $labels.host }}: Last {{ $value | printf "%.1f" }}.' }
			},
			{
				name: 'UsvAufAkku',
				query: 'network_ups_tools_ups_status{flag="OB"} == 1',
				wartezeit: 0,
				labels: { severity: 'critical' },
				annotations: { summary: 'USV läuft auf Akku', description: 'Der Strom ist weg, {{ $labels.ups }} läuft auf Akku.' }
			}
		]
	},
	{
		name: 'anwendungen',
		intervall: 30,
		regeln: [
			{
				name: 'AnwendungNichtErreichbar',
				query: 'min_over_time(probe_success{job="blackbox"}[3m]) == 0',
				wartezeit: 180,
				labels: { severity: 'critical' },
				annotations: {
					summary: 'Anwendung nicht erreichbar',
					description: '{{ $labels.app }} antwortet nicht.',
					runbook_url: 'https://wiki.example.org/anwendung-weg'
				},
				reihe: { 'app=nextcloud': (t) => (t > 0.9988 ? 0 : 1), 'app=paperless': () => 1 }
			},
			{
				name: 'ZertifikatLaeuftAb',
				query: 'probe_ssl_earliest_cert_expiry - time() < 1209600',
				wartezeit: 3600,
				labels: { severity: 'info' },
				annotations: { summary: 'Zertifikat läuft bald ab', description: '{{ $labels.instance }}: noch {{ $value | humanizeDuration }}.' },
				reihe: { 'instance=cloud.example.org': (t) => (16 - 7 * t) * 86400 }
			},
			{
				name: 'ContainerStartetStaendigNeu',
				query: 'increase(container_start_time_seconds[1h]) > 0 and changes(container_start_time_seconds[1h]) > 3',
				wartezeit: 0,
				labels: { severity: 'warning' },
				annotations: { summary: 'Container startet ständig neu', description: '{{ $labels.name }} ist in einer Stunde {{ $value }}-mal neu gestartet.' }
			}
		]
	},
	{
		name: 'netzwerk',
		intervall: 60,
		regeln: [
			{
				name: 'InternetWeg',
				query: 'max(probe_success{job="internet"}) == 0',
				wartezeit: 120,
				labels: { severity: 'critical' },
				annotations: { summary: 'Internet ist weg', description: 'Kein Ziel im Internet antwortet.' }
			},
			{
				name: 'LeitungLangsam',
				query: 'avg_over_time(speedtest_download_bits_per_second[6h]) < 1e+08',
				wartezeit: 21600,
				labels: { severity: 'info' },
				annotations: { summary: 'Leitung ist langsam', description: 'Nur {{ $value | humanize1024 }}bit/s im Schnitt.' }
			},
			{
				name: 'DnsAntwortetNicht',
				query: 'probe_success{job="dns"} == 0',
				wartezeit: 120,
				labels: { severity: 'critical' },
				annotations: { summary: 'DNS antwortet nicht', description: '{{ $labels.instance }} löst keine Namen mehr auf.' }
			}
		]
	},
	{
		name: 'funk',
		intervall: 300,
		regeln: [
			{
				name: 'FunkgeraetStumm',
				query: 'round((time() - zigbee_last_seen_seconds > 172800) * on(device) group_left(room) zigbee_device_info, 60)',
				wartezeit: 1800,
				halten: 900,
				labels: { severity: 'warning' },
				annotations: { summary: 'Funkgerät meldet sich nicht', description: '{{ $labels.device }} ist seit {{ $value | humanizeDuration }} stumm.' },
				reihe: {
					'device=Fensterkontakt Bad': (t) => Math.max(0, t - 0.55) * 7 * 86400 + 600,
					'device=Türkontakt Keller': (t) => Math.max(0, t - 0.6) * 7 * 86400 + 600
				}
			},
			{
				name: 'BatterieLeer',
				query: 'zigbee_battery_percent < 10',
				wartezeit: 3600,
				labels: { severity: 'warning' },
				annotations: { summary: 'Batterie ist leer', description: '{{ $labels.device }}: {{ $value }} %.' }
			}
		]
	},
	{
		name: 'vink',
		intervall: 60,
		regeln: [
			{
				name: 'VinkMeldetKeineZahlen',
				query: 'absent_over_time(vink_metriken_zeitstempel[15m])',
				wartezeit: 0,
				labels: { severity: 'critical' },
				annotations: { summary: 'Vink meldet keine Zahlen mehr', description: 'Alarme kommen eventuell nicht mehr an.' }
			}
		]
	}
];

/** `host=nas,mountpoint=/daten` als Labels. */
export const labels_aus = (s) => Object.fromEntries(s.split(',').map((x) => x.split('=')));

/**
 * Die Antwort von `/api/v1/rules`. `lage` nennt, was gerade ist:
 * `{ 'PlatteFastVoll/warning': [{ zustand: 'firing', labels, wert, seit }] }`.
 */
export function rules_antwort(art = 'vmalert', lage = {}, jetzt = new Date()) {
	const vmalert = art === 'vmalert';
	return {
		status: 'success',
		data: {
			groups: GRUPPEN.map((g, i) => ({
				name: g.name,
				file: `/etc/regeln/${g.name}.yml`,
				interval: g.intervall,
				...(vmalert ? { id: String(1000 + i) } : { limit: 0, evaluationTime: 0.001 }),
				rules: g.regeln.map((r, j) => {
					const alerts = (lage[`${r.name}/${r.labels.severity}`] ?? []).map((a) => ({
						state: a.zustand,
						value: String(a.wert ?? 1),
						labels: { alertname: r.name, ...(vmalert ? { alertgroup: g.name } : {}), ...r.labels, ...a.labels },
						annotations: a.annotations ?? {},
						activeAt: a.seit
					}));
					return {
						type: 'alerting',
						name: r.name,
						query: r.query,
						duration: r.wartezeit,
						labels: r.labels,
						annotations: r.annotations,
						health: 'ok',
						state: alerts.some((a) => a.state === 'firing') ? 'firing' : alerts.length ? 'pending' : 'inactive',
						lastEvaluation: new Date(jetzt.getTime() - 21_000).toISOString(),
						alerts,
						...(vmalert ? { id: String(2000 + i * 100 + j), group_id: String(1000 + i), keep_firing_for: r.halten ?? 0, lastError: '' } : { keepFiringFor: r.halten ?? 0, evaluationTime: 0.0002 })
					};
				})
			}))
		}
	};
}
