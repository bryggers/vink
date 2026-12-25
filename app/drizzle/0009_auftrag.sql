CREATE TABLE "auftrag" (
	"id" uuid PRIMARY KEY NOT NULL,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"status" smallint,
	"antwort" text
);
