-- Set when the owner edits a person's name, extension or status in the Mini
-- App, so that the daily OnlinePBX sync does not put the old values back.
ALTER TABLE "Manager" ADD COLUMN "syncLocked" BOOLEAN NOT NULL DEFAULT false;
