/**
 * When a subscription ends. Shared by course and bundle purchases so both
 * follow the same rules.
 */

/**
 * انتهاء الاشتراك الناتج من الكود:
 * - صلاحية الأدمن (validForDays) تُحسب من وقت التفعيل.
 * - validUntil (إن وجد) سقف إضافي.
 * - تاريخ انتهاء الكورس (إن وجد) سقف إضافي.
 * - مهلة الستة أشهر تخص تفعيل الكود فقط، ولا تحدد مدة اشتراك الطالب.
 */
export function subscriptionExpiryFromCode(
  activatedAt: Date,
  validForDays?: number | null,
  validUntil?: Date | null,
  courseExpiresAt?: Date | null,
): Date | null {
  const candidates: number[] = [];

  if (validForDays && validForDays > 0) {
    const relativeExpiry = new Date(activatedAt);
    relativeExpiry.setDate(relativeExpiry.getDate() + validForDays);
    candidates.push(relativeExpiry.getTime());
  }
  if (validUntil) {
    candidates.push(new Date(validUntil).getTime());
  }
  if (courseExpiresAt) candidates.push(new Date(courseExpiresAt).getTime());

  return candidates.length ? new Date(Math.min(...candidates)) : null;
}

/**
 * تجديد الاشتراك لا يقصر مدة الطالب الحالية، مع بقاء تاريخ انتهاء الكورس سقفًا نهائيًا.
 */
export function renewedSubscriptionExpiry(
  existingExpiresAt: Date | null | undefined,
  renewedExpiresAt: Date | null,
  courseExpiresAt: Date | null,
): Date | null {
  if (existingExpiresAt === null || renewedExpiresAt === null) {
    return courseExpiresAt ? new Date(courseExpiresAt) : null;
  }

  const candidateTimes = [renewedExpiresAt.getTime()];
  if (existingExpiresAt) candidateTimes.push(existingExpiresAt.getTime());

  const renewedExpiry = Math.max(...candidateTimes);
  return courseExpiresAt
    ? new Date(Math.min(renewedExpiry, courseExpiresAt.getTime()))
    : new Date(renewedExpiry);
}
