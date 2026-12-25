/** Was „Ziehen zum Aktualisieren“ (components/Aktualisieren.svelte) in Vink tut, und wo. */
import { aktualisieren } from './nachladen';

/** Die vier Bereiche der Tab-Leiste, ihre Unterseiten und die Einstellungen. */
const BEREICHE = ['/aktiv', '/verlauf', '/stumm', '/regeln', '/einstellungen', '/alarm/'];

export const erlaubt = (weg: string) => BEREICHE.some((b) => weg.startsWith(b));
/** Nicht `refreshAll`: Ohne Netz ersetzte es die Seite durch die Fehlerseite, samt den Alarmen, die man schon kennt. */
export const laden: () => Promise<unknown> = aktualisieren;
