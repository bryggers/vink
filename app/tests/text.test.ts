import { describe, expect, it } from 'vitest';
import { eingang_lesen, schwerste, text_bauen, zeilen_kuerzen, type AmEingang } from '../src/lib/server/text';
import { bis } from '../src/lib/stumm';
import { schlicht } from '../src/lib/umbruch';
import { dauer, naechste_stunde } from '../src/lib/zeit';

function eingang(teil: Partial<AmEingang> & { alerts: AmEingang['alerts'] }): AmEingang {
	return {
		groupKey: '{}:{alertname="FunkgeraetStumm"}',
		status: 'firing',
		groupLabels: { alertname: 'FunkgeraetStumm' },
		commonLabels: { alertname: 'FunkgeraetStumm' },
		commonAnnotations: { summary: 'Funkgerät stumm' },
		...teil
	};
}

const alarm = (status: 'firing' | 'resolved', description: string, severity = 'warning') => ({
	status,
	labels: { alertname: 'FunkgeraetStumm', severity },
	annotations: { summary: 'Funkgerät stumm', description },
	startsAt: '2026-12-18T01:00:00Z',
	endsAt: status === 'resolved' ? '2026-12-18T02:00:00Z' : '0001-01-01T00:00:00Z',
	fingerprint: description
});

describe('text_bauen', () => {
	it('Titel aus summary, Text aus den descriptions, doppelte raus', () => {
		const t = text_bauen(eingang({ alerts: [alarm('firing', 'A ist stumm'), alarm('firing', 'A ist stumm'), alarm('firing', 'B ist stumm')] }));
		expect(t.titel).toBe('Funkgerät stumm');
		expect(t.text).toBe('A ist stumm\nB ist stumm');
		expect(t.entwarnung).toBe(false);
	});

	it('Entwarnung, wenn nichts mehr feuert', () => {
		const t = text_bauen(eingang({ status: 'resolved', alerts: [alarm('resolved', 'A ist stumm')] }));
		expect(t.titel).toBe('Behoben: Funkgerät stumm');
		expect(t.entwarnung).toBe(true);
	});

	it('erfährt es jemand erst hinterher, heißt es „Vorbei“, und hinter jeder Zeile steht, wann es war', () => {
		const t = text_bauen(eingang({ status: 'resolved', alerts: [alarm('resolved', 'A ist stumm'), alarm('resolved', 'B brennt', 'critical')] }), ['10:05 bis 10:20', '10:07'], 'Vorbei');
		expect(t).toMatchObject({ titel: 'Vorbei: Funkgerät stumm', text: 'B brennt · 10:07\nA ist stumm · 10:05 bis 10:20', schwere: 'critical', entwarnung: true });
	});

	it('gemischt: nur feuernde Zeilen, behobene gezählt', () => {
		const t = text_bauen(eingang({ alerts: [alarm('firing', 'A'), alarm('resolved', 'B')] }));
		expect(t.text).toBe('A\n1 davon behoben');
	});

	it('ohne summary der Alarmname', () => {
		const t = text_bauen(eingang({ commonAnnotations: {}, alerts: [alarm('firing', 'A')] }));
		expect(t.titel).toBe('FunkgeraetStumm');
	});

	it('kritisch schlägt warning', () => {
		expect(schwerste([{ labels: { severity: 'warning' } }, { labels: { severity: 'critical' } }])).toBe('critical');
	});
});

describe('In einer großen Gruppe', () => {
	const alarm = (host: string, severity: string, status: 'firing' | 'resolved' = 'firing') => ({ status, labels: { alertname: 'Sensor', host, severity }, annotations: { description: `${host} meldet sich` }, startsAt: '', endsAt: '', fingerprint: host });
	const gruppe = (alerts: ReturnType<typeof alarm>[]): AmEingang => ({ groupKey: 'g', status: 'firing', groupLabels: { alertname: 'Sensor' }, commonLabels: {}, commonAnnotations: {}, alerts });

	it.each(['firing', 'resolved'] as const)('steht das Schlimmste zuerst im Text, gleich Schlimmes, wie es kam: %s', (status) => {
		const alle = [...Array.from({ length: 200 }, (_, i) => alarm(`w${i}`, 'warning', status)), alarm('i', 'info', status), alarm('keller', ' CRITICAL ', status), alarm('dach', 'page', status)];
		expect(text_bauen(gruppe(alle)).text).toBe('keller meldet sich\ndach meldet sich\nw0 meldet sich\nund 200 weitere');
	});

	it('bleibt der Zusatz bei seinem Alarm', () => {
		expect(text_bauen(gruppe([alarm('a', 'warning'), alarm('b', 'critical')]), ['2 × AA', '1 × CR2032']).text).toBe('b meldet sich · 1 × CR2032\na meldet sich · 2 × AA');
	});
});

describe('zeilen_kuerzen', () => {
	it('höchstens vier Zeilen', () => {
		expect(zeilen_kuerzen(['1', '2', '3', '4', '5', '6'])).toBe('1\n2\n3\nund 3 weitere');
		expect(zeilen_kuerzen(['1', '2', '3', '4'])).toBe('1\n2\n3\n4');
	});
});

describe('eingang_lesen', () => {
	it('liest Alertmanager und lehnt Unsinn ab', () => {
		expect(eingang_lesen(eingang({ alerts: [alarm('firing', 'A')] }))?.alerts).toHaveLength(1);
		expect(eingang_lesen({ foo: 1 })).toBeNull();
		expect(eingang_lesen({ status: 'ok', alerts: [{ labels: { alertname: 'A' } }] })).toBeNull();
	});
	it('ergänzt, was ein eigenes Programm nicht mitschickt', () => {
		const nas = { labels: { alertname: 'NasWeg', host: 'nas' }, annotations: { summary: 'NAS antwortet nicht' } };
		expect(eingang_lesen({ alerts: [{ status: 'firing', ...nas }] })).toMatchObject({ status: 'firing', commonLabels: nas.labels, commonAnnotations: nas.annotations });
		expect(eingang_lesen({ alerts: [{ status: 'resolved', ...nas }] })?.status).toBe('resolved');
		expect(eingang_lesen({ alerts: [{ status: 'resolved', ...nas }, { ...nas, labels: { alertname: 'NasWeg', host: 'b' } }] })).toMatchObject({ status: 'firing', commonLabels: { alertname: 'NasWeg' } });
		// Was Alertmanager selbst nennt, gilt, auch wenn es leer ist.
		expect(eingang_lesen({ status: 'firing', commonAnnotations: {}, alerts: [nas] })?.commonAnnotations).toEqual({});
		expect(eingang_lesen(null)).toBeNull();
		expect(eingang_lesen({ status: 'firing', alerts: [{ status: 'firing' }] })).toBeNull();
	});

	it('liest Grafana: ohne externe Gruppierung, mit Adresse des Dashboards', () => {
		const e = eingang_lesen({
			receiver: 'Vink',
			status: 'firing',
			orgId: 1,
			version: '1',
			groupKey: '{}:{}',
			title: '[FIRING:1] CPU',
			state: 'alerting',
			alerts: [
				{
					status: 'firing',
					labels: { alertname: 'CPU hoch', grafana_folder: 'Server' },
					annotations: { summary: 'CPU ist hoch' },
					startsAt: '2026-12-18T01:00:00Z',
					endsAt: '0001-01-01T00:00:00Z',
					generatorURL: 'https://grafana.example.org/alerting/grafana/abc/view',
					fingerprint: 'c6eadffa33fcdf37',
					dashboardURL: 'https://grafana.example.org/d/xyz',
					panelURL: '',
					values: { B: 92.1 }
				}
			]
		})!;
		expect(e.alerts[0].annotations).toEqual({ summary: 'CPU ist hoch', dashboardURL: 'https://grafana.example.org/d/xyz' });
		expect(e.groupLabels).toEqual({});
		expect(text_bauen(e)).toMatchObject({ titel: 'CPU hoch', name: 'CPU hoch', schwere: 'warning' });
	});
});

describe('Zeiten', () => {
	it('dauer: Zahl und Einheit bleiben zusammen, zwischen Stunden und Minuten darf die Zeile umbrechen', () => {
		expect(dauer(30_000)).toBe('30\u00a0Sek.');
		expect(dauer(12 * 60_000)).toBe('12\u00a0Min.');
		expect(dauer(133 * 60_000)).toBe('2\u00a0Std. 13\u00a0Min.');
		expect(dauer(3 * 86400_000 + 4 * 3600_000)).toBe('3\u00a0Tg. 4\u00a0Std.');
	});

	it('schlicht: Wer es sucht oder weitergibt, bekommt gewöhnliche Leerzeichen', () => {
		expect(schlicht(`Aktiv seit ${dauer(133 * 60_000)}`)).toBe('Aktiv seit 2 Std. 13 Min.');
	});

	it('bis morgen 8 Uhr, im Winter wie im Sommer', () => {
		// 18.12. 01:40 Berlin → 18.12. 08:00 Berlin = 07:00Z
		expect(naechste_stunde(8, new Date('2026-12-18T00:40:00Z')).toISOString()).toBe('2026-12-18T07:00:00.000Z');
		// 18.12. 07:30 Berlin → zu nah, also 19.12. 08:00
		expect(naechste_stunde(8, new Date('2026-12-18T06:30:00Z')).toISOString()).toBe('2026-12-19T07:00:00.000Z');
		// In der Nacht der Umstellung auf Sommerzeit: 29.03. 01:30 → 08:00 = 06:00Z
		expect(naechste_stunde(8, new Date('2026-03-29T00:30:00Z')).toISOString()).toBe('2026-03-29T06:00:00.000Z');
		// Sommer: 01.07. 22:00 Berlin → 02.07. 08:00 Berlin = 06:00Z
		expect(naechste_stunde(8, new Date('2026-07-01T20:00:00Z')).toISOString()).toBe('2026-07-02T06:00:00.000Z');
	});

	it('Dauern zum Stummschalten', () => {
		const jetzt = new Date('2026-12-18T00:00:00Z');
		expect(bis('1h', jetzt)?.toISOString()).toBe('2026-12-18T01:00:00.000Z');
		expect(bis('7d', jetzt)?.toISOString()).toBe('2026-12-25T00:00:00.000Z');
		expect(bis('quatsch', jetzt)).toBeNull();
	});
});
