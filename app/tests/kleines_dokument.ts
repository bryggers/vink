/**
 * Gerade so viel Dokument, wie lib/fokus.ts, lib/ansage.ts und lib/vorlesen.ts brauchen: Bäume aus
 * `h('li', h('a[href=/1]', 'Filter'))`, Auswahl mit Tag, Klasse, Attribut, `:is`, `:not`,
 * `:disabled`, `:modal` und `:scope >`. Was Safari daraus vorliest, zeigt nur Safari.
 */
import { vi } from 'vitest';

/** An `trenner` teilen, aber nicht in Klammern. */
function teile(s: string, trenner: RegExp): string[] {
	const aus = [''];
	let tief = 0;
	for (const z of s) {
		if ('(['.includes(z)) tief++;
		if (')]'.includes(z)) tief--;
		if (tief === 0 && trenner.test(z)) aus.push('');
		else aus[aus.length - 1] += z;
	}
	return aus.map((t) => t.trim()).filter(Boolean);
}

export class Element {
	childNodes: (Element | string)[] = [];
	parentElement: Element | null = null;
	attr: Record<string, string> = {};
	zu_sehen = true;
	constructor(readonly tagName: string) {}

	get parentNode() {
		return this.parentElement;
	}
	get children(): Element[] {
		return this.childNodes.filter((k): k is Element => k instanceof Element);
	}
	get textContent(): string {
		return this.childNodes.map((k) => (k instanceof Element ? k.textContent : k)).join('');
	}
	get isConnected(): boolean {
		return this === (document.body as unknown) || !!this.parentElement?.isConnected;
	}
	#neben(schritt: number): Element | null {
		const alle = this.parentElement?.children ?? [];
		return alle[alle.indexOf(this) + schritt] ?? null;
	}
	get previousSibling() {
		return this.#neben(-1);
	}
	get nextSibling() {
		return this.#neben(1);
	}
	contains = (e: unknown): boolean => e === this || this.children.some((k) => k.contains(e));
	getAttribute = (n: string) => this.attr[n] ?? null;
	hasAttribute = (n: string) => n in this.attr;
	setAttribute = (n: string, w: string) => void (this.attr[n] = w);
	get classList() {
		return { contains: (k: string) => (this.attr.class ?? '').split(' ').includes(k) };
	}
	set tabIndex(n: number) {
		this.attr.tabindex = String(n);
	}
	set className(k: string) {
		this.attr.class = k;
	}
	append = (...kinder: (Element | string)[]) => void anhaengen(this, ...kinder);
	replaceChildren = (...kinder: (Element | string)[]) => {
		this.childNodes = [];
		anhaengen(this, ...kinder);
	};
	getClientRects = () => ({ length: this.zu_sehen ? 1 : 0 });

	matches(auswahl: string): boolean {
		return teile(auswahl, /,/).some((eine) => {
			const [letztes, ...davor] = teile(eine, /\s/).reverse();
			return this.#passt(letztes) && davor.every((d) => this.parentElement?.closest(d));
		});
	}
	#passt(s: string): boolean {
		return (s.match(/^[a-z0-9]+|\.[\w-]+|\[[^\]]+\]|:\w+(\((?:[^()]|\([^()]*\))*\))?/g) ?? []).every((t) => {
			const innen = t.slice(t.indexOf('(') + 1, -1);
			if (t[0] === '.') return this.classList.contains(t.slice(1));
			if (t[0] === '[') {
				const [n, w] = t.slice(1, -1).split('=');
				return w === undefined ? n in this.attr : this.attr[n] === w.replace(/"/g, '');
			}
			if (t.startsWith(':is(')) return this.matches(innen);
			if (t.startsWith(':not(')) return !this.matches(innen);
			if (t === ':disabled') return 'disabled' in this.attr;
			if (t === ':modal') return 'open' in this.attr;
			return this.tagName === t;
		});
	}
	closest(auswahl: string): Element | null {
		return this.matches(auswahl) ? this : (this.parentElement?.closest(auswahl) ?? null);
	}
	querySelectorAll(auswahl: string): Element[] {
		if (auswahl.startsWith(':scope > ')) return this.children.filter((k) => k.matches(auswahl.slice(9)));
		return this.children.flatMap((k) => [...(k.matches(auswahl) ? [k] : []), ...k.querySelectorAll(auswahl)]);
	}
	querySelector = (auswahl: string) => this.querySelectorAll(auswahl)[0] ?? null;

	focus() {
		// Wie im Browser: Was weg, gesperrt oder unterwegs hinaus ist, nimmt keinen.
		if (!this.isConnected || this.closest('[inert]') || this.matches(':disabled')) return;
		// Und was hinter einem offenen Blatt liegt.
		const blatt = document.querySelector('dialog[open]') as unknown as Element | null;
		if (blatt && !blatt.contains(this)) return;
		const alt = document.activeElement as unknown as Element;
		if (alt === this) return;
		Object.assign(document, { activeElement: this });
		melden('focusout', alt);
		melden('focusin', this);
	}
}

/** `h('button.rot[aria-label=Weg]', …)` */
export function h(was: string, ...kinder: (Element | string)[]): Element {
	const e = new Element(/^[a-z0-9]+/.exec(was)![0]);
	for (const [, n, w = ''] of was.matchAll(/\[([\w-]+)=?([^\]]*)\]/g)) e.attr[n] = w;
	const klassen = [...was.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)].map((k) => k[1]);
	if (klassen.length) e.attr.class = klassen.join(' ');
	return anhaengen(e, ...kinder);
}

export function anhaengen(e: Element, ...kinder: (Element | string)[]): Element {
	for (const k of kinder) if (k instanceof Element) k.parentElement = e;
	e.childNodes.push(...kinder);
	return e;
}

export function melden(art: string, ziel: unknown) {
	const e = new Event(art);
	Object.defineProperty(e, 'target', { value: ziel });
	document.dispatchEvent(e);
}

type Akte = { type: string; target: unknown; removedNodes: unknown[]; previousSibling: unknown; nextSibling: unknown };
let wachen: { cb: (akte: Akte[]) => void; an: boolean }[] = [];
let akte: Akte[] = [];

/** Ein neues Dokument. `setzen` und `gehen` ändern es wie Svelte, `ruhe` lässt die Beobachter nachsehen. */
export function dokument(...kinder: Element[]) {
	wachen = [];
	akte = [];
	const body = new Element('body');
	const d = Object.assign(new EventTarget(), { body, activeElement: body as unknown, querySelector: (a: string) => body.querySelector(a), querySelectorAll: (a: string) => body.querySelectorAll(a), createElement: (tag: string) => new Element(tag) });
	vi.stubGlobal('Element', Element);
	vi.stubGlobal('document', d);
	vi.stubGlobal(
		'MutationObserver',
		class {
			w: (typeof wachen)[number];
			constructor(cb: (akte: Akte[]) => void) {
				wachen.push((this.w = { cb, an: false }));
			}
			observe = () => void (this.w.an = true);
			disconnect = () => void (this.w.an = false);
			takeRecords = () => akte.splice(0);
		}
	);
	anhaengen(body, ...kinder);
	/** Wer seinen Platz verliert, hat auch den Fokus nicht mehr. Safari meldet das nicht eigens. */
	const fokus_pruefen = () => {
		const e = d.activeElement as Element;
		if (e !== body && (!e.isConnected || e.closest('[inert]') || e.matches(':disabled'))) d.activeElement = body;
	};
	return {
		body,
		fokus: () => d.activeElement as Element,
		setzen(e: Element, name: string, wert: string | null) {
			if (wert === null) delete e.attr[name];
			else e.attr[name] = wert;
			akte.push({ type: 'attributes', target: e, removedNodes: [], previousSibling: null, nextSibling: null });
		},
		gehen(e: Element) {
			const eltern = e.parentElement!;
			akte.push({ type: 'childList', target: eltern, removedNodes: [e], previousSibling: e.previousSibling, nextSibling: e.nextSibling });
			eltern.childNodes = eltern.childNodes.filter((k) => k !== e);
			e.parentElement = null;
		},
		async ruhe() {
			fokus_pruefen();
			const jetzt = akte.splice(0);
			for (const w of wachen) if (w.an && jetzt.length) w.cb(jetzt);
			await new Promise((r) => setTimeout(r));
		}
	};
}
