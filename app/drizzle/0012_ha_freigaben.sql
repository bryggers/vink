ALTER TABLE "api_schluessel" ADD COLUMN "freigaben" jsonb;--> statement-breakpoint
ALTER TABLE "verbindung" ADD COLUMN "ersatz_schluessel" uuid;--> statement-breakpoint
ALTER TABLE "verbindung" ADD CONSTRAINT "verbindung_ersatz_schluessel_api_schluessel_id_fk" FOREIGN KEY ("ersatz_schluessel") REFERENCES "public"."api_schluessel"("id") ON DELETE cascade ON UPDATE no action;