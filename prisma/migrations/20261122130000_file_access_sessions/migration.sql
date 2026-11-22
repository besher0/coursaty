-- Lecture files are read through the edge gateway with a short-lived session
-- (see FileAccessSession in schema.prisma and lectures/file-access).
CREATE TABLE IF NOT EXISTS "FileAccessSession" (
    "id" TEXT NOT NULL,
    "accessTokenHash" TEXT NOT NULL,
    "userId" TEXT,
    "deviceId" TEXT,
    "fileId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FileAccessSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FileAccessSession_accessTokenHash_key" ON "FileAccessSession"("accessTokenHash");
CREATE INDEX IF NOT EXISTS "FileAccessSession_fileId_idx" ON "FileAccessSession"("fileId");
CREATE INDEX IF NOT EXISTS "FileAccessSession_userId_idx" ON "FileAccessSession"("userId");
CREATE INDEX IF NOT EXISTS "FileAccessSession_expiresAt_idx" ON "FileAccessSession"("expiresAt");

DO $$ BEGIN
  ALTER TABLE "FileAccessSession" ADD CONSTRAINT "FileAccessSession_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "FileAccessSession" ADD CONSTRAINT "FileAccessSession_fileId_fkey"
    FOREIGN KEY ("fileId") REFERENCES "LectureFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
