/**
 * Adresse, unter der Vink das Avatar selbst ausliefert
 * (routes/benutzerbild/[id]); `null` heißt Initiale. Eigenes Modul ohne
 * Abhängigkeiten, damit Seiten es nutzen können, ohne die Anmeldung
 * (auth.ts) mitzuladen. Der Zeitstempel macht die Adresse bei jedem
 * neuen Bild neu, deshalb darf der Browser sie lange cachen.
 */
export function bild_adresse(benutzer_id: string, geholt_am: Date | null | undefined) {
	return geholt_am ? `/benutzerbild/${benutzer_id}?v=${geholt_am.getTime()}` : null;
}
