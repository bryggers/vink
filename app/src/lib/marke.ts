/**
 * Überholt eine neue Mitteilung eine ältere? Die Marke steht für eine
 * Alarmart. Nennt die neue alles, was davon noch feuert, oder die
 * Entwarnung, braucht es keine ältere mehr. Feuert daneben noch etwas
 * anderes (`daneben`), überholt sie nur die zum selben Alarm.
 */
export type Stelle = { marke?: string; pfad: string };
export const ueberholt = (alt: Stelle, neu: Stelle & { daneben?: boolean }) =>
	alt.marke === neu.marke && (!neu.daneben || (neu.pfad.startsWith('/alarm/') && alt.pfad === neu.pfad));
