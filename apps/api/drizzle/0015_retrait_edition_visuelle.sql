-- Retrait de la V5 : les adresses des pages reviennent dans la mise en avant (comme avant la 0013),
-- puis les colonnes ajoutées par la 0013 et la 0014 disparaissent.
UPDATE "content_types" SET "featuring" = "featuring" || jsonb_build_object('paths', "paths") WHERE "featuring" IS NOT NULL AND "paths" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "content_types" DROP COLUMN "paths";--> statement-breakpoint
ALTER TABLE "spaces" DROP COLUMN "visual_edit";
