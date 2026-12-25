-- The teacher's own Telegram username (without «@»), shown to students on
-- the course page so they can write to the teacher. Optional.
ALTER TABLE "Teacher" ADD COLUMN IF NOT EXISTS "telegramUsername" TEXT;

-- Who may open the course's discussion group: everyone (true) or only the
-- course's subscribers (false, the behaviour so far). The teacher sets it.
ALTER TABLE "Course" ADD COLUMN IF NOT EXISTS "isDiscussionGroupPublic" BOOLEAN NOT NULL DEFAULT false;
