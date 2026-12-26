/** Wie ein einzelner Alarm heißt, wenn unter seiner Überschrift mehrere stehen (lib/alarm.ts). */
import { describe, expect, it } from 'vitest';
import { benannt, beschreibung, zeile, type AlarmAnzeige } from '#lib/alarm';

const alarm = (labels: Record<string, string>, description = '', summary = 'Funkgerät meldet sich nicht'): AlarmAnzeige => ({
	name: 'Probe',
	labels: { alertname: 'Probe', severity: 'warning', alertgroup: 'proben', ...labels },
	annotationen: { summary, ...(description && { description }) }
});
it('Was dazu geschrieben steht, kommt aus `description` oder `message`, sonst sagen es die Labels', () => {
	const worte = (annotationen: Record<string, string>) => [beschreibung, zeile].map((f) => f({ ...alarm({ device: 'Fenster Bad' }), annotationen }));
	expect([worte({ description: ' Offen. ', message: 'Zu.' }), worte({ description: ' ', message: 'Zu.' }), worte({ summary: 'Fenster' })]).toEqual([
		['Offen.', 'Offen.'],
		['Zu.', 'Zu.'],
		['', 'alertgroup=proben, device=Fenster Bad']
	]);
});

/** Steht neben einem zweiten derselben Art. */
const neben = (labels: Record<string, string>, text: string, zweiter: Record<string, string> = {}) => benannt(alarm(labels, text), [alarm({ device: 'Bewegungsmelder Flur', area: 'Flur', ...zweiter }, 'Bewegungsmelder Flur ist seit 2 Tagen stumm.')]);

describe('Ein Alarm von mehreren heißt wie sein Gerät', () => {
	it('allein heißt er wie die Überschrift', () => {
		const a = alarm({ device: 'Fensterkontakt Bad' }, 'Fensterkontakt Bad ist seit 3 Stunden stumm.');
		expect(benannt(a, [])).toBe('Funkgerät meldet sich nicht');
		expect(benannt(a, [alarm({ device: 'Fensterkontakt Bad' }, 'Fensterkontakt Bad: 5 %.', 'Batterie ist leer')])).toBe('Funkgerät meldet sich nicht');
	});

	it.each([
		['das Gerät', { device: 'Fensterkontakt Bad' }, 'Fensterkontakt Bad ist seit 3 Stunden stumm.', 'Fensterkontakt Bad'],
		['nicht nur der Raum', { area: 'Bad', device: 'Bad Fensterkontakt' }, 'Bad Fensterkontakt ist seit 3 Stunden stumm.', 'Bad Fensterkontakt'],
		['samt Raum davor', { area: 'Bad', device: 'Fensterkontakt' }, 'Bad: Fensterkontakt meldet sich nicht.', 'Bad: Fensterkontakt'],
		['mit dem Wort davor', { name: 'web' }, 'Container web startet ständig neu.', 'Container web'],
		['vor dem Doppelpunkt', { host: 'web' }, 'web: Last 6,3.', 'web'],
		['ganz, auch wenn das Label nur den Schluss nennt', { instance: 'oben' }, 'funk-oben meldet sich nicht mehr.', 'funk-oben'],
		['mit der Klammer', { fach: '1' }, 'Festplatte 21 (Fach 1): 642 defekte Sektoren.', 'Festplatte 21 (Fach 1)'],
		['so früh wie möglich', { bereich: 'archiv', name: 'web' }, 'web (Bereich archiv) zuletzt vor drei Tagen gesichert.', 'web'],
		['und dann so lang wie möglich', { raum: 'Bad', name: 'Bad Fenster' }, 'Bad Fenster ist offen.', 'Bad Fenster'],
		['nicht wie die Schwere', { severity: 'critical', host: 'web' }, 'critical: web antwortet nicht.', 'critical: web'],
		['ein Zeichen allein ist kein Name', { mountpoint: '/', host: 'web' }, '/ auf web ist zu 94 % voll.', '/ auf web'],
		['ohne „Auf“', { host: 'web' }, 'Auf web ist die Platte voll.', 'web'],
		['ohne den Satz davor', { ups: 'usv1' }, 'Der Strom ist weg, usv1 läuft auf Akku.', 'usv1'],
		['steht es weit hinten, allein', { host: 'web' }, 'Die letzte vollständige und geprüfte Sicherung von web ist drei Tage alt.', 'web'],
		['auch auf Englisch', { instance: 'nas:9100' }, 'Filesystem on /dev/sda1 at nas:9100 has only 3 % left.', 'Filesystem on /dev/sda1 at nas:9100'],
		['ohne den Messwert davor', { service: 'node' }, '12.5% of the metrics/node targets in monitoring are down.', 'metrics/node'],
		['ohne halbe Klammer', { raum: 'Bad' }, 'Fenster (Bad, oben) ist offen.', 'Bad'],
		['ohne Auszeichnung', { host: 'web' }, '**web** antwortet nicht.', 'web'],
		['und ohne HTML', { host: 'web' }, 'Der Server <b>web</b> antwortet nicht.', 'Der Server web']
	])('%s', (_, labels, text, name) => expect(neben(labels, text)).toBe(name));

	it('ein Label, das auch der andere hat, unterscheidet nichts', () => {
		expect(neben({ device: 'sda', host: 'nas' }, 'sda auf nas ist heiß.', { device: 'sda', host: 'web' })).toBe('sda auf nas');
		expect(neben({ host: 'nas', device: 'sdb' }, 'nas: Platte sdb ist heiß.', { device: 'sda', host: 'nas' })).toBe('nas: Platte sdb');
		// Hier hat jedes einer der beiden anderen, erst zusammen sind sie eindeutig.
		const platte = (host: string, name: string) => alarm({ host, name }, `${name} auf ${host} ist heiß.`);
		expect(benannt(platte('nas', 'sda'), [platte('web', 'sda'), platte('nas', 'sdb')])).toBe('sda auf nas ist heiß');
		expect(neben({ zone: '' }, 'Rauchmelder Flur: seit gestern stumm.')).toBe('Rauchmelder Flur: seit gestern stumm');
	});

	it('nennt kein Label das Gerät, heißt er wie seine Zeile, ohne den Messwert', () => {
		const kennung = { instanz: '9f574e065cef1589' };
		expect(['Fensterkontakt Bad 5 %', 'Türgriff Terrasse 5 0%', 'Rauchmelder Flur: 12,5 %.', 'Taster Küche (7 %)', 'Briefkasten offen.'].map((t) => neben(kennung, t))).toEqual([
			'Fensterkontakt Bad',
			'Türgriff Terrasse 5',
			'Rauchmelder Flur',
			'Taster Küche',
			'Briefkasten offen'
		]);
		// „Bad“ steckt in „Badlicht“, ist es aber nicht. Ebenso „web“ in „web-2“.
		expect(neben({ area: 'Bad' }, 'Badlicht antwortet nicht.')).toBe('Badlicht antwortet nicht');
		expect(neben({ gruppe: 'web' }, 'web-2 antwortet nicht.')).toBe('web-2 antwortet nicht');
	});

	it('sagen zwei dasselbe, ist es kein Name: Dann bleibt die Überschrift', () => {
		const paar = (text: (h: string) => string, schluessel = 'host') => ['nas', 'web'].map((h) => alarm({ [schluessel]: h }, text(h), 'Last ist hoch'));
		for (const text of [() => 'Die Auslastung liegt über 90 %.', (h: string) => `CPU load is ${h === 'nas' ? 94 : 97}%`, (h: string) => `Container CPU utilization is above 80%\n  VALUE = 91\n  LABELS = map[host:${h}]`]) {
			const [a, b] = paar(text);
			expect([benannt(a, [b]), benannt(b, [a])]).toEqual(['Last ist hoch', 'Last ist hoch']);
		}
		// Ein Label für Gerätenamen sagt es trotzdem.
		const [a, b] = paar(() => 'Die Auslastung liegt über 90 %.', 'device');
		expect([benannt(a, [b]), benannt(b, [a])]).toEqual(['nas', 'web']);
	});

	it('ein Label für den Zustand ist kein Name', () => {
		expect(neben({ state: 'offline' }, 'Drucker im Arbeitszimmer ist seit heute früh nicht mehr da: offline.')).toBe('Drucker im Arbeitszimmer ist seit heute …');
	});

	it('bleibt von der Zeile nichts übrig, steht die Überschrift da und nie ein leerer Name', () => {
		for (const text of ['…', '!!!', '(94 %)', '-5 %', '„“', '**']) expect(neben({ nr: '7' }, text), text).toBe('Funkgerät meldet sich nicht');
	});

	it('eine endlose Zeile hält nichts auf', () => {
		const beginn = performance.now();
		for (const z of [' ', '-', '9', '(']) neben({ nr: '7' }, `x${z.repeat(200_000)}x`);
		expect(performance.now() - beginn).toBeLessThan(500);
	});

	it('steht das Gerät nicht in der Zeile, aber in einem Label, zählt das', () => {
		expect(neben({ geraet: 'Fenster Bad', area: 'Bad' }, 'Seit einer Stunde offen.')).toBe('Fenster Bad');
		// Ganz ohne Beschreibung zeigt die Zeile die Labels.
		expect(neben({ area: 'Bad', friendly_name: 'Fenster Bad' }, '')).toBe('Fenster Bad');
		expect(neben({ instance: 'nas:9100' }, '')).toBe('nas:9100');
	});

	it('bleibt kurz und auf einer Zeile', () => {
		expect(neben({}, 'Der Sensor im Keller hat seit gestern früh keinen Wert mehr geliefert.')).toBe('Der Sensor im Keller hat seit gestern …');
		expect(neben({}, 'Fenster offen.\nBitte schließen.')).toBe('Fenster offen');
		expect(neben({ device: `sensor-${'x'.repeat(60)}` }, '')).toBe(`sensor-${'x'.repeat(33)}…`);
		expect(neben({}, '🔋'.repeat(60)).isWellFormed()).toBe(true);
		// Er steht im Hinweis selbst in Anführungszeichen.
		expect(neben({}, 'Konto „ida“ gelöscht')).toBe('Konto ida gelöscht');
	});
});
