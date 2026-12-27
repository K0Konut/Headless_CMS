ALTER TABLE "content_types" ADD COLUMN "paths" jsonb;--> statement-breakpoint
-- Les adresses des pages quittent la mise en avant pour le type (V5).
UPDATE "content_types" SET "paths" = "featuring"->'paths', "featuring" = "featuring" - 'paths' WHERE "featuring" ? 'paths';
