/**
 * The texts of the apps' payment page («الدفع والاشتراك»), editable from the
 * server (SystemSettings.paymentPageTexts, PATCH system-settings/payment-page).
 *
 * The defaults are the texts the app showed before they moved here. A key
 * that is missing, empty or of the wrong type falls back to its default, so a
 * partial or broken value never leaves the page without text.
 */
export interface PaymentPageTexts {
  /** The page's title bar. */
  title: string;
  /** Above the steps. */
  stepsTitle: string;
  /** Numbered steps for a course (one item per step). */
  courseSteps: string[];
  /** Numbered steps for a bundle (no «اهتماماتي» for bundles). */
  bundleSteps: string[];
  /** Before the amount on the summary card («المبلغ المطلوب: 1800 ل.س»). */
  amountLabel: string;
  /** Link to the explanation video under the steps. */
  videoLinkLabel: string;
  /** The button under the account image(s). */
  qrDownloadLabel: string;
  /** Under the account image(s), for a course. */
  courseQrCaption: string;
  /** Under the account image(s), for a bundle. */
  bundleQrCaption: string;
  /** Above the WhatsApp / Telegram support buttons. */
  helpTitle: string;
}

export const DEFAULT_PAYMENT_PAGE_TEXTS: PaymentPageTexts = {
  title: 'الدفع والاشتراك',
  stepsTitle: 'خطوات الاشتراك',
  courseSteps: [
    'قم بتنزيل صورة QR الشام كاش وادفع المبلغ المطلوب',
    'خذ لقطة شاشة لإشعار (إيصال) التحويل .',
    'ارفع اللقطة في نفس الصفحة أو في صفحة اشتراكاتي داخل تبويب اهتماماتي .',
  ],
  bundleSteps: [
    'قم بتنزيل صورة QR الشام كاش وادفع المبلغ المطلوب',
    'خذ لقطة شاشة لإشعار (إيصال) التحويل .',
    'ارفع اللقطة من زر «رفع الإيصال الآن» في الأسفل، وتُفعَّل الباقة بعد مراجعتها.',
  ],
  amountLabel: 'المبلغ المطلوب:',
  videoLinkLabel: 'فيديو توضيحي لعملية الدفع والاشتراك',
  qrDownloadLabel: 'تنزيل صورة QR',
  courseQrCaption:
    'تنزيل صورة QR أو التقاط لقطة للشاشة يحفظ هذا الكورس تلقائيًا في «اهتماماتي».',
  bundleQrCaption:
    'بعد الدفع ارفع صورة الإيصال لتصل إلى المراجعة وتُفعَّل كورسات الباقة.',
  helpTitle: 'هل تحتاج مساعدة في الاشتراك؟',
};

const STRING_KEYS = [
  'title',
  'stepsTitle',
  'amountLabel',
  'videoLinkLabel',
  'qrDownloadLabel',
  'courseQrCaption',
  'bundleQrCaption',
  'helpTitle',
] as const;
const LIST_KEYS = ['courseSteps', 'bundleSteps'] as const;

export const PAYMENT_PAGE_TEXT_KEYS: readonly string[] = [
  ...STRING_KEYS,
  ...LIST_KEYS,
];

/** Longest text accepted for one string or one step. */
export const PAYMENT_TEXT_MAX_LENGTH = 500;
/** Most steps accepted in one list. */
export const PAYMENT_STEPS_MAX = 10;

function cleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const items = value
    .map(cleanString)
    .filter((item): item is string => item !== null);
  return items.length ? items : null;
}

/** The stored value over the defaults, key by key. */
export function resolvePaymentPageTexts(stored: unknown): PaymentPageTexts {
  const source =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  const texts: PaymentPageTexts = {
    ...DEFAULT_PAYMENT_PAGE_TEXTS,
    courseSteps: [...DEFAULT_PAYMENT_PAGE_TEXTS.courseSteps],
    bundleSteps: [...DEFAULT_PAYMENT_PAGE_TEXTS.bundleSteps],
  };
  for (const key of STRING_KEYS) {
    const value = cleanString(source[key]);
    if (value) texts[key] = value;
  }
  for (const key of LIST_KEYS) {
    const value = cleanList(source[key]);
    if (value) texts[key] = value;
  }
  return texts;
}

/**
 * Checks an admin's change (only the keys sent) and returns the problems in
 * Arabic; an empty list means it is valid.
 */
export function validatePaymentPageTextsPatch(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return ['texts يجب أن يكون كائنًا (object)'];
  }
  const errors: string[] = [];
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if ((STRING_KEYS as readonly string[]).includes(key)) {
      if (typeof value !== 'string' || !value.trim()) {
        errors.push(`${key}: نص غير فارغ مطلوب`);
      } else if (value.trim().length > PAYMENT_TEXT_MAX_LENGTH) {
        errors.push(`${key}: أطول من ${PAYMENT_TEXT_MAX_LENGTH} حرف`);
      }
    } else if ((LIST_KEYS as readonly string[]).includes(key)) {
      if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.some((item) => typeof item !== 'string' || !item.trim())
      ) {
        errors.push(`${key}: قائمة نصوص غير فارغة مطلوبة`);
      } else if (value.length > PAYMENT_STEPS_MAX) {
        errors.push(`${key}: أكثر من ${PAYMENT_STEPS_MAX} خطوات`);
      } else if (
        value.some((item: string) => item.trim().length > PAYMENT_TEXT_MAX_LENGTH)
      ) {
        errors.push(`${key}: خطوة أطول من ${PAYMENT_TEXT_MAX_LENGTH} حرف`);
      }
    } else {
      errors.push(`${key}: مفتاح غير معروف`);
    }
  }
  return errors;
}
