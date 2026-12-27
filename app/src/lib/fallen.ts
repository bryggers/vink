/**
 * Fällt am Mac eine Datei ins Fenster, öffnet der Browser sie anstelle der App, und was
 * gerade getippt war, ist weg. Hier geschieht dann nichts. Wer Dateien annimmt, hört
 * selbst am `document` darauf und kommt damit zuerst dran.
 *
 * Hängt einmal am Fenster (routes/+layout.svelte), an `dragover` und `drop`. Weiß nichts
 * von der App darum herum.
 */
export const mit_dateien = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');

export function nicht_oeffnen(e: DragEvent): void {
	if (e.defaultPrevented || !mit_dateien(e)) return;
	e.preventDefault();
	// So zeigt es auch der Zeiger, solange die Datei noch darüber schwebt.
	if (e.type === 'dragover') e.dataTransfer!.dropEffect = 'none';
}
