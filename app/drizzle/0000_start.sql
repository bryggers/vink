CREATE TABLE "alarm" (
	"id" serial PRIMARY KEY NOT NULL,
	"fingerabdruck" text NOT NULL,
	"name" text NOT NULL,
	"schwere" text DEFAULT 'warning' NOT NULL,
	"zustand" text NOT NULL,
	"unterdrueckt" boolean DEFAULT false NOT NULL,
	"beginn" timestamp with time zone NOT NULL,
	"ende" timestamp with time zone,
	"labels" jsonb NOT NULL,
	"annotationen" jsonb NOT NULL,
	"quelle" text,
	"zuletzt_gesehen_am" timestamp with time zone DEFAULT now() NOT NULL,
	"meldungen" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "benutzer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"authentik_sub" text NOT NULL,
	"benutzername" text NOT NULL,
	"anzeigename" text NOT NULL,
	"email" text,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"zuletzt_gesehen_am" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "meldung" (
	"id" serial PRIMARY KEY NOT NULL,
	"empfangen_am" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"gruppe" text NOT NULL,
	"name" text NOT NULL,
	"schwere" text NOT NULL,
	"titel" text NOT NULL,
	"text" text NOT NULL,
	"anzahl" integer NOT NULL,
	"zugestellt" integer DEFAULT 0 NOT NULL,
	"ersatz" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_anmeldung" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benutzer_id" uuid NOT NULL,
	"endpunkt" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"geraetename" text,
	"umfang" text DEFAULT 'alle' NOT NULL,
	"entwarnungen" boolean DEFAULT true NOT NULL,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"zuletzt_benutzt_am" timestamp with time zone,
	"letzter_fehler" text
);
--> statement-breakpoint
CREATE TABLE "sitzung" (
	"id" text PRIMARY KEY NOT NULL,
	"benutzer_id" uuid NOT NULL,
	"laeuft_ab_am" timestamp with time zone NOT NULL,
	"refresh_token" text,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "push_anmeldung" ADD CONSTRAINT "push_anmeldung_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sitzung" ADD CONSTRAINT "sitzung_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alarm_fingerabdruck_beginn_idx" ON "alarm" USING btree ("fingerabdruck","beginn");--> statement-breakpoint
CREATE INDEX "alarm_zustand_idx" ON "alarm" USING btree ("zustand");--> statement-breakpoint
CREATE INDEX "alarm_beginn_idx" ON "alarm" USING btree ("beginn");--> statement-breakpoint
CREATE UNIQUE INDEX "benutzer_sub_idx" ON "benutzer" USING btree ("authentik_sub");--> statement-breakpoint
CREATE INDEX "meldung_empfangen_idx" ON "meldung" USING btree ("empfangen_am");--> statement-breakpoint
CREATE UNIQUE INDEX "push_endpunkt_idx" ON "push_anmeldung" USING btree ("endpunkt");--> statement-breakpoint
CREATE INDEX "sitzung_benutzer_idx" ON "sitzung" USING btree ("benutzer_id");