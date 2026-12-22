CREATE TABLE "benutzer_bild" (
	"benutzer_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"daten" "bytea" NOT NULL,
	"etag" text,
	"geholt_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "benutzer" ADD COLUMN "bild_url" text;--> statement-breakpoint
ALTER TABLE "benutzer" ADD COLUMN "abgeglichen_am" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "benutzer_bild" ADD CONSTRAINT "benutzer_bild_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;