/**
 * Ist das eine UUID? Postgres lehnt alles andere in einer UUID-Spalte
 * mit einem Fehler 500 ab; eine kaputte Adresse soll aber „gibt es
 * nicht“ heißen .
 */
export const ist_uuid = (id: string) =>
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
