import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Students may sign in from one phone and one Windows PC: each is bound the
 * first time it is used (at registration or at the first login), and a second
 * phone or a second PC is refused. The phone is `User.loginDeviceId`, the PC
 * `User.loginDesktopDeviceId`; the app's id says which one it is (Windows ids
 * start with `windows_`, see isDesktopLoginDeviceId).
 * Teachers and admins are not affected, nor are students with
 * `User.loginDeviceExempt` (test accounts), who may use any device.
 *
 * The bound id is `User.loginDeviceId`; student tokens carry it as `did` and
 * are only accepted while it still matches. The app also sends it on every
 * request in LOGIN_DEVICE_HEADER, which lets a session from before device
 * binding bind the first device that uses it (see JwtStrategy).
 */
export const LOGIN_DEVICE_HEADER = 'x-coursaty-device';

export const StudentDeviceErrorCode = {
  DEVICE_LOCKED: 'AUTH_STUDENT_DEVICE_LOCKED',
  DEVICE_ID_REQUIRED: 'AUTH_DEVICE_ID_REQUIRED',
  SESSION_DEVICE_MISMATCH: 'AUTH_SESSION_DEVICE_MISMATCH',
} as const;

/**
 * A session the server ended (password reset, deleted account): the apps
 * sign out on it. Other 401s (wrong sign-in details, a student-only feature)
 * carry another code; passport's own 401 (expired or bad token) has none.
 */
export const SESSION_ENDED_CODE = 'AUTH_SESSION_ENDED';

export function sessionEnded(message: string) {
  return new UnauthorizedException({
    statusCode: 401,
    error: SESSION_ENDED_CODE,
    code: SESSION_ENDED_CODE,
    message,
  });
}

/** On unless STUDENT_SINGLE_DEVICE_ENFORCE is explicitly false/0/off/no. */
export function isStudentDeviceLockEnforced(config?: ConfigService) {
  const raw = String(config?.get('STUDENT_SINGLE_DEVICE_ENFORCE') ?? '')
    .trim()
    .toLowerCase();
  return !['false', '0', 'off', 'no'].includes(raw);
}

/** The Windows app's device ids start with `windows_` (phones: `android_`, `ios_`). */
export const DESKTOP_LOGIN_DEVICE_PREFIX = 'windows_';

export function isDesktopLoginDeviceId(deviceId?: string | null) {
  return !!deviceId && deviceId.startsWith(DESKTOP_LOGIN_DEVICE_PREFIX);
}

/** The bound id of the slot [deviceId] belongs to (phone or PC). */
export function boundLoginDeviceFor(
  user: { loginDeviceId?: string | null; loginDesktopDeviceId?: string | null },
  deviceId: string,
) {
  return isDesktopLoginDeviceId(deviceId)
    ? (user.loginDesktopDeviceId ?? null)
    : (user.loginDeviceId ?? null);
}

/** Prisma fields binding [deviceId] to its slot (phone or PC). */
export function loginDeviceSlotData(deviceId: string, altId?: string | null) {
  return isDesktopLoginDeviceId(deviceId)
    ? { loginDesktopDeviceId: deviceId, loginDesktopDeviceBoundAt: new Date() }
    : {
        loginDeviceId: deviceId,
        loginDeviceBoundAt: new Date(),
        ...(altId ? { loginDeviceAltId: altId } : {}),
      };
}

/** `where` matching an account whose slot for [deviceId] is still free. */
export function freeLoginDeviceSlot(deviceId: string) {
  return isDesktopLoginDeviceId(deviceId)
    ? { loginDesktopDeviceId: null }
    : { loginDeviceId: null };
}

export function normalizeLoginDeviceId(value?: unknown) {
  const deviceId = typeof value === 'string' ? value.trim() : '';
  return deviceId.length > 0 ? deviceId : null;
}

export function studentDeviceLocked(deviceId?: string | null) {
  return new ForbiddenException({
    statusCode: 403,
    error: StudentDeviceErrorCode.DEVICE_LOCKED,
    code: StudentDeviceErrorCode.DEVICE_LOCKED,
    message: isDesktopLoginDeviceId(deviceId)
      ? 'هذا الحساب مسجّل على حاسوب آخر. يمكن استخدام الحساب على حاسوب واحد وهاتف واحد فقط'
      : 'هذا الحساب مسجّل على هاتف آخر. يمكن استخدام الحساب على هاتف واحد وحاسوب واحد فقط',
  });
}

export function studentDeviceIdRequired() {
  return new ForbiddenException({
    statusCode: 403,
    error: StudentDeviceErrorCode.DEVICE_ID_REQUIRED,
    code: StudentDeviceErrorCode.DEVICE_ID_REQUIRED,
    message: 'يرجى تحديث التطبيق إلى آخر إصدار لتتمكن من تسجيل الدخول',
  });
}

export function studentSessionDeviceMismatch() {
  return new UnauthorizedException({
    statusCode: 401,
    error: StudentDeviceErrorCode.SESSION_DEVICE_MISMATCH,
    code: StudentDeviceErrorCode.SESSION_DEVICE_MISMATCH,
    message: 'انتهت جلستك على هذا الجهاز، سجّل الدخول مجدداً',
  });
}
