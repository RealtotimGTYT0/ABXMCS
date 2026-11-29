-- A player can choose a skin (a Mojang name or an image link); we keep our own checked 64x64 PNG copy of it.
CREATE TABLE "skins" (
    "mc_account_id" UUID NOT NULL,
    "png" BYTEA NOT NULL,
    "source_type" VARCHAR(10) NOT NULL,
    "source_value" VARCHAR(300) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skins_pkey" PRIMARY KEY ("mc_account_id")
);

ALTER TABLE "skins" ADD CONSTRAINT "skins_mc_account_id_fkey" FOREIGN KEY ("mc_account_id") REFERENCES "minecraft_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
