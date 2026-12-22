/**
 * Holt die Symbole aus Framework7 Icons und schreibt `src/lib/symbole.ts`.
 * Aufruf im Ordner `app/`:
 *
 *   node --experimental-strip-types werkzeuge/symbole.ts
 *
 * Ein neues Symbol: unten eine Zeile eintragen, laufen lassen, die
 * erzeugte Datei mit einchecken. Links steht der Name in Vink, rechts
 * der Name bei Framework7 (https://framework7.io/icons/), wenn es eine
 * gefüllte Fassung gibt, als zweiter Eintrag.
 *
 * Vink lädt die Symbole nicht zur Laufzeit und hat kein Paket dafür:
 * Es stecken nur die Pfade der Symbole in der App, die sie benutzt.
 */
import { writeFileSync } from 'node:fs';

const FASSUNG = 'v5.0.5';
const QUELLE = `https://raw.githubusercontent.com/framework7io/framework7-icons/${FASSUNG}/package/svg/`;

/** Strichstärke der Umrissfassung im Raster 56 × 56, so dick wie die Linien der übrigen Symbole. */
const STRICH = 3.4;

const SYMBOLE: Record<string, [strich: string, gefuellt?: string]> = {
	// Die vier Bereiche
	aktiv: ['bell', 'bell_fill'],
	verlauf: ['clock', 'clock_fill'],
	stumm: ['bell_slash', 'bell_slash_fill'],
	regeln: ['checkmark_shield', 'checkmark_shield_fill'],

	// Schwere eines Alarms
	kritisch: ['exclamationmark_octagon', 'exclamationmark_octagon_fill'],
	warnung: ['exclamationmark_triangle', 'exclamationmark_triangle_fill'],
	info: ['info_circle', 'info_circle_fill'],
	behoben: ['checkmark_circle', 'checkmark_circle_fill'],

	// Knöpfe und Marken
	person: ['person_crop_circle', 'person_crop_circle_fill'],
	haken: ['checkmark_alt'],
	kreuz: ['xmark'],
	teilen: ['square_arrow_up'],
	suche: ['search'],
	leeren: ['xmark_circle_fill'],
	'ohne-netz': ['wifi_slash'],
	wiederholen: ['arrow_2_circlepath'],
	geraet: ['device_phone_portrait'],
	rechner: ['desktopcomputer'],
	kalender: ['calendar'],
	sanduhr: ['hourglass'],

	// Richtungen
	'winkel-links': ['chevron_left'],
	'winkel-rechts': ['chevron_right'],
	seitenleiste: ['sidebar_left']
};

/**
 * Ein Symbol als Text für die erzeugte Datei: der Pfad auf zwei
 * Nachkommastellen und ohne Leerraum. Die wenigen Symbole, die
 * Framework7 selbst gezeichnet hat (Haken, Keule), sind in ihrer Datei
 * verschoben und füllen teils nach der Regel „evenodd“ – beides kommt
 * dann als Objekt mit.
 */
async function symbol(angabe: string): Promise<string> {
	const [name, art] = angabe.split('/');
	const antwort = await fetch(`${QUELLE}${name}.svg`);
	if (!antwort.ok) throw new Error(`${name}: ${antwort.status}`);
	const svg = await antwort.text();
	if (!svg.includes('viewBox="0 0 56 56"')) throw new Error(`${name}: anderes Raster als 56 × 56`);
	const pfade = [...svg.matchAll(/<path\b([^>]*?)\sd="([^"]+)"([^>]*)>/g)];
	if (pfade.length !== 1) throw new Error(`${name}: ${pfade.length} Pfade statt einem`);
	const merkmale = `${pfade[0][1]} ${pfade[0][3]}`;
	const fremd = merkmale.replace(/fill-rule="evenodd"|transform="translate\([^)]*\)"|\//g, '').trim();
	if (fremd || /<g\b/.test(svg)) throw new Error(`${name}: unbekannter Aufbau (${fremd || 'Gruppe'})`);

	const d = pfade[0][2]
		.replace(/-?\d+\.\d+/g, (z) => String(Number(Number(z).toFixed(2))))
		.replace(/\s*([A-Za-z,])\s*/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
	const versatz = merkmale.match(/transform="translate\(([-\d.]+)[ ,]+([-\d.]+)\)"/);
	const gerade = merkmale.includes('fill-rule="evenodd"');
	if (!versatz && !gerade && !art) return `'${d}'`;
	const teile = [`d: '${d}'`];
	if (versatz) teile.push(`versatz: [${Number(versatz[1])}, ${Number(versatz[2])}]`);
	if (art === 'umriss') teile.push(`umriss: ${STRICH}`);
	else if (gerade) teile.push('gerade: true');
	return `{ ${teile.join(', ')} }`;
}

const zeilen: string[] = [];
for (const [name, [strich, gefuellt]] of Object.entries(SYMBOLE)) {
	const schluessel = /^[a-z]+$/.test(name) ? name : `'${name}'`;
	zeilen.push(`\t// ${strich}${gefuellt ? `, ${gefuellt}` : ''}`);
	zeilen.push(
		gefuellt
			? `\t${schluessel}: { strich: ${await symbol(strich)}, gefuellt: ${await symbol(gefuellt)} },`
			: `\t${schluessel}: { strich: ${await symbol(strich)} },`
	);
}

const datei = `/**
 * Symbole aus Framework7 Icons ${FASSUNG}, je Symbol ein Pfad im Raster
 * 56 × 56. ERZEUGT von \`werkzeuge/symbole.ts\` – nicht von Hand ändern,
 * sondern dort eine Zeile eintragen und neu erzeugen.
 *
 * Framework7 Icons, https://github.com/framework7io/framework7-icons
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2016 Vladimir Kharlampidi
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
/**
 * Meist nur der Pfad. Verschobene oder nach „evenodd“ gefüllte Symbole
 * bringen das mit; \`umriss\` zeichnet den Pfad als Linie dieser Stärke
 * statt als Fläche.
 */
export type Symbolpfad = string | { d: string; versatz?: [number, number]; gerade?: true; umriss?: number };

export const SYMBOLE = {
${zeilen.join('\n')}
} satisfies Record<string, { strich: Symbolpfad; gefuellt?: Symbolpfad }>;

export type Symbolname = keyof typeof SYMBOLE;
`;

writeFileSync(new URL('../src/lib/symbole.ts', import.meta.url), datei);
console.log(`${Object.keys(SYMBOLE).length} Symbole, ${Math.round(datei.length / 1024)} kB`);
