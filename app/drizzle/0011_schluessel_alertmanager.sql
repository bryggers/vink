ALTER TABLE "api_schluessel" ADD COLUMN "alertmanager" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instanz" ADD COLUMN "fester_ist_am" boolean DEFAULT false NOT NULL;