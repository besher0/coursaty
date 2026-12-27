/**
 * Telegram sends a shared contact's number with the country code and no
 * zeros ("963912345678", sometimes "+963…"). Coursaty accounts use the Syrian
 * local form ("0912345678"). Returns that form, or null for any number that
 * is not a Syrian mobile number (no account can have it).
 */
export function syrianLocalPhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith('9639')) {
    return `0${digits.slice(3)}`;
  }
  if (digits.length === 10 && digits.startsWith('09')) return digits;
  return null;
}
