/** Was Home Assistant zusätzlich zu Alarmzahlen und Systemstatus darf. */
export const STANDARD_FREIGABEN = {
	details: false,
	verlauf: false,
	melden: true,
	stumm: false,
	wartung: false,
	kritisch: false,
	ersatzweg: false,
	pleje: false
};

export type Freigaben = typeof STANDARD_FREIGABEN;
export type Freigabe = keyof Freigaben;
export const FREIGABEN = Object.keys(STANDARD_FREIGABEN) as Freigabe[];

export function freigaben_lesen(form: FormData): Freigaben {
	return Object.fromEntries(FREIGABEN.map((k) => [k, form.get(k) === 'on'])) as Freigaben;
}

/** Eine inzwischen geänderte Auswahl darf ein älteres Formular nicht überschreiben. */
export const freigaben_stand = (f: Freigaben | null) => f === null ? 'voll' : FREIGABEN.filter((k) => f[k]).join(',');
