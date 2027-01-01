/**
 * Datenmodell von Vink.
 *
 * - Personen: `benutzer`, `benutzer_bild`, `sitzung`, `einladung`,
 *   `passwort_link`, `push_anmeldung` (ein Gerät je Zeile).
 * - Alarme: `alarm` ist ein Alarm von seinem Beginn bis zur Entwarnung,
 *   eindeutig über Fingerabdruck und Beginn. Feuert derselbe Alarm später
 *   wieder, ist das eine neue Zeile, und der Verlauf zeigt beide.
 *   `meldung` ist jede Mitteilung, so wie sie aufs Handy ging.
 * - Einrichtung: `verbindung` (Alertmanager, Regeln, Messwerte, Ersatzweg),
 *   `verbund` (Pleje, Home Assistant), `api_schluessel`, `bereich`, `instanz`.
 * - `auftrag` merkt sich, was schon getan ist, wenn derselbe Tipp zweimal
 *   ankommt.
 * - `stummschaltung` benutzt Vink nur, wenn kein Alertmanager verbunden
 *   ist; sonst liegen Stummschaltungen dort.
 */
import type { Freigaben } from '../../freigaben';
import { sql } from 'drizzle-orm';
import {
	boolean,
	customType,
	index,
	integer,
	jsonb,
	pgSequence,
	pgTable,
	serial,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

/** `bytea` für das Profilbild; postgres-js liefert und nimmt Bytes. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
	dataType: () => 'bytea'
});

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/* ------------------------------------------------------------------ */
/* Personen                                                            */
/* ------------------------------------------------------------------ */

/**
 * Zwei Arten, auch beides zugleich möglich:
 * - Über OpenID Connect: `oidc_sub` ist der unveränderliche Schlüssel aus
 *   dem ID-Token; Name, E-Mail und Bild kommen vom Anbieter und werden bei
 *   der Anmeldung und täglich abgeglichen (lib/server/abgleich.ts).
 * - Lokal: `passwort_hash` (Argon2id im PHC-Format, lib/server/passwort.ts).
 */
export const benutzer = pgTable(
	'benutzer',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		oidcSub: text('oidc_sub'),
		/** Leer = kein lokales Konto. */
		passwortHash: text('passwort_hash'),
		benutzername: text('benutzername').notNull(),
		anzeigename: text('anzeigename').notNull(),
		email: text('email'),
		/** `picture` vom Anbieter (nur http/https), Quelle für `benutzer_bild`. */
		bildUrl: text('bild_url'),
		/** Letzter gelungener Abgleich mit dem Anbieter. */
		abgeglichenAm: zeit('abgeglichen_am'),
		angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
		zuletztGesehenAm: zeit('zuletzt_gesehen_am'),
		/** Entfernt (lib/server/personen.ts): Anmelden geht nicht mehr. Leer = gehört dazu. */
		entferntAm: zeit('entfernt_am')
	},
	(t) => [
		uniqueIndex('benutzer_oidc_sub_idx').on(t.oidcSub),
		// Lokale Konten melden sich mit dem Namen an, groß/klein egal.
		uniqueIndex('benutzer_lokal_name_idx')
			.on(sql`lower(${t.benutzername})`)
			.where(sql`${t.passwortHash} is not null`)
	]
);
export type Benutzer = typeof benutzer.$inferSelect;

/**
 * Das Profilbild als Bytes. Vink liefert es selbst unter
 * /benutzerbild/[id] aus: So ist es auch da, wenn der Anbieter gerade
 * nicht antwortet. Ein selbst hochgeladenes (`eigen`) fasst der tägliche
 * Abgleich nie an.
 */
export const benutzerBild = pgTable('benutzer_bild', {
	benutzerId: uuid('benutzer_id')
		.primaryKey()
		.references(() => benutzer.id, { onDelete: 'cascade' }),
	mime: text('mime').notNull(),
	daten: bytea('daten').notNull(),
	/** ETag der Quelle, für If-None-Match beim nächsten Abgleich. */
	etag: text('etag'),
	geholtAm: zeit('geholt_am').notNull().defaultNow(),
	eigen: boolean('eigen').notNull().default(false)
});

/** Einladungen (Einstellungen › Personen): sieben Tage, einmal, nur der SHA-256 des Tokens. */
export const einladung = pgTable('einladung', {
	id: uuid('id').primaryKey().defaultRandom(),
	tokenHash: text('token_hash').notNull().unique(),
	angelegtVon: uuid('angelegt_von')
		.notNull()
		.references(() => benutzer.id, { onDelete: 'cascade' }),
	angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
	laeuftAbAm: zeit('laeuft_ab_am').notNull(),
	eingeloestVon: uuid('eingeloest_von').references(() => benutzer.id, { onDelete: 'set null' }),
	eingeloestAm: zeit('eingeloest_am')
});
export type Einladung = typeof einladung.$inferSelect;

/** Link zum neuen Passwort eines lokalen Kontos: 24 Stunden, einmal, je Person nur der jüngste. */
export const passwortLink = pgTable('passwort_link', {
	id: uuid('id').primaryKey().defaultRandom(),
	tokenHash: text('token_hash').notNull().unique(),
	benutzerId: uuid('benutzer_id')
		.notNull()
		.references(() => benutzer.id, { onDelete: 'cascade' }),
	angelegtVon: uuid('angelegt_von').references(() => benutzer.id, { onDelete: 'set null' }),
	angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
	laeuftAbAm: zeit('laeuft_ab_am').notNull(),
	eingeloestAm: zeit('eingeloest_am')
});

export const sitzung = pgTable(
	'sitzung',
	{
		/** SHA-256 der Sitzung (lib/server/auth.ts). Sie selbst steht nur im Cookie. */
		id: text('id').primaryKey(),
		benutzerId: uuid('benutzer_id')
			.notNull()
			.references(() => benutzer.id, { onDelete: 'cascade' }),
		laeuftAbAm: zeit('laeuft_ab_am').notNull(),
		/** Refresh-Token des Anbieters für den täglichen Abgleich. Leer bei lokaler Anmeldung. */
		refreshToken: text('refresh_token'),
		angelegtAm: zeit('angelegt_am').notNull().defaultNow()
	},
	(t) => [index('sitzung_benutzer_idx').on(t.benutzerId)]
);

export const pushAnmeldung = pgTable(
	'push_anmeldung',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		benutzerId: uuid('benutzer_id')
			.notNull()
			.references(() => benutzer.id, { onDelete: 'cascade' }),
		endpunkt: text('endpunkt').notNull(),
		p256dh: text('p256dh').notNull(),
		auth: text('auth').notNull(),
		geraetename: text('geraetename'),
		/** `alle` oder `kritisch` – nur kritische Alarme melden (Einstellungen). */
		umfang: text('umfang').notNull().default('alle'),
		/** Entwarnungen melden? */
		entwarnungen: boolean('entwarnungen').notNull().default(true),
		/**
		 * Nachtruhe: von–bis in vollen Stunden der eingestellten Zeitzone.
		 * Dazwischen nur kritische Alarme; leer = aus. Was ausfiel, zählt
		 * `ruheVerpasst`, und am Ende der Ruhe kommt eine Zusammenfassung.
		 */
		ruheVon: smallint('ruhe_von'),
		ruheBis: smallint('ruhe_bis'),
		ruheVerpasst: integer('ruhe_verpasst').notNull().default(0),
		angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
		zuletztBenutztAm: zeit('zuletzt_benutzt_am'),
		/** Letzter Fehler des Push-Dienstes, zum Anzeigen in den Einstellungen. */
		letzterFehler: text('letzter_fehler')
	},
	(t) => [uniqueIndex('push_endpunkt_idx').on(t.endpunkt)]
);
export type PushAnmeldung = typeof pushAnmeldung.$inferSelect;

/* ------------------------------------------------------------------ */
/* Alarme                                                              */
/* ------------------------------------------------------------------ */

export const alarm = pgTable(
	'alarm',
	{
		id: serial('id').primaryKey(),
		fingerabdruck: text('fingerabdruck').notNull(),
		name: text('name').notNull(),
		/** critical, warning, info – aus dem Label `severity` (lib/schwere.ts). */
		schwere: text('schwere').notNull().default('warning'),
		/** `feuert` oder `behoben`. */
		zustand: text('zustand').notNull(),
		/** Stummgeschaltet oder von Alertmanager unterdrückt (inhibit). */
		unterdrueckt: boolean('unterdrueckt').notNull().default(false),
		beginn: zeit('beginn').notNull(),
		ende: zeit('ende'),
		/**
		 * Das wievielte Mal mit diesem Beginn. Meldet ein Absender einen behobenen
		 * mit demselben Beginn wieder, geht dieselbe Zeile auf: Ein alter Tipp
		 * meinte das Mal davor.
		 */
		mal: integer('mal').notNull().default(1),
		labels: jsonb('labels').$type<Record<string, string>>().notNull(),
		annotationen: jsonb('annotationen').$type<Record<string, string>>().notNull(),
		/** `generatorURL`: wo der Alarm entstand. */
		quelle: text('quelle'),
		/**
		 * Wer ihn schickt: `alertmanager` oder `schluessel:<id>`. Nur Alarme
		 * von Alertmanager gleicht Vink mit dessen Liste ab; bei allen
		 * anderen entscheidet der Absender, wann sie vorbei sind.
		 */
		absender: text('absender').notNull().default('alertmanager'),
		/** Wann Vink ihn zuletzt gemeldet hat. Leer = noch nie, etwa weil er stumm war. Bei einem von der Liste aus Alertmanager, wann Vink ihn zuerst sah (`meldungen` 0). */
		gemeldetAm: zeit('gemeldet_am'),
		/** Er ist vorbei, und das muss Vink noch sagen. Ist `gemeldet_am` leer, dann zuerst ihn selbst (eingang.ts). Feuert er noch: Sein Ende sagt später Vink, nicht Alertmanager. */
		entwarnungOffen: boolean('entwarnung_offen').notNull().default(false),
		/** Er war stumm, als er endete, oder jemand hat den Schlüssel seines Absenders widerrufen: Davon will auch später niemand hören. `unterdrueckt` gilt nur, solange er feuert. */
		stillGeendet: boolean('still_geendet').notNull().default(false),
		zuletztGesehenAm: zeit('zuletzt_gesehen_am').notNull().defaultNow(),
		/** Wie oft er gemeldet wurde (Erinnerungen von Alertmanager zählen mit). */
		meldungen: integer('meldungen').notNull().default(0)
	},
	(t) => [
		uniqueIndex('alarm_fingerabdruck_beginn_idx').on(t.fingerabdruck, t.beginn),
		index('alarm_zustand_idx').on(t.zustand),
		index('alarm_beginn_idx').on(t.beginn)
	]
);
export type Alarm = typeof alarm.$inferSelect;

export const meldung = pgTable(
	'meldung',
	{
		id: serial('id').primaryKey(),
		empfangenAm: zeit('empfangen_am').notNull().defaultNow(),
		/** `firing` oder `resolved`, wie Alertmanager die Gruppe meldet. */
		status: text('status').notNull(),
		gruppe: text('gruppe').notNull(),
		name: text('name').notNull(),
		schwere: text('schwere').notNull(),
		titel: text('titel').notNull(),
		text: text('text').notNull(),
		anzahl: integer('anzahl').notNull(),
		/** An wie viele Geräte zugestellt. */
		zugestellt: integer('zugestellt').notNull().default(0),
		/** Statt Push an den Ersatzweg gegeben. */
		ersatz: boolean('ersatz').notNull().default(false),
		/** Bewusst nicht gemeldet: bei der Übernahme schon laufende Alarme. */
		still: boolean('still').notNull().default(false),
		/** Nicht gemeldet, weil alles darin stummgeschaltet war. */
		stumm: boolean('stumm').notNull().default(false)
	},
	(t) => [index('meldung_empfangen_idx').on(t.empfangenAm)]
);
export type Meldung = typeof meldung.$inferSelect;

/** Zählt jede Mitteilung ans Handy, auch über Neustarts hinweg. Daran erkennt ein Gerät eine, die zu spät ankommt (push.ts). */
export const pushFolge = pgSequence('push_folge');

/** Abgleicher einer Stummschaltung, wie Alertmanager sie schreibt. */
export type AbgleicherZeile = { name: string; value: string; isRegex: boolean; isEqual?: boolean };

export const stummschaltung = pgTable('stummschaltung', {
	id: uuid('id').primaryKey().defaultRandom(),
	abgleicher: jsonb('abgleicher').$type<AbgleicherZeile[]>().notNull(),
	beginn: zeit('beginn').notNull(),
	ende: zeit('ende').notNull(),
	von: text('von').notNull(),
	kommentar: text('kommentar').notNull(),
	geaendertAm: zeit('geaendert_am').notNull().defaultNow()
});

/** Was jemand getippt hat, und was Vink darauf geantwortet hat (auftraege.ts). Bleibt einen Tag. */
export const auftrag = pgTable('auftrag', {
	/** Vergibt der Browser, je Tipp eine. */
	id: uuid('id').primaryKey(),
	angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
	/** Beide leer: Er läuft noch, oder Vink ging dabei aus. */
	status: smallint('status'),
	antwort: text('antwort')
});

/* ------------------------------------------------------------------ */
/* Einrichtung                                                         */
/* ------------------------------------------------------------------ */

/**
 * Was in den Einstellungen verbunden wurde (lib/server/verbindungen.ts).
 * Fehlt eine Zeile, gilt die Umgebungsvariable.
 */
export const verbindung = pgTable('verbindung', {
	/** `alertmanager`, `regeln`, `messwerte` oder `ersatz`. */
	dienst: text('dienst').primaryKey(),
	/** Der Ersatzweg aus Home Assistant endet mit dem Schlüssel, der ihn eingerichtet hat. */
	ersatzSchluessel: uuid('ersatz_schluessel').references(() => apiSchluessel.id, { onDelete: 'cascade' }),
	url: text('url').notNull(),
	/** Bearer-Token. Liegt im Klartext hier: Vink muss es vorzeigen können. */
	token: text('token'),
	/** Adresse für Menschen, etwa für „In vmalert ansehen“. */
	link: text('link'),
	geaendertAm: zeit('geaendert_am').notNull().defaultNow()
});

/**
 * Schlüssel für Absender und Programme (lib/server/api_schluessel.ts).
 * Gespeichert ist nur der SHA-256.
 */
export const apiSchluessel = pgTable('api_schluessel', {
	id: uuid('id').primaryKey().defaultRandom(),
	name: text('name').notNull(),
	hash: text('hash').notNull().unique(),
	/** Die ersten Zeichen, zum Wiedererkennen. */
	anfang: text('anfang').notNull(),
	/** `melden` (Alarme schicken), `lesen` (nur GET unter /api/v1/) oder `haushalt` (nach Freigaben). */
	bereich: text('bereich').notNull(),
	/** Nur bei eingeschränkten Haushaltsschlüsseln. Ohne Eintrag gilt der bisherige Bereich. */
	freigaben: jsonb('freigaben').$type<Freigaben>(),
	/** Beim Verbinden für eine App ausgestellt (lib/server/verbund.ts), etwa `pleje`. Leer = von Hand angelegt. */
	fuer: text('fuer'),
	/** Damit meldet sich der verbundene Alertmanager: Ein Alarm kam damit an und stand zugleich in dessen Liste (lib/server/eingang.ts). */
	alertmanager: boolean('alertmanager').notNull().default(false),
	angelegtVon: uuid('angelegt_von').references(() => benutzer.id, { onDelete: 'set null' }),
	angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
	zuletztBenutztAm: zeit('zuletzt_benutzt_am')
});

/** Apps, mit denen Vink verbunden ist (lib/server/verbund.ts): `pleje` und `home_assistant`. */
export const verbund = pgTable('verbund', {
	app: text('app').primaryKey(),
	/** Wie Vink die App erreicht. Leer bei Home Assistant: Dort fragt Vink nie nach. */
	url: text('url'),
	/** Liegt im Klartext hier: Vink muss ihn vorzeigen können. */
	schluessel: text('schluessel'),
	/** Er gehört Home Assistant, das vermittelt hat. Beim nächsten Anmelden tauscht Vink ihn gegen einen eigenen. */
	geliehen: boolean('geliehen').notNull().default(false),
	/** Adresse der App im Browser. */
	link: text('link'),
	/** Kennung der Gegenseite, damit sie nach einem Umzug wiedererkannt wird. */
	instanzId: text('instanz_id'),
	/** Kennt die App Vink auch? */
	gegenseitig: boolean('gegenseitig').notNull().default(false),
	/** Nur Pleje: soll es Überfälliges hierher melden? Leer = wie dort eingestellt. */
	melden: boolean('melden'),
	/** Nur Home Assistant: der Webhook, den es als Ersatzweg mitgebracht hat. Er geht mit der Verbindung. */
	ersatzUrl: text('ersatz_url'),
	geaendertAm: zeit('geaendert_am').notNull().defaultNow()
});

/**
 * Bereiche: Gruppen von Regeln unter einem Namen, wie man an die eigene
 * Anlage denkt. Ohne eigene Bereiche ist jede Gruppe ihr eigener.
 */
export const bereich = pgTable('bereich', {
	id: serial('id').primaryKey(),
	name: text('name').notNull(),
	rang: integer('rang').notNull().default(0),
	gruppen: jsonb('gruppen').$type<string[]>().notNull(),
	/** Dazu Alarme ohne Regel, erkannt an einem Label, z. B. `quelle` = `ha`. */
	labelName: text('label_name'),
	labelWert: text('label_wert')
});

/** Genau eine Zeile: die Kennung dieser Instanz, für `GET /api/v1/info`. */
export const instanz = pgTable('instanz', {
	id: integer('id').primaryKey().default(1),
	instanzId: uuid('instanz_id').notNull().defaultRandom(),
	angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
	/** Meldet sich der verbundene Alertmanager mit EINGANG_SCHLUESSEL? Bei den Schlüsseln aus der App steht es an ihnen selbst. */
	festerIstAm: boolean('fester_ist_am').notNull().default(false)
});
