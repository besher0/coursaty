-- A student may use one phone (User.loginDeviceId) and one Windows PC
-- (User.loginDesktopDeviceId); see auth/student-device-lock.ts.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "loginDesktopDeviceId" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "loginDesktopDeviceBoundAt" TIMESTAMP(3);
