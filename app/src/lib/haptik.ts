/**
 * Ein leiser Tick.
 *
 * Safari kennt `navigator.vibrate` nicht. Der Systemschalter
 * (`<input type="checkbox" switch>`, Safari 17.4+) gibt auf dem iPhone
 * aber von selbst ein haptisches Signal, wenn er umspringt
 * (playing-haptics.md: Schalter, Regler und Auswahlräder tun das von
 * sich aus). Ein unsichtbarer Schalter, dessen Beschriftung wir
 * „antippen“, leiht uns diesen Tick. Er folgt damit auch der
 * Systemeinstellung „Systemhaptik“ – wer sie aus hat, spürt nichts.
 *
 * Sparsam einsetzen (playing-haptics.md: „Avoid overusing haptics“):
 * nur beim Durchwischen, beim Auslösen von Ziehen zum
 * Aktualisieren und beim Stummschalten. Nie beim Scrollen oder Tippen von Text.
 */

let etikett: HTMLLabelElement | null = null;

function vorbereiten(): HTMLLabelElement | null {
	if (typeof document === 'undefined') return null;
	if (etikett) return etikett;
	etikett = document.createElement('label');
	etikett.setAttribute('aria-hidden', 'true');
	etikett.style.display = 'none';
	const schalter = document.createElement('input');
	schalter.type = 'checkbox';
	schalter.setAttribute('switch', '');
	schalter.tabIndex = -1;
	etikett.appendChild(schalter);
	document.body.appendChild(etikett);
	return etikett;
}

/** Nur auf Geräten mit Fingerbedienung; am Mac wäre der Klick sinnlos. */
const mit_finger = () =>
	typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/** Muss aus einer Nutzerhandlung heraus aufgerufen werden (Tipp, Wisch). */
export function tick() {
	if (!mit_finger()) return;
	try {
		vorbereiten()?.click();
	} catch {
		// Kein Tick ist kein Fehler.
	}
}
