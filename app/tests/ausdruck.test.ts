import { describe, expect, it } from 'vitest';
import { einheit, passende_serie, wert_text, wertart, zerlegen } from '../src/lib/ausdruck';
import { GRUPPEN } from '../werkzeuge/probewelt/regeln.mjs';

type Probe = { name: string; query: string; annotations: Record<string, string> };
const REGELN: Probe[] = GRUPPEN.flatMap((g) => g.regeln);
const regel = (name: string) => REGELN.find((r) => r.name === name)!;

describe('zerlegen', () => {
	it('nimmt einen Vergleich ganz außen auseinander', () => {
		expect(zerlegen('platte_belegt_prozent > 90')).toEqual({
			wert: 'platte_belegt_prozent',
			schwelle: 90,
			vergleich: '>'
		});
		expect(zerlegen('(1 - a / b) * 100 >= 85').schwelle).toBe(85);
		expect(zerlegen('x == -1')).toMatchObject({ wert: 'x', schwelle: -1 });
		expect(zerlegen('x < 5 * 1024')).toMatchObject({ wert: 'x < 5 * 1024', schwelle: null });
	});

	it('findet den einen Vergleich tief im Ausdruck', () => {
		const z = zerlegen(regel('FunkgeraetStumm').query);
		expect(z.schwelle).toBe(172800);
		expect(z.wert).toContain('time() - zigbee_last_seen_seconds');
		expect(z.wert).not.toContain('172800');
		expect(z.wert).toContain('group_left(room)');
	});

	it('übersieht Vergleiche in Labels und Zeichenketten', () => {
		expect(zerlegen('up{job!="a"} == 0')).toMatchObject({ wert: 'up{job!="a"}', schwelle: 0 });
		expect(zerlegen('x{a=~"b>c"} > 1')).toMatchObject({ schwelle: 1 });
	});

	it('lässt and/or/unless, bool und Reihenvergleiche ganz', () => {
		for (const q of ['a > 1 and b == 0', 'a > bool 1', 'a > b', 'absent(x)']) {
			expect(zerlegen(q)).toMatchObject({ wert: q, schwelle: null });
		}
	});

	it('liefert bei allen Regeln einen nicht leeren Ausdruck', () => {
		for (const r of REGELN) expect(zerlegen(r.query).wert.length, r.name).toBeGreaterThan(0);
	});

	it('findet bei den meisten Regeln eine Schwelle', () => {
		const mit = REGELN.filter((r) => zerlegen(r.query).schwelle !== null).length;
		expect(mit).toBeGreaterThanOrEqual(12);
	});

	it('nimmt nie mehr als den Vergleich und die Zahl heraus', () => {
		for (const r of REGELN) {
			const z = zerlegen(r.query);
			if (z.schwelle === null) continue;
			const vorher = r.query.replace(/\s+/g, '');
			const nachher = z.wert.replace(/\s+/g, '');
			// Was übrig bleibt, steht in derselben Reihenfolge im Original.
			let i = 0;
			for (const c of nachher) {
				i = vorher.indexOf(c, i);
				expect(i, r.name).toBeGreaterThanOrEqual(0);
				i++;
			}
		}
	});
});

describe('wertart', () => {
	it('liest die Art aus den Vorlagen der Regel', () => {
		expect(wertart(Object.values(regel('FunkgeraetStumm').annotations))).toBe('dauer');
		expect(wertart(Object.values(regel('PlatteFastVoll').annotations))).toBe('prozent');
		expect(wertart(['nichts'])).toBe('zahl');
	});
});

describe('einheit', () => {
	it('liest die Einheit hinter $value', () => {
		expect(einheit(Object.values(regel('PlatteHeiss').annotations))).toBe('°C');
		expect(einheit(Object.values(regel('LeitungLangsam').annotations))).toBe('bit/s');
		expect(einheit(Object.values(regel('FunkgeraetStumm').annotations))).toBe('');
	});
	it('hängt sie an', () => {
		expect(wert_text(47, 'zahl', '°C')).toBe('47\u00a0°C');
		expect(wert_text(95 * 1024 ** 2, 'bytes', 'bit/s')).toBe('95\u00a0Mibit/s');
	});
});

describe('wert_text', () => {
	it('schreibt Dauern, Prozente und Zahlen kurz', () => {
		expect(wert_text(172800, 'dauer')).toBe('2\u00a0Tg.');
		expect(wert_text(5400, 'dauer')).toBe('1,5\u00a0Std.');
		expect(wert_text(30, 'dauer')).toBe('30\u00a0Sek.');
		expect(wert_text(91.44, 'prozent')).toBe('91\u00a0%');
		expect(wert_text(0.25, 'anteil')).toBe('25\u00a0%');
		expect(wert_text(3 * 1024 ** 3, 'bytes')).toBe('3\u00a0GiB');
		expect(wert_text(2.5e6, 'zahl', 'W')).toBe('2,5\u00a0Mio.\u00a0W');
		expect(wert_text(1, 'zahl')).toBe('1');
	});
});

describe('passende_serie', () => {
	const serien = [
		{ metric: { __name__: 'x', host: 'nas', device: 'sda' } },
		{ metric: { __name__: 'x', host: 'nas', device: 'sdb' } },
		{ metric: { __name__: 'x', host: 'docker1', device: 'sda' } }
	];
	it('nimmt die Serie, deren Labels zum Alarm passen', () => {
		expect(passende_serie(serien, { alertname: 'A', host: 'nas', device: 'sdb' })).toBe(serien[1]);
	});
	it('gibt bei mehreren Serien ohne gemeinsames Label nichts zurück', () => {
		expect(passende_serie(serien, { alertname: 'A' })).toBeNull();
	});
	it('nimmt die einzige Serie auch ohne gemeinsames Label', () => {
		expect(passende_serie([serien[0]], { alertname: 'A' })).toBe(serien[0]);
	});
});
