-- Course bundles (باقات): admin-made packages of courses with their own codes,
-- receipt requests, purchases, and per-course revenue lines.

DO $$ BEGIN
  CREATE TYPE "BundlePurchaseSource" AS ENUM ('CODE', 'RECEIPT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "Bundle" (
  "id" TEXT NOT NULL,
  "universityId" TEXT NOT NULL,
  "collegeId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "imageUrl" TEXT,
  "discountPercentage" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Bundle_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Bundle_universityId_idx" ON "Bundle"("universityId");
CREATE INDEX IF NOT EXISTS "Bundle_collegeId_expiresAt_idx" ON "Bundle"("collegeId", "expiresAt");

CREATE TABLE IF NOT EXISTS "BundleCourse" (
  "id" TEXT NOT NULL,
  "bundleId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BundleCourse_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BundleCourse_bundleId_courseId_key" ON "BundleCourse"("bundleId", "courseId");
CREATE INDEX IF NOT EXISTS "BundleCourse_courseId_idx" ON "BundleCourse"("courseId");

CREATE TABLE IF NOT EXISTS "BundleSubscription" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "bundleId" TEXT NOT NULL,
  "source" "BundlePurchaseSource" NOT NULL,
  "originalPrice" DECIMAL(10,2) NOT NULL,
  "ownedCoursesDeduction" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "bundleDiscountPercentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "bundleDiscountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "codeDiscountPercentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "codeDiscountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "finalPrice" DECIMAL(10,2) NOT NULL,
  "courseIds" TEXT[],
  "codeId" TEXT,
  "requestId" TEXT,
  "lastSaleId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BundleSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BundleSubscription_studentId_bundleId_key" ON "BundleSubscription"("studentId", "bundleId");
CREATE INDEX IF NOT EXISTS "BundleSubscription_bundleId_idx" ON "BundleSubscription"("bundleId");

CREATE TABLE IF NOT EXISTS "BundleSubscriptionRequest" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "bundleId" TEXT NOT NULL,
  "receiptUrl" TEXT NOT NULL,
  "receiptFileName" TEXT,
  "receiptMimeType" TEXT,
  "receiptSizeBytes" INTEGER,
  "originalPrice" DECIMAL(10,2) NOT NULL,
  "ownedCoursesDeduction" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "discountPercentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "discountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "finalAmount" DECIMAL(10,2) NOT NULL,
  "courseLines" JSONB NOT NULL,
  "status" "SubscriptionRequestStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "adminNote" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BundleSubscriptionRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "BundleSubscriptionRequest_studentId_idx" ON "BundleSubscriptionRequest"("studentId");
CREATE INDEX IF NOT EXISTS "BundleSubscriptionRequest_bundleId_idx" ON "BundleSubscriptionRequest"("bundleId");
CREATE INDEX IF NOT EXISTS "BundleSubscriptionRequest_status_createdAt_idx" ON "BundleSubscriptionRequest"("status", "createdAt");
-- One PENDING request per student and bundle.
CREATE UNIQUE INDEX IF NOT EXISTS "BundleSubscriptionRequest_studentId_bundleId_pending_key"
  ON "BundleSubscriptionRequest"("studentId", "bundleId") WHERE "status" = 'PENDING';

-- Codes: a batch belongs to a course or to a bundle.
ALTER TABLE "CodeGroup" ALTER COLUMN "courseId" DROP NOT NULL;
ALTER TABLE "CodeGroup" ADD COLUMN IF NOT EXISTS "bundleId" TEXT;
CREATE INDEX IF NOT EXISTS "CodeGroup_bundleId_idx" ON "CodeGroup"("bundleId");

-- Revenue lines of bundle sales.
ALTER TABLE "RevenueTransaction" ADD COLUMN IF NOT EXISTS "bundleId" TEXT;
ALTER TABLE "RevenueTransaction" ADD COLUMN IF NOT EXISTS "bundleName" TEXT;
ALTER TABLE "RevenueTransaction" ADD COLUMN IF NOT EXISTS "bundleSaleId" TEXT;
CREATE INDEX IF NOT EXISTS "RevenueTransaction_bundleId_purchasedAt_idx" ON "RevenueTransaction"("bundleId", "purchasedAt");

-- Admin switch: deduct already-owned courses from a bundle's price.
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "bundleOwnedCoursesDeduction" BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN
  ALTER TABLE "Bundle" ADD CONSTRAINT "Bundle_universityId_fkey" FOREIGN KEY ("universityId") REFERENCES "University"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Bundle" ADD CONSTRAINT "Bundle_collegeId_fkey" FOREIGN KEY ("collegeId") REFERENCES "College"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleCourse" ADD CONSTRAINT "BundleCourse_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleCourse" ADD CONSTRAINT "BundleCourse_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleSubscription" ADD CONSTRAINT "BundleSubscription_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleSubscription" ADD CONSTRAINT "BundleSubscription_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleSubscriptionRequest" ADD CONSTRAINT "BundleSubscriptionRequest_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleSubscriptionRequest" ADD CONSTRAINT "BundleSubscriptionRequest_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "BundleSubscriptionRequest" ADD CONSTRAINT "BundleSubscriptionRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CodeGroup" ADD CONSTRAINT "CodeGroup_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
