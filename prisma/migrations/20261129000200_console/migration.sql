-- Admin console: server log lines from the plugin and commands queued by admins.
CREATE TABLE "console_lines" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "level" VARCHAR(8) NOT NULL,
    "text" VARCHAR(1200) NOT NULL,

    CONSTRAINT "console_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "console_commands" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "command" VARCHAR(500) NOT NULL,
    "created_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" VARCHAR(8) NOT NULL DEFAULT 'PENDING',
    "sent_at" TIMESTAMPTZ(3),
    "done_at" TIMESTAMPTZ(3),
    "error" VARCHAR(300),

    CONSTRAINT "console_commands_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "console_commands_status_created_at_idx" ON "console_commands"("status", "created_at");
