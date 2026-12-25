CREATE SEQUENCE "public"."push_folge" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
ALTER TABLE "alarm" ADD COLUMN "mal" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "alarm" ADD COLUMN "entwarnung_offen" boolean DEFAULT false NOT NULL;