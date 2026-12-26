/**
 * Eine kleine Welt zum Ausprobieren, alles erfunden: Alertmanager, vmalert
 * (oder Prometheus) und Messwerte auf einem Port, dazu ein paar Alarme,
 * die an Vink gehen, und ein paar Wochen Verlauf. So läuft die Entwicklung
 * ohne echte Dienste.
 *
 *   node werkzeuge/probewelt/server.mjs             Lage schicken und weiterlaufen
 *   ART=prometheus node werkzeuge/probewelt/server.mjs
 *   curl -X POST localhost:59093/probe/entwarnen    die Platte ist wieder frei
 *
 * Ziel ist http://127.0.0.1:5178/eingang (ZIEL), Schlüssel EINGANG_SCHLUESSEL.
 */
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { GRUPPEN, labels_aus, rules_antwort } from './regeln.mjs';

const PORT = Number(process.env.PORT ?? 59093);
const ZIEL = process.env.ZIEL ?? 'http://127.0.0.1:5178/eingang';
const SCHLUESSEL = process.env.EINGANG_SCHLUESSEL ?? 'lokal-schluessel';
const ART = process.env.ART === 'prometheus' ? 'prometheus' : 'vmalert';

const vor = (min) => new Date(Date.now() - min * 60_000).toISOString();
/** So lange läuft Alertmanager hier schon. Einmal gerechnet: Nennt er bei jeder Frage einen anderen Beginn, hält Vink ihn für neu gestartet. */
const LAEUFT_SEIT = vor(3 * 24 * 60);
const regel = (name, severity) => {
	for (const g of GRUPPEN) for (const r of g.regeln) if (r.name === name && r.labels.severity === severity) return { g, r };
	throw new Error(`Regel ${name}/${severity} fehlt`);
};

/** Was gerade los ist. `text` ist die gefüllte description. */
const LAGE = [
	{ name: 'AnwendungNichtErreichbar', severity: 'critical', labels: { app: 'nextcloud', instance: 'https://cloud.example.org' }, text: 'nextcloud antwortet nicht.', min: 9, wert: 0 },
	{ name: 'PlatteFastVoll', severity: 'warning', labels: { host: 'nas', mountpoint: '/daten', device: '/dev/md0' }, text: '/daten auf nas ist zu 91 % voll.', min: 260, wert: 91 },
	{ name: 'ZertifikatLaeuftAb', severity: 'info', labels: { instance: 'cloud.example.org' }, text: 'cloud.example.org: noch 9 Tage.', min: 1700, wert: 777600 },
	{ name: 'FunkgeraetStumm', severity: 'warning', labels: { device: 'Fensterkontakt Bad', room: 'Bad' }, text: 'Fensterkontakt Bad ist seit 3 Tagen stumm.', min: 1500, wert: 259200, stumm: true },
	{ name: 'FunkgeraetStumm', severity: 'warning', labels: { device: 'Türkontakt Keller', room: 'Keller' }, text: 'Türkontakt Keller ist seit 2 Tagen stumm.', min: 900, wert: 190000, stumm: true }
];
/** Was in den letzten Wochen war, für den Verlauf: vor so vielen Tagen, so viele Minuten lang. */
const FRUEHER = [
	{ name: 'InternetWeg', severity: 'critical', labels: { instance: 'router' }, text: 'Kein Ziel im Internet antwortet.', wann: [[1.3, 14], [9.6, 41]] },
	{ name: 'ArbeitsspeicherKnapp', severity: 'warning', labels: { host: 'docker1' }, text: 'docker1 nutzt 93 % des Speichers.', wann: [[2.1, 55], [4.4, 38], [11.2, 72], [16.7, 25]] },
	{ name: 'LeitungLangsam', severity: 'info', labels: { instance: 'router' }, text: 'Nur 62 Mbit/s im Schnitt.', wann: [[4.2, 610], [18.3, 420]] },
	{ name: 'AnwendungNichtErreichbar', severity: 'critical', labels: { app: 'paperless', instance: 'https://papier.example.org' }, text: 'paperless antwortet nicht.', wann: [[4.9, 6], [21.5, 12]] },
	{ name: 'PlatteHeiss', severity: 'warning', labels: { host: 'nas', device: 'sda' }, text: 'sda auf nas hat 57 °C.', wann: [[7.4, 130], [8.4, 160], [13.4, 95]] }
];
const BAHNT = [{ name: 'ArbeitsspeicherKnapp', severity: 'warning', labels: { host: 'docker1' }, min: 7, wert: 92 }];

const als_alarm = (l) => {
	const { g, r } = regel(l.name, l.severity);
	const labels = { alertname: l.name, ...(ART === 'vmalert' ? { alertgroup: g.name } : {}), severity: l.severity, ...l.labels };
	return {
		labels,
		annotations: { ...r.annotations, description: l.text ?? '' },
		startsAt: vor(l.min),
		endsAt: '0001-01-01T00:00:00Z',
		generatorURL: `http://${ART}:8880/vmalert/alert?group_id=1&alert_id=2`,
		fingerprint: createHash('sha256').update(JSON.stringify(labels)).digest('hex').slice(0, 16)
	};
};

const alarme = new Map(LAGE.map((l) => [l, als_alarm(l)]));
const stumm = new Map();

const passt = (s, labels) =>
	s.matchers.every((m) => {
		const w = labels[m.name] ?? '';
		const t = m.isRegex ? new RegExp(`^(?:${m.value})$`).test(w) : w === m.value;
		return m.isEqual === false ? !t : t;
	});
const zustand = (s, jetzt = new Date().toISOString()) => (s.endsAt <= jetzt ? 'expired' : s.startsAt > jetzt ? 'pending' : 'active');

const lesen = (req) =>
	new Promise((fertig) => {
		let b = '';
		req.on('data', (c) => (b += c));
		req.on('end', () => fertig(b ? JSON.parse(b) : null));
	});

/** Messwerte zu einem Ausdruck: Es genügt, die Regel am Anfang des Ausdrucks zu erkennen. */
function reihen(query, von, bis, schritt) {
	const kern = (s) => s.replace(/\s+/g, '').replace(/[<>]=?.*$/, '');
	const vergleich = /([<>]=?|==)\s*(-?[\d.e+]+)\s*$/.exec(query);
	for (const g of GRUPPEN)
		for (const r of g.regeln) {
			if (!r.reihe || !kern(query).startsWith(kern(r.query).slice(0, 24))) continue;
			const jetzt = Date.now() / 1000;
			return Object.entries(r.reihe).map(([l, f]) => {
				const values = [];
				for (let t = von; t <= bis; t += schritt) {
					const w = f(Math.min(1, Math.max(0, 1 - (jetzt - t) / (7 * 86400))));
					// Mit Vergleich liefert Prometheus nur, was ihn erfüllt.
					if (vergleich) {
						const z = Number(vergleich[2]);
						if (!{ '>': w > z, '<': w < z, '>=': w >= z, '<=': w <= z, '==': w === z }[vergleich[1]]) continue;
					}
					values.push([t, String(w)]);
				}
				return { metric: labels_aus(l), values };
			}).filter((x) => x.values.length);
		}
	return [];
}

function lage() {
	const aus = {};
	for (const [l, a] of alarme) (aus[`${l.name}/${l.severity}`] ??= []).push({ zustand: 'firing', labels: l.labels, wert: l.wert, seit: a.startsAt, annotations: a.annotations });
	for (const l of BAHNT) (aus[`${l.name}/${l.severity}`] ??= []).push({ zustand: 'pending', labels: l.labels, wert: l.wert, seit: vor(l.min) });
	return aus;
}

async function schicken(gruppe, status = 'firing') {
	const name = gruppe[0].labels.alertname;
	const antwort = await fetch(ZIEL, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${SCHLUESSEL}` },
		body: JSON.stringify({
			version: '4',
			groupKey: `{}:{alertname="${name}"}`,
			truncatedAlerts: 0,
			status,
			receiver: 'vink',
			groupLabels: { alertname: name },
			commonLabels: { alertname: name },
			commonAnnotations: { summary: gruppe[0].annotations.summary },
			externalURL: 'http://alertmanager:9093',
			alerts: gruppe.map((a) => ({ ...a, status, ...(status === 'resolved' && a.endsAt.startsWith('0001') ? { endsAt: new Date().toISOString() } : {}) }))
		})
	}).catch((f) => ({ status: 0, text: async () => f.message }));
	console.log(`  ${status === 'firing' ? 'feuert ' : 'behoben'} ${name}: ${antwort.status} ${(await antwort.text()).slice(0, 120)}`);
}

createServer(async (req, res) => {
	const url = new URL(req.url, 'http://x');
	const json = (x, code = 200) => {
		res.writeHead(code, { 'content-type': 'application/json' });
		res.end(JSON.stringify(x));
	};
	const p = url.pathname;
	if (p === '/api/v2/status') return json({ cluster: { status: 'ready' }, uptime: LAEUFT_SEIT, versionInfo: { version: '0.32.0' } });
	if (p === '/api/v2/alerts') {
		const laufend = [...stumm.values()].filter((s) => zustand(s) === 'active');
		return json(
			[...alarme.values()].map((a) => {
				const ids = laufend.filter((s) => passt(s, a.labels)).map((s) => s.id);
				return { ...a, updatedAt: new Date().toISOString(), status: { state: ids.length ? 'suppressed' : 'active', silencedBy: ids, inhibitedBy: [] } };
			})
		);
	}
	if (p === '/api/v2/silences' && req.method === 'GET') return json([...stumm.values()].map((s) => ({ ...s, status: { state: zustand(s) } })));
	if (p === '/api/v2/silences') {
		const s = await lesen(req);
		const id = s.id && stumm.has(s.id) && zustand(stumm.get(s.id)) !== 'expired' ? s.id : randomUUID();
		stumm.set(id, { ...s, id, updatedAt: new Date().toISOString() });
		return json({ silenceID: id });
	}
	const eine = /^\/api\/v2\/silence\/(.+)$/.exec(p);
	if (eine) {
		const s = stumm.get(eine[1]);
		if (!s) return json({ fehler: 'unbekannt' }, 404);
		if (req.method === 'DELETE') {
			const jetzt = new Date().toISOString();
			if (s.startsAt > jetzt) s.startsAt = jetzt;
			s.endsAt = jetzt;
			return json({});
		}
		return json({ ...s, status: { state: zustand(s) } });
	}
	if (p === '/api/v1/rules') return json(rules_antwort(ART, lage()));
	if (p === '/api/v1/query') return json({ status: 'success', data: { resultType: 'vector', result: [] } });
	if (p === '/api/v1/query_range') {
		const q = url.searchParams;
		return json({ status: 'success', data: { resultType: 'matrix', result: reihen(q.get('query'), Number(q.get('start')), Number(q.get('end')), parseInt(q.get('step'))) } });
	}
	if (p === '/probe/entwarnen' && req.method === 'POST') {
		const weg = [...alarme].filter(([l]) => l.name === 'PlatteFastVoll');
		for (const [l] of weg) alarme.delete(l);
		if (weg.length) await schicken(weg.map(([, a]) => a), 'resolved');
		return json({ behoben: weg.length });
	}
	json({ fehler: 'unbekannt' }, 404);
}).listen(PORT, '127.0.0.1', async () => {
	console.log(`Probewelt (${ART}) auf http://127.0.0.1:${PORT}, schickt an ${ZIEL}`);
	const bis = new Date(Date.now() + 20 * 3600_000).toISOString();
	const id = randomUUID();
	stumm.set(id, {
		id,
		matchers: [{ name: 'alertname', value: 'FunkgeraetStumm', isRegex: false, isEqual: true }],
		startsAt: vor(240),
		endsAt: bis,
		updatedAt: vor(240),
		createdBy: 'anna',
		comment: 'Vink: alle FunkgeraetStumm'
	});
	if (process.argv.includes('--still')) return;
	for (const f of FRUEHER) {
		const gruppe = f.wann.map(([tage, dauer]) => ({
			...als_alarm({ ...f, min: Math.round(tage * 1440) }),
			endsAt: vor(Math.round(tage * 1440) - dauer),
			// Jeder Auftritt eine eigene Zeile: gleicher Fingerabdruck, anderer Beginn.
			status: 'resolved'
		}));
		await schicken(gruppe, 'resolved');
	}
	const laut = [...alarme].filter(([l]) => !l.stumm);
	for (const [, a] of laut.reverse()) await schicken([a]);
});
