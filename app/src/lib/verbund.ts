/** Verbundene Apps: Adresse und Prüfergebnis, rein und getestet (tests/verbund.test.ts). */

export type PlejeStand =
	| { stand: 'aus' }
	| {
			stand: 'verbunden';
			version: string | null;
			instanz_id: string | null;
			link: string | null;
			/** Kennt Pleje auch Styr? Dann kommen Vorrat und Einkaufsliste mit. */
			styr: boolean;
	  }
	| { stand: 'fehler'; fehler: string };

/** „pleje.example.net/faellig“ → „https://pleje.example.net“; `null`, wenn es keine Adresse ist. */
export function adresse_glatt(roh: string): string | null {
	const t = roh.trim();
	if (!t || /\s/.test(t)) return null;
	try {
		const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
		return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname && !u.username && !u.password ? u.origin : null;
	} catch {
		return null;
	}
}

/** Eine Adresse für den Browser, mit Pfad (in Home Assistant hat Pleje einen). Alles andere als http(s) fällt weg: Sie wird zum Link. */
export function link_glatt(roh: unknown): string | null {
	if (typeof roh !== 'string') return null;
	try {
		const u = new URL(roh.trim());
		return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.origin + u.pathname.replace(/\/+$/, '') : null;
	} catch {
		return null;
	}
}

const fehler = (text: string): PlejeStand => ({ stand: 'fehler', fehler: text });
const text = (w: unknown) => (typeof w === 'string' && w ? w : null);

/** Was eine Antwort von Plejes `/api/v1/info` heißt. */
export function pleje_deuten(status: number, daten: unknown): PlejeStand {
	if (status === 401) return fehler('Pleje kennt diesen Schlüssel nicht.');
	if (status === 403) return fehler('Dieser Schlüssel darf in Pleje zu wenig.');
	if (status >= 300 && status < 400) return fehler('Die Adresse leitet weiter. Bitte die Adresse von Pleje selbst angeben.');
	if (status >= 500) return fehler(`Pleje meldet einen Fehler (${status}).`);
	const d = daten && typeof daten === 'object' ? (daten as Record<string, unknown>) : null;
	if (status !== 200 || d?.app !== 'pleje') return fehler('Unter dieser Adresse antwortet kein Pleje.');
	const funktionen = (d.funktionen ?? {}) as Record<string, unknown>;
	return { stand: 'verbunden', version: text(d.version), instanz_id: text(d.instanz_id), link: link_glatt(d.link), styr: funktionen.styr === true };
}
