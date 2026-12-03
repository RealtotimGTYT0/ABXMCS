-- Player profiles: bio, optional avatar and banner pictures.
CREATE TABLE "profiles" (
    "user_id" UUID NOT NULL,
    "bio" VARCHAR(300) NOT NULL DEFAULT '',
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "avatar" BYTEA,
    "avatar_mime" VARCHAR(16),
    "banner" BYTEA,
    "banner_mime" VARCHAR(16),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id")
);

ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
