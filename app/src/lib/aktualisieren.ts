/** Was „Ziehen zum Aktualisieren“ (components/Aktualisieren.svelte) in Vink tut, und wo. */
import { ansagen } from './ansage';
import { aktualisieren } from './nachladen';

/** Die vier Bereiche der Tab-Leiste, ihre Unterseiten und die Einstellungen. */
const BEREICHE = ['/aktiv', '/verlauf', '/stumm', '/regeln', '/einstellungen', '/alarm/'];

export const erlaubt = (weg: string) => BEREICHE.some((b) => weg.startsWith(b));
/**
 * `true`, wenn es frisch dasteht. Nicht `refreshAll`: Ohne Netz ersetzte es die Seite durch die Fehlerseite, samt
 * den Alarmen, die man schon kennt. Dann bleibt alles stehen, und wer es nicht sieht, hört, woran es liegt.
 */
export const laden = async (): Promise<unknown> => (await aktualisieren()) || ansagen('Vink antwortet nicht.');
