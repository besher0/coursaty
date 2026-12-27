import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { PrismaService } from '@/prisma/prisma.service';
import {
  boundLoginDeviceFor,
  freeLoginDeviceSlot,
  isStudentDeviceLockEnforced,
  LOGIN_DEVICE_HEADER,
  loginDeviceSlotData,
  normalizeLoginDeviceId,
  studentSessionDeviceMismatch,
} from '../student-device-lock';

type StudentSessionUser = {
  id: string;
  loginDeviceId: string | null;
  loginDesktopDeviceId: string | null;
  loginDeviceResetAt: Date | null;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET') ?? 'dev-secret',
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: any) {
    const user = await this.prisma.user.findUnique({
      where: { id: String(payload.sub) },
      select: {
        id: true,
        userableType: true,
        status: true,
        loginDeviceId: true,
        loginDesktopDeviceId: true,
        loginDeviceResetAt: true,
        loginDeviceExempt: true,
        passwordResetAt: true,
      },
    });

    if (!user || user.status === 'deleted') {
      throw new UnauthorizedException('الحساب محذوف أو غير موجود');
    }

    // A password reset (Telegram bot) ends every session issued before it.
    if (user.passwordResetAt) {
      const issuedAt = Number(payload?.iat);
      const resetAt = Math.floor(user.passwordResetAt.getTime() / 1000);
      if (!Number.isFinite(issuedAt) || issuedAt < resetAt) {
        throw new UnauthorizedException('تم تغيير كلمة المرور، سجّل الدخول من جديد');
      }
    }

    if (
      user.userableType === 'STUDENT' &&
      !user.loginDeviceExempt &&
      isStudentDeviceLockEnforced(this.config)
    ) {
      await this.assertStudentDevice(user, req, payload);
    }

    return { userId: user.id, type: user.userableType };
  }

  /**
   * A student session works only on a bound device of the account (its phone
   * or its Windows PC, by the kind of id — see isDesktopLoginDeviceId):
   * - tokens from login carry the device (`did`), which must be the bound one;
   * - sessions from before device binding carry none: the first device that
   *   uses one (the app's device header) becomes the bound device, so a student
   *   who updates the app stays signed in on that phone;
   * - tokens issued before an admin reset of the binding are void.
   */
  private async assertStudentDevice(
    user: StudentSessionUser,
    req: Request,
    payload: any,
  ) {
    if (user.loginDeviceResetAt) {
      const issuedAt = Number(payload?.iat);
      const resetAt = Math.floor(user.loginDeviceResetAt.getTime() / 1000);
      if (!Number.isFinite(issuedAt) || issuedAt < resetAt) {
        throw studentSessionDeviceMismatch();
      }
    }

    const tokenDeviceId = normalizeLoginDeviceId(payload?.did);
    const requestDeviceId = normalizeLoginDeviceId(
      req?.headers?.[LOGIN_DEVICE_HEADER],
    );

    if (tokenDeviceId) {
      if (
        tokenDeviceId !== boundLoginDeviceFor(user, tokenDeviceId) ||
        (requestDeviceId && requestDeviceId !== tokenDeviceId)
      ) {
        throw studentSessionDeviceMismatch();
      }
      return;
    }

    if (!requestDeviceId) throw studentSessionDeviceMismatch();
    const bound = boundLoginDeviceFor(user, requestDeviceId);
    if (bound) {
      if (requestDeviceId !== bound) throw studentSessionDeviceMismatch();
      return;
    }

    const claimed = await this.prisma.user.updateMany({
      where: { id: user.id, ...freeLoginDeviceSlot(requestDeviceId) },
      data: loginDeviceSlotData(requestDeviceId),
    });
    if (claimed.count === 1) return;
    // Another device of the same kind bound the account at the same moment.
    const current = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { loginDeviceId: true, loginDesktopDeviceId: true },
    });
    if (
      !current ||
      boundLoginDeviceFor(current, requestDeviceId) !== requestDeviceId
    ) {
      throw studentSessionDeviceMismatch();
    }
  }
}
