/** Die Dauern zum Stummschalten, als Wahl im Aktionsblatt. */
import { naechste_stunde } from './zeit';

export const DAUERN = [
	{ wert: '1h', text: '1\u00a0Stunde' },
	{ wert: '4h', text: '4\u00a0Stunden' },
	{ wert: 'morgen', text: 'Bis morgen, 8\u00a0Uhr' },
	{ wert: '1d', text: '1\u00a0Tag' },
	{ wert: '7d', text: '1\u00a0Woche' }
] as const;

/**
 * „Wartung jetzt“: alles außer Kritischem auf einmal stumm, etwa solange
 * jemand an der Anlage arbeitet. Alertmanager verlangt einen Abgleicher,
 * der nicht auf leer passt – daher `alertname=~".+"`.
 */
export const WARTUNG_KOMMENTAR = 'Vink: Wartung';
export const WARTUNG_DAUERN = [
	{ wert: '30m', text: '30\u00a0Minuten', ms: 30 * 60_000 },
	{ wert: '1h', text: '1\u00a0Stunde', ms: 3600_000 },
	{ wert: '2h', text: '2\u00a0Stunden', ms: 2 * 3600_000 },
	{ wert: '4h', text: '4\u00a0Stunden', ms: 4 * 3600_000 }
] as const;

export function bis(wert: string, jetzt = new Date()): Date | null {
	const t = jetzt.getTime();
	switch (wert) {
		case '1h':
			return new Date(t + 3600_000);
		case '4h':
			return new Date(t + 4 * 3600_000);
		case 'morgen':
			return naechste_stunde(8, jetzt);
		case '1d':
			return new Date(t + 86400_000);
		case '7d':
			return new Date(t + 7 * 86400_000);
		default:
			return null;
	}
}
