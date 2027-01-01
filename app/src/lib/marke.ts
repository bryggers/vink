/** So lange versuchen es Vink und der Push-Dienst. Mindestens so lange erkennt das Gerät einen zweiten Versuch. */
export const PUSH_FRIST_MS = 12 * 3600_000;

/**
 * Überholt eine neue Mitteilung eine ältere? Die Marke steht für eine
 * Alarmart. Nennt die neue alles, was davon noch feuert, oder die
 * Entwarnung, braucht es keine ältere mehr. Feuert daneben noch etwas
 * anderes (`daneben`), überholt sie nur die zum selben Alarm.
 */
export type Stelle = { marke?: string; pfad: string };
export const ueberholt = (alt: Stelle, neu: Stelle & { daneben?: boolean }) =>
	alt.marke === neu.marke && (!neu.daneben || (neu.pfad.startsWith('/alarm/') && alt.pfad === neu.pfad));

/**
 * Der Push-Dienst hält sich an keine Reihenfolge. `folge` zählt der Server
 * (push.ts): Kommt eine Mitteilung erst nach einer an, die sie überholt, gilt
 * weiter diese. Sonst nähme „Behoben“ von vorhin den neuen Brand weg.
 */
export type Gezaehlt = Stelle & { folge: number; daneben?: boolean };
/**
 * Die Folge zählt in Millisekunden, und länger als zwölf Stunden hebt kein
 * Push-Dienst etwas auf. Liegt eine weit darunter, kommt sie nicht zu spät: Der
 * Server zählt neu, etwa nach einer alten Sicherung auf einem Rechner, dessen Uhr
 * einmal vorging. Sonst verwürfe das Gerät jeden neuen Alarm, bis die Zeit dort ist.
 */
const TAG_MS = 24 * 3600_000;
export const aelter = (folge: number, als: number) => folge < als && als - folge < TAG_MS;
export const schon_ueberholt = <T extends Gezaehlt>(m: Gezaehlt, da: T[]): T | undefined => da.filter((x) => aelter(m.folge, x.folge) && ueberholt(m, x)).sort((x, y) => y.folge - x.folge)[0];
/** Was danach gilt: ohne das, was `m` überholt. */
export const danach_gilt = <T extends Gezaehlt>(m: T, da: T[]): T[] => [m, ...da.filter((x) => aelter(m.folge, x.folge) || !ueberholt(x, m))];
