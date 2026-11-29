-- Uptime monitor for admins: plugin heartbeats and probes of the game server address.
CREATE TABLE "uptime_checks" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" VARCHAR(8) NOT NULL,
    "up" BOOLEAN NOT NULL,
    "players" INTEGER,
    "max_players" INTEGER,
    "tps" DOUBLE PRECISION,

    CONSTRAINT "uptime_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "uptime_checks_source_at_idx" ON "uptime_checks"("source", "at");
