-- Password reset through the Telegram bot: tokens issued before a reset are void.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "passwordResetAt" TIMESTAMP(3);

-- One-time codes the bot sends to the owner of the account's phone number.
CREATE TABLE IF NOT EXISTS "PasswordResetCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "resetTokenHash" TEXT,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PasswordResetCode_resetTokenHash_key" ON "PasswordResetCode"("resetTokenHash");
CREATE INDEX IF NOT EXISTS "PasswordResetCode_userId_createdAt_idx" ON "PasswordResetCode"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "PasswordResetCode_telegramUserId_createdAt_idx" ON "PasswordResetCode"("telegramUserId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "PasswordResetCode" ADD CONSTRAINT "PasswordResetCode_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
