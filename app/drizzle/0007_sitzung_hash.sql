-- Ab jetzt steht hier nur noch der SHA-256 der Sitzung, sie selbst nur im Cookie (lib/server/auth.ts).
-- Die vorhandenen umrechnen, damit alle angemeldet bleiben.
UPDATE "sitzung" SET "id" = encode(sha256(convert_to("id", 'UTF8')), 'hex');
