ALTER TABLE "push_anmeldung" ADD COLUMN "ruhe_von" smallint;--> statement-breakpoint
ALTER TABLE "push_anmeldung" ADD COLUMN "ruhe_bis" smallint;--> statement-breakpoint
ALTER TABLE "push_anmeldung" ADD COLUMN "ruhe_verpasst" integer DEFAULT 0 NOT NULL;