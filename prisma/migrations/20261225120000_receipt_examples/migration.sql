-- Example receipts on the app's receipt upload page (both optional).
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "receiptExampleUrl" TEXT;
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "receiptExampleUrl2" TEXT;
