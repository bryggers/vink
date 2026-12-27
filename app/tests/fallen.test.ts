/** Eine Datei, die ins Fenster fällt, ersetzt die App nicht (lib/fallen.ts). */
import { expect, it, vi } from 'vitest';
import { nicht_oeffnen } from '#lib/fallen';

const zieht = (type: string, types: string[], defaultPrevented = false) => {
	const e = { type, defaultPrevented, dataTransfer: { types, dropEffect: 'copy' }, preventDefault: vi.fn() };
	nicht_oeffnen(e as unknown as DragEvent);
	return [e.preventDefault.mock.calls.length, e.dataTransfer.dropEffect];
};

it('lässt der Browser eine Datei nicht anstelle der App öffnen', () => {
	expect(zieht('dragover', ['Files'])).toEqual([1, 'none']);
	expect(zieht('drop', ['Files'])).toEqual([1, 'copy']);
});

it('stört nicht, was keine Datei ist oder schon jemand annimmt', () => {
	expect(zieht('dragover', ['text/plain'])).toEqual([0, 'copy']);
	expect(zieht('dragover', ['Files'], true)).toEqual([0, 'copy']);
	expect(() => nicht_oeffnen({ type: 'drop', defaultPrevented: false, dataTransfer: null } as unknown as DragEvent)).not.toThrow();
});
