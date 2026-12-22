/**
 * Langer Druck oder Rechtsklick öffnet ein Kontextmenü (Svelte-Action).
 *
 * context-menus.md: am iPhone und iPad per langem Druck, am Mac per
 * Rechtsklick. Safari am iPhone löst bei langem Druck kein
 * `contextmenu` aus, deshalb der eigene Zeitgeber für Finger und Stift.
 * Danach wird der folgende Klick geschluckt, damit die Zeile nicht auch
 * noch aufgeht. Bewegt sich der Finger, ist es ein Wischen oder
 * Scrollen, kein Druck.
 */
import { tick } from './haptik';

export function langer_druck(node: HTMLElement, tun: (rechteck: DOMRect) => void) {
	let aktion = tun;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let start = { x: 0, y: 0 };
	let schlucken = false;

	const runter = (e: PointerEvent) => {
		// Ein neuer Druck: Der Klick nach dem letzten langen Druck ist
		// vorbei, auch wenn er nie hier ankam – das Menü lag darüber und
		// fing ihn ab. Sonst schluckte die Zeile den nächsten echten Tipp.
		schlucken = false;
		if (e.pointerType === 'mouse') return;
		start = { x: e.clientX, y: e.clientY };
		clearTimeout(timer);
		timer = setTimeout(() => {
			schlucken = true;
			tick();
			aktion(node.getBoundingClientRect());
		}, 500);
	};
	const bewegt = (e: PointerEvent) => {
		if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) clearTimeout(timer);
	};
	const ende = () => clearTimeout(timer);
	const klick = (e: MouseEvent) => {
		if (!schlucken) return;
		schlucken = false;
		e.preventDefault();
		e.stopPropagation();
	};
	const rechts = (e: MouseEvent) => {
		e.preventDefault();
		clearTimeout(timer);
		schlucken = false;
		aktion(node.getBoundingClientRect());
	};

	node.addEventListener('pointerdown', runter);
	node.addEventListener('pointermove', bewegt);
	node.addEventListener('pointerup', ende);
	node.addEventListener('pointercancel', ende);
	node.addEventListener('pointerleave', ende);
	node.addEventListener('click', klick, true);
	node.addEventListener('contextmenu', rechts);

	return {
		update(neu: typeof tun) {
			aktion = neu;
		},
		destroy() {
			clearTimeout(timer);
			node.removeEventListener('pointerdown', runter);
			node.removeEventListener('pointermove', bewegt);
			node.removeEventListener('pointerup', ende);
			node.removeEventListener('pointercancel', ende);
			node.removeEventListener('pointerleave', ende);
			node.removeEventListener('click', klick, true);
			node.removeEventListener('contextmenu', rechts);
		}
	};
}
