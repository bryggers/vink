CREATE TABLE "verbund" (
	"app" text PRIMARY KEY NOT NULL,
	"url" text,
	"schluessel" text,
	"link" text,
	"instanz_id" text,
	"gegenseitig" boolean DEFAULT false NOT NULL,
	"melden" boolean,
	"ersatz_url" text,
	"geaendert_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_schluessel" ADD COLUMN "fuer" text;