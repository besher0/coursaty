import { BadRequestException } from "@nestjs/common";

/**
 * A teacher's Telegram username as typed: «name», «@name», «t.me/name» or
 * «https://t.me/name». Returns the bare username, null to clear it (empty
 * text), or refuses what Telegram would not accept (5–32 letters, digits
 * and «_», starting with a letter).
 */
export function normalizeTelegramUsername(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let value = raw.trim();
  if (!value) return null;
  value = value
    .replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me|telegram\.dog)\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value)) {
    throw new BadRequestException(
      "معرف التلغرام غير صالح: من 5 إلى 32 حرفاً إنكليزياً أو رقماً أو _ ويبدأ بحرف",
    );
  }
  return value;
}
