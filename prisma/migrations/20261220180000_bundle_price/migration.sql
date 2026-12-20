-- Bundles: the admin sets the price after discount; the discount is worked
-- out from it (price / sum of the courses' prices) instead of being stored.

ALTER TABLE "Bundle" ADD COLUMN IF NOT EXISTS "price" DECIMAL(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'Bundle' AND column_name = 'discountPercentage'
  ) THEN
    -- Bundles made with a percentage keep the same price.
    UPDATE "Bundle" b
    SET "price" = ROUND(
      COALESCE((
        SELECT SUM(c."price")
        FROM "BundleCourse" bc
        JOIN "Course" c ON c."id" = bc."courseId"
        WHERE bc."bundleId" = b."id" AND c."isFree" = false
      ), 0) * (100 - b."discountPercentage") / 100,
      2
    );
    ALTER TABLE "Bundle" DROP COLUMN "discountPercentage";
  END IF;
END $$;
