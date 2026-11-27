-- Custom themes are stored as one JSON setting, which is longer than 255 characters.
ALTER TABLE "settings" ALTER COLUMN "value" TYPE TEXT;
