-- AlterTable
ALTER TABLE "products" ADD COLUMN "event_id" UUID;
ALTER TABLE "purchases" ADD COLUMN "event_id" UUID;

-- CreateTable
CREATE TABLE "shop_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" VARCHAR(32) NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "token_name" VARCHAR(40) NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "shop_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_balances" (
    "mc_account_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "event_balances_pkey" PRIMARY KEY ("mc_account_id","event_id"),
    CONSTRAINT "event_balances_never_negative" CHECK ("balance" >= 0)
);

CREATE TABLE "event_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "mc_account_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "reason" VARCHAR(255),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "event_transactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_vouchers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "tokens" INTEGER NOT NULL,
    "created_by" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redeemed_by" UUID,
    "redeemed_at" TIMESTAMPTZ(3),
    CONSTRAINT "event_vouchers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shop_events_slug_key" ON "shop_events"("slug");
CREATE UNIQUE INDEX "event_transactions_idempotency_key_key" ON "event_transactions"("idempotency_key");
CREATE INDEX "event_transactions_mc_account_id_event_id_created_at_idx" ON "event_transactions"("mc_account_id", "event_id", "created_at" DESC);
CREATE UNIQUE INDEX "event_vouchers_code_key" ON "event_vouchers"("code");
CREATE INDEX "event_vouchers_event_id_redeemed_at_idx" ON "event_vouchers"("event_id", "redeemed_at");

ALTER TABLE "products" ADD CONSTRAINT "products_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "shop_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "event_balances" ADD CONSTRAINT "event_balances_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "shop_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_transactions" ADD CONSTRAINT "event_transactions_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "shop_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_vouchers" ADD CONSTRAINT "event_vouchers_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "shop_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A silly Luffy cosmetic, ready to buy (edit or hide it in Admin > Shop). Added once, and only if it is not there yet.
INSERT INTO "categories" ("slug", "name", "description", "icon_material", "sort_order")
VALUES ('cosmetics', 'Cosmetics', 'Just for fun', 'LEATHER_HELMET', 50)
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "products" ("category_id", "slug", "name", "description", "price", "type", "icon_material", "lore", "commands", "sort_order")
SELECT c."id", 'luffy-gomu-gomu', '<yellow>Gomu Gomu Straw Hat',
       'Be the future Pirate King! Gives you a hay-block "straw hat", a rubbery super-jump and a very loud announcement.',
       15, 'COSMETIC', 'HAY_BLOCK',
       ARRAY['<gray>Gomu gomu no... BOING!', '<gray>You will be a Pirate King.', '<gray>(Mostly a very bouncy farmer.)'],
       ARRAY[
         'give {player} minecraft:hay_block 1',
         'effect give {player} minecraft:jump_boost 60 6 true',
         'effect give {player} minecraft:slow_falling 60 0 true',
         'title {player} title {"text":"GOMU GOMU NO...","color":"yellow","bold":true}',
         'title {player} subtitle {"text":"BOING!","color":"red"}',
         'playsound minecraft:entity.rabbit.jump master {player}',
         'tellraw @a {"text":"{player} ate the Gomu Gomu fruit and is going to be Pirate King!","color":"gold"}'
       ],
       50
  FROM "categories" c WHERE c."slug" = 'cosmetics'
ON CONFLICT ("slug") DO NOTHING;
