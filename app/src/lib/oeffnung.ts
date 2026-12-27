/**
 * Zu welcher Öffnung eines Blatts gehört eine Antwort? Wer abbricht, während Vink noch prüft, und das
 * nächste Blatt öffnet, behält es: Die späte Antwort macht es nicht zu, überschreibt kein Feld und zeigt
 * dort keinen fremden Fehler.
 *
 *   const blatt = oeffnungen();
 *   $effect(() => blatt.jetzt(offen));      // was offen ist
 *   const noch_hier = blatt.diese();        // vor dem Warten
 *   if (noch_hier()) onschliessen();        // danach
 */
export function oeffnungen() {
	let nummer = 0;
	let offen: unknown = null;
	return {
		/** `true`, eine Kennung oder nichts. Ändert es sich, ist es eine andere Öffnung, auch wieder dieselbe Sache. */
		jetzt(was: unknown) {
			if ((was || null) !== offen) nummer++;
			offen = was || null;
		},
		diese() {
			const n = nummer;
			return () => n === nummer;
		}
	};
}
