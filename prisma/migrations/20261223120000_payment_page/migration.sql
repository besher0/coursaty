-- Payment page: a second account image and the page's texts, editable from
-- the server. The texts start as the ones the app showed until now.

ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "paymentQrUrl2" TEXT;
ALTER TABLE "SystemSettings" ADD COLUMN IF NOT EXISTS "paymentPageTexts" JSONB;

UPDATE "SystemSettings"
SET "paymentPageTexts" = '{"title":"الدفع والاشتراك","stepsTitle":"خطوات الاشتراك","courseSteps":["قم بتنزيل صورة QR الشام كاش وادفع المبلغ المطلوب","خذ لقطة شاشة لإشعار (إيصال) التحويل .","ارفع اللقطة في نفس الصفحة أو في صفحة اشتراكاتي داخل تبويب اهتماماتي ."],"bundleSteps":["قم بتنزيل صورة QR الشام كاش وادفع المبلغ المطلوب","خذ لقطة شاشة لإشعار (إيصال) التحويل .","ارفع اللقطة من زر «رفع الإيصال الآن» في الأسفل، وتُفعَّل الباقة بعد مراجعتها."],"amountLabel":"المبلغ المطلوب:","videoLinkLabel":"فيديو توضيحي لعملية الدفع والاشتراك","qrDownloadLabel":"تنزيل صورة QR","courseQrCaption":"تنزيل صورة QR أو التقاط لقطة للشاشة يحفظ هذا الكورس تلقائيًا في «اهتماماتي».","bundleQrCaption":"بعد الدفع ارفع صورة الإيصال لتصل إلى المراجعة وتُفعَّل كورسات الباقة.","helpTitle":"هل تحتاج مساعدة في الاشتراك؟"}'::jsonb
WHERE "paymentPageTexts" IS NULL;
