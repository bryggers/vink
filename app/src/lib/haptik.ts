/**
 * Ein leiser Tick, wenn der Finger etwas schaltet oder abhakt.
 *
 * Safari kennt `navigator.vibrate` nicht. Der Systemschalter
 * (`<input type="checkbox" switch>`) tickt auf dem iPhone aber von selbst,
 * sobald ein Finger ihn umlegt, und ein Finger auf seinem `<label>` zählt
 * genauso. `use:spuerbar` legt deshalb ein leeres Label über den Knopf, in dem
 * ein versteckter Schalter steckt. Der Klick läuft weiter zum Knopf, für ihn
 * ändert sich nichts. Es folgt der Systemeinstellung „Systemhaptik“.
 *
 * Bis iOS 26.4 genügte dafür `label.click()` aus dem Skript, und so tickte
 * auch, was kein Tipp ist: Durchwischen, Herunterziehen, langer Druck. Seit
 * 26.5 tickt nur noch, was ein Finger wirklich antippt (WebKit, Element.cpp).
 * `tick()` bleibt für diese Gesten auf älteren Geräten.
 *
 * Sparsam einsetzen (playing-haptics.md: „Avoid overusing haptics“): wo etwas
 * umspringt oder abgehakt wird. Nie beim Blättern, Scrollen oder Tippen von Text.
 */
import type { Action } from 'svelte/action';

/** Nur auf Geräten mit Fingerbedienung; am Mac wäre es sinnlos. */
const mit_finger = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

function schalter(): HTMLInputElement {
	const s = document.createElement('input');
	s.type = 'checkbox';
	s.tabIndex = -1;
	s.setAttribute('switch', '');
	s.setAttribute('aria-hidden', 'true');
	// Er gehört zu keinem Formular, und niemand hält sein Umspringen für eine Eingabe.
	s.setAttribute('form', '');
	s.style.display = 'none';
	for (const was of ['input', 'change']) s.addEventListener(was, (e) => e.stopPropagation());
	return s;
}

/**
 * Der Schalter liegt im Label und nicht irgendwo auf der Seite: VoiceOver drückt, was in der
 * Mitte des Knopfs liegt, also das Label, und WebKit reicht den Klick gleich an dessen
 * Schalter weiter. Von dort muss er beim Knopf ankommen, sonst täte er mit VoiceOver nichts.
 */
function etikett(klasse: string): HTMLLabelElement {
	const l = document.createElement('label');
	l.className = klasse;
	l.setAttribute('aria-hidden', 'true');
	const s = schalter();
	// Der Finger trifft das Label. Dieser Klick läuft schon zum Knopf, der zweite, vom Label an den Schalter, wäre einer zu viel.
	let vom_finger = false;
	l.addEventListener('click', (e) => {
		if (e.target !== l) return;
		vom_finger = true;
		setTimeout(() => (vom_finger = false));
	});
	s.addEventListener('click', (e) => vom_finger && e.stopPropagation());
	l.append(s);
	return l;
}

/**
 * Für Knöpfe mit `onclick`. Nicht für Verweise und Absendeknöpfe: Der Tipp
 * trifft das Label, und ihr eigenes Tun (hinführen, absenden) fiele aus.
 */
export const spuerbar: Action<HTMLElement> = (knopf) => {
	if (!mit_finger()) return;
	const l = etikett('spuerbar');
	if (neu.push([knopf, l]) === 1) queueMicrotask(auflegen);
	return { destroy: () => l.remove() };
};

let neu: [HTMLElement, HTMLLabelElement][] = [];
/** Erst alle ansehen, dann alle ändern. Abwechselnd rechnete der Browser in einer langen Liste vor jedem Knopf die Seite neu. */
function auflegen() {
	const alle = neu;
	neu = [];
	const lose = alle.map(([k]) => getComputedStyle(k).position === 'static');
	alle.forEach(([k, l], i) => {
		// Sonst reichte das Label bis zum nächsten Rahmen, und der Knopf finge die Tipps der ganzen Zeile ab.
		if (lose[i]) k.style.position = 'relative';
		k.append(l);
	});
}

/**
 * Für eine Fläche, auf der nur einzelne Stellen etwas schalten, etwa Lampen in
 * einem Raumplan: je Stelle ein Label in Fingergröße, Angaben in Prozent.
 */
export const spuerbar_unter: Action<HTMLElement, { x: number; y: number }[]> = (flaeche, stellen) => {
	if (!mit_finger()) return;
	const etiketten: HTMLLabelElement[] = [];
	// Was schon liegt, bleibt liegen: Der Tipp ändert die Fläche oft noch im selben Augenblick, und ein Label, das dabei verschwindet, ist nicht zu spüren.
	const setzen = (stellen: { x: number; y: number }[]) => {
		for (const l of etiketten.splice(stellen.length)) l.remove();
		stellen.forEach(({ x, y }, i) => {
			const l = (etiketten[i] ??= flaeche.appendChild(etikett('spuerbar fleck')));
			l.style.left = `${x}%`;
			l.style.top = `${y}%`;
		});
	};
	setzen(stellen);
	return { update: setzen, destroy: () => setzen([]) };
};

/** Für Gesten, nur bis iOS 26.4 zu spüren. Muss aus der Geste heraus aufgerufen werden. */
export function tick() {
	if (!mit_finger()) return;
	try {
		const l = etikett('');
		l.style.display = 'none';
		document.body.append(l);
		l.click();
		l.remove();
	} catch {
		// Kein Tick ist kein Fehler.
	}
}
