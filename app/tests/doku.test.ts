/** Die Doku nennt jede Einstellung, und die Vorlage .env.example auch. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const lesen = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const namen = [...lesen('../src/env.ts').matchAll(/^\t([A-Z][A-Z0-9_]+): \{/gm)].map((m) => m[1]);

describe('Einstellungen', () => {
	it('findet sie in src/env.ts', () => {
		expect(namen.length).toBeGreaterThan(25);
		expect(namen).toContain('DATABASE_URL');
	});

	it('stehen alle in docs/konfiguration.md', () => {
		const doku = lesen('../../docs/konfiguration.md');
		expect(namen.filter((n) => !doku.includes(`\`${n}\``))).toEqual([]);
	});

	it('stehen alle in .env.example, bis auf die für die Entwicklung', () => {
		const vorlage = lesen('../.env.example');
		const nur_entwicklung = ['DB_VERBINDUNGEN', 'SCHEIN_BENUTZER'];
		expect(namen.filter((n) => !nur_entwicklung.includes(n) && !new RegExp(`^(# )?${n}=`, 'm').test(vorlage))).toEqual([]);
	});

	it('nennt keine, die es nicht gibt', () => {
		const ausserhalb = ['VINK_PORT', 'ORIGIN', 'PORT', 'HOST', 'BODY_SIZE_LIMIT', 'ADDRESS_HEADER', 'XFF_DEPTH'];
		const vorlage = [...lesen('../.env.example').matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
		expect(vorlage.filter((n) => !namen.includes(n) && !ausserhalb.includes(n))).toEqual([]);
	});
});
