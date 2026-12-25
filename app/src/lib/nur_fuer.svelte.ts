/**
 * Ein Blatt oder eine Rückfrage gehört zu dem, was beim Öffnen dastand. Führt
 * eine Mitteilung die Seite inzwischen zu etwas anderem, ist es zu: Der Tipp
 * darin träfe sonst das Falsche. Hinaus gleitet es noch einen Moment lang, wer
 * darin etwas absendet, fragt deshalb vorher `offen`.
 */
export function nur_fuer(sache: () => unknown) {
	let fuer = $state.raw<{ sache: unknown } | null>(null);
	// Kommt man zurück, geht es nicht von selbst wieder auf.
	$effect.pre(() => {
		if (fuer && fuer.sache !== sache()) fuer = null;
	});
	return {
		get offen() {
			return fuer !== null && fuer.sache === sache();
		},
		set offen(auf: boolean) {
			fuer = auf ? { sache: sache() } : null;
		},
		/** Nach einer späten Antwort: Gehört es inzwischen zu etwas anderem, bleibt es auf. */
		fertig(mit: unknown) {
			if (fuer?.sache === mit) fuer = null;
		}
	};
}
