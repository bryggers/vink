import { afterEach, expect, it, vi } from 'vitest';
import { suchziel } from '#lib/eingabe';
import { dokument, h } from './kleines_dokument';

afterEach(() => vi.unstubAllGlobals());

it('⌘F geht in die Suche des offenen Blatts', () => {
	const feld = h('input[enterkeyhint=search]');
	dokument(h('main', h('input[type=search]'), h('dialog[open]', feld)));
	expect(suchziel()).toBe(feld);
});

it('⌘F bleibt ohne Suche im Blatt beim Browser', () => {
	dokument(h('main', h('input[type=search]'), h('dialog[open]')));
	expect(suchziel()).toBeUndefined();
});

it('⌘F überspringt verdeckte Felder', () => {
	const verdeckt = h('input[type=search]');
	verdeckt.zu_sehen = false;
	const feld = h('input[type=search]');
	dokument(h('main', verdeckt, feld));
	expect(suchziel()).toBe(feld);
});
