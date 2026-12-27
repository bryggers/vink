/** Wie Blätter schließen (`schliessbar` in lib/dialog.ts). */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { schliessbar } from '#lib/dialog';

let dialog: EventTarget & { open: boolean };
let zu: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
	vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
	vi.stubGlobal('document', { documentElement: { classList: { add() {}, remove() {} } }, querySelectorAll: () => [] });
	dialog = Object.assign(new EventTarget(), { open: true });
	schliessbar(dialog as HTMLDialogElement, (zu = vi.fn()));
});
afterEach(() => vi.unstubAllGlobals());

/** Kommt beim Dialog an, `von` ist, wo es begann. `true`: Der Browser soll nichts von selbst tun. */
const cancel = (von: unknown = dialog) => {
	const e = Object.defineProperty(new Event('cancel', { bubbles: true, cancelable: true }), 'target', { value: von });
	return !dialog.dispatchEvent(e);
};

test('Zurückwischen schließt es, über die Komponente und nicht über den Browser', () => {
	expect(cancel()).toBe(true);
	expect(zu).toHaveBeenCalledOnce();
});

test('wer die Fotoauswahl abbricht, meint nicht das Blatt', () => {
	expect(cancel({ type: 'file' })).toBe(false);
	expect(zu).not.toHaveBeenCalled();
});
