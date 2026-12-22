CREATE TABLE "api_schluessel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"hash" text NOT NULL,
	"anfang" text NOT NULL,
	"bereich" text NOT NULL,
	"angelegt_von" uuid,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"zuletzt_benutzt_am" timestamp with time zone,
	CONSTRAINT "api_schluessel_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "bereich" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"rang" integer DEFAULT 0 NOT NULL,
	"gruppen" jsonb NOT NULL,
	"label_name" text,
	"label_wert" text
);
--> statement-breakpoint
CREATE TABLE "einladung" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"angelegt_von" uuid NOT NULL,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"laeuft_ab_am" timestamp with time zone NOT NULL,
	"eingeloest_von" uuid,
	"eingeloest_am" timestamp with time zone,
	CONSTRAINT "einladung_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "instanz" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"instanz_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passwort_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"benutzer_id" uuid NOT NULL,
	"angelegt_von" uuid,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"laeuft_ab_am" timestamp with time zone NOT NULL,
	"eingeloest_am" timestamp with time zone,
	CONSTRAINT "passwort_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "stummschaltung" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"abgleicher" jsonb NOT NULL,
	"beginn" timestamp with time zone NOT NULL,
	"ende" timestamp with time zone NOT NULL,
	"von" text NOT NULL,
	"kommentar" text NOT NULL,
	"geaendert_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verbindung" (
	"dienst" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"token" text,
	"link" text,
	"geaendert_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "benutzer" RENAME COLUMN "authentik_sub" TO "oidc_sub";--> statement-breakpoint
-- Von Hand ergänzt, drizzle-kit übersieht es beim Umbenennen: Lokale Konten haben kein sub.
ALTER TABLE "benutzer" ALTER COLUMN "oidc_sub" DROP NOT NULL;--> statement-breakpoint
DROP INDEX "benutzer_sub_idx";--> statement-breakpoint
ALTER TABLE "alarm" ADD COLUMN "absender" text DEFAULT 'alertmanager' NOT NULL;--> statement-breakpoint
ALTER TABLE "alarm" ADD COLUMN "gemeldet_am" timestamp with time zone;--> statement-breakpoint
-- Alles Bisherige kam über Alertmanager, der sich selbst ums Melden kümmert.
UPDATE "alarm" SET "gemeldet_am" = "zuletzt_gesehen_am";--> statement-breakpoint
ALTER TABLE "benutzer" ADD COLUMN "passwort_hash" text;--> statement-breakpoint
ALTER TABLE "benutzer" ADD COLUMN "entfernt_am" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "benutzer_bild" ADD COLUMN "eigen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meldung" ADD COLUMN "stumm" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "api_schluessel" ADD CONSTRAINT "api_schluessel_angelegt_von_benutzer_id_fk" FOREIGN KEY ("angelegt_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einladung" ADD CONSTRAINT "einladung_angelegt_von_benutzer_id_fk" FOREIGN KEY ("angelegt_von") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einladung" ADD CONSTRAINT "einladung_eingeloest_von_benutzer_id_fk" FOREIGN KEY ("eingeloest_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passwort_link" ADD CONSTRAINT "passwort_link_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passwort_link" ADD CONSTRAINT "passwort_link_angelegt_von_benutzer_id_fk" FOREIGN KEY ("angelegt_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "benutzer_oidc_sub_idx" ON "benutzer" USING btree ("oidc_sub");--> statement-breakpoint
CREATE UNIQUE INDEX "benutzer_lokal_name_idx" ON "benutzer" USING btree (lower("benutzername")) WHERE "benutzer"."passwort_hash" is not null;