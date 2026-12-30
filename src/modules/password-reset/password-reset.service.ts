import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { TelegramBotClient, TelegramReplyMarkup } from './telegram-bot.client';
import { syrianLocalPhone } from './telegram-phone';

/** How long a code from the bot can be entered in the app. */
export const RESET_CODE_TTL_MS = 10 * 60 * 1000;
/** How long after the right code the new password can be set. */
export const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
/** Wrong entries allowed for one code. */
export const RESET_CODE_MAX_ATTEMPTS = 5;
/** Codes per account and per Telegram user in one hour. */
export const RESET_CODES_PER_HOUR = 5;
/** Wait between two codes for the same account. */
export const RESET_CODE_COOLDOWN_MS = 60 * 1000;

const SHARE_BUTTON = '📱 مشاركة رقمي';
const COPY_CODE_BUTTON = '📋 نسخ الرمز';

export const INVALID_CODE_MESSAGE =
  'الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزاً جديداً من بوت كورساتي.';
export const INVALID_RESET_TOKEN_MESSAGE =
  'انتهت مهلة تغيير كلمة المرور. اطلب رمزاً جديداً من بوت كورساتي.';

type TelegramUser = { id: number; is_bot?: boolean };
type TelegramMessage = {
  chat?: { id: number; type?: string };
  from?: TelegramUser;
  text?: string;
  contact?: { phone_number?: string; user_id?: number };
};
export type TelegramUpdate = { update_id?: number; message?: TelegramMessage };

/**
 * Forgotten password, free of charge, through Coursaty's Telegram bot:
 * 1. the student (or teacher) opens the bot and taps «مشاركة رقمي»;
 * 2. Telegram shares the number of the sender's own Telegram account
 *    (contact.user_id === from.id), so it proves the sender owns that number;
 * 3. if a Coursaty account has that number, the bot sends a 6-digit code;
 * 4. the app sends phone + code (`verifyCode`) and gets a short-lived reset
 *    token, then the new password with it (`completeReset`).
 * Admin accounts are never reset this way. Only hashes of codes and tokens
 * are stored. A reset voids every session issued before it (passwordResetAt).
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  /** Filled by TelegramBotRunner once getMe answers. */
  botUsername: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly bot: TelegramBotClient,
    private readonly config: ConfigService,
  ) {}

  info() {
    const username = this.botUsername;
    return {
      enabled: Boolean(username),
      botUsername: username,
      botUrl: username ? `https://t.me/${username}?start=reset` : null,
    };
  }

  // ---------------------------------------------------------------- bot side

  async handleUpdate(update: TelegramUpdate) {
    const message = update?.message;
    const chatId = message?.chat?.id;
    if (!message || chatId == null || message.chat?.type !== 'private') return;
    if (!message.from || message.from.is_bot) return;

    if (message.contact) {
      await this.handleContact(chatId, message.from, message.contact);
      return;
    }

    await this.bot.sendMessage(
      chatId,
      [
        'أهلاً بك في بوت <b>كورساتي</b> 👋',
        '',
        'لإعادة تعيين كلمة المرور اضغط زر «مشاركة رقمي» أسفل المحادثة، وسيصلك رمز من 6 أرقام تكتبه في التطبيق.',
        '',
        'ملاحظة: يجب أن يكون حساب تلغرام على نفس الرقم المسجّل في كورساتي.',
      ].join('\n'),
      this.shareKeyboard(),
    );
  }

  private async handleContact(
    chatId: number,
    from: TelegramUser,
    contact: NonNullable<TelegramMessage['contact']>,
  ) {
    // A forwarded or picked contact carries someone else's user id (or none).
    if (contact.user_id == null || contact.user_id !== from.id) {
      await this.bot.sendMessage(
        chatId,
        'يجب مشاركة رقمك أنت. اضغط زر «مشاركة رقمي» أسفل المحادثة.',
        this.shareKeyboard(),
      );
      return;
    }

    const phone = syrianLocalPhone(contact.phone_number);
    const user = phone
      ? await this.prisma.user.findUnique({
          where: { phone },
          select: { id: true, status: true, userableType: true },
        })
      : null;

    if (!user || user.status === 'deleted') {
      await this.bot.sendMessage(
        chatId,
        [
          'لا يوجد حساب في كورساتي برقم تلغرام هذا.',
          'تأكد أن حسابك في كورساتي مسجّل بنفس رقم حساب تلغرام، أو تواصل مع الدعم من داخل التطبيق.',
        ].join('\n'),
        { remove_keyboard: true },
      );
      return;
    }

    if (user.userableType === 'ADMIN') {
      await this.bot.sendMessage(
        chatId,
        'لا يمكن إعادة تعيين كلمة مرور هذا الحساب عبر البوت.',
        { remove_keyboard: true },
      );
      return;
    }

    const telegramUserId = String(from.id);
    const now = Date.now();
    const hourAgo = new Date(now - 60 * 60 * 1000);
    const [byUser, byTelegram, last] = await Promise.all([
      this.prisma.passwordResetCode.count({
        where: { userId: user.id, createdAt: { gt: hourAgo } },
      }),
      this.prisma.passwordResetCode.count({
        where: { telegramUserId, createdAt: { gt: hourAgo } },
      }),
      this.prisma.passwordResetCode.findFirst({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
    ]);

    if (byUser >= RESET_CODES_PER_HOUR || byTelegram >= RESET_CODES_PER_HOUR) {
      await this.bot.sendMessage(chatId, 'طلبت رموزاً كثيرة. حاول مجدداً بعد ساعة.', {
        remove_keyboard: true,
      });
      return;
    }
    if (last && now - last.createdAt.getTime() < RESET_CODE_COOLDOWN_MS) {
      await this.bot.sendMessage(
        chatId,
        'أرسلنا لك رمزاً قبل قليل. انتظر دقيقة ثم اطلب رمزاً جديداً إن لزم.',
        this.shareKeyboard(),
      );
      return;
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.$transaction([
      // Only the newest code works.
      this.prisma.passwordResetCode.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date(now) },
      }),
      this.prisma.passwordResetCode.create({
        data: {
          userId: user.id,
          telegramUserId,
          codeHash: this.hash('code', code),
          expiresAt: new Date(now + RESET_CODE_TTL_MS),
        },
      }),
    ]);

    await this.bot.sendMessage(
      chatId,
      [
        'رمز إعادة تعيين كلمة المرور في كورساتي في الرسالة التالية 👇',
        '',
        `انسخه بزر «${COPY_CODE_BUTTON}» وارجع إلى التطبيق خلال ${RESET_CODE_TTL_MS / 60000} دقائق، فيُلصق الرمز تلقائياً أو بزر «لصق الرمز».`,
        '⚠️ لا تشارك هذا الرمز مع أي أحد، فريق كورساتي لن يطلبه منك أبداً.',
        '',
        'لطلب رمز جديد أرسل /start',
      ].join('\n'),
      { remove_keyboard: true },
    );
    // The code alone in its own message, so it copies cleanly (a tap on it,
    // a long press, or the copy button) and shows in the notification.
    const sent = await this.bot.sendMessage(chatId, `<code>${code}</code>`, {
      inline_keyboard: [[{ text: COPY_CODE_BUTTON, copy_text: { text: code } }]],
    });
    // A Telegram that refuses the button still gets the code.
    if (!sent) await this.bot.sendMessage(chatId, `<code>${code}</code>`);
  }

  private shareKeyboard(): TelegramReplyMarkup {
    return {
      keyboard: [[{ text: SHARE_BUTTON, request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    };
  }

  // ---------------------------------------------------------------- app side

  async verifyCode(rawPhone: string, rawCode: string) {
    const phone = syrianLocalPhone(rawPhone);
    const code = String(rawCode ?? '').replace(/\D/g, '');
    if (!phone || code.length !== 6) throw new BadRequestException(INVALID_CODE_MESSAGE);

    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: { id: true, status: true },
    });
    if (!user || user.status === 'deleted') throw new BadRequestException(INVALID_CODE_MESSAGE);

    const now = new Date();
    const entry = await this.prisma.passwordResetCode.findFirst({
      where: { userId: user.id, usedAt: null, verifiedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (!entry || entry.attempts >= RESET_CODE_MAX_ATTEMPTS) {
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }

    if (!this.sameHash(entry.codeHash, this.hash('code', code))) {
      const counted = await this.prisma.passwordResetCode.updateMany({
        where: { id: entry.id, attempts: { lt: RESET_CODE_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      const left = RESET_CODE_MAX_ATTEMPTS - entry.attempts - 1;
      if (counted.count === 1 && left > 0) {
        throw new BadRequestException(`الرمز غير صحيح. بقي لديك ${left} من المحاولات.`);
      }
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }

    const resetToken = randomBytes(32).toString('base64url');
    const claimed = await this.prisma.passwordResetCode.updateMany({
      where: { id: entry.id, verifiedAt: null, usedAt: null },
      data: { verifiedAt: now, resetTokenHash: this.hash('token', resetToken) },
    });
    if (claimed.count !== 1) throw new BadRequestException(INVALID_CODE_MESSAGE);

    return { resetToken, expiresInSeconds: RESET_TOKEN_TTL_MS / 1000 };
  }

  async completeReset(resetToken: string, newPassword: string, confirmNewPassword: string) {
    if (newPassword !== confirmNewPassword) {
      throw new BadRequestException('تأكيد كلمة المرور غير مطابق');
    }
    const token = String(resetToken ?? '').trim();
    if (!token) throw new BadRequestException(INVALID_RESET_TOKEN_MESSAGE);

    const entry = await this.prisma.passwordResetCode.findUnique({
      where: { resetTokenHash: this.hash('token', token) },
      include: { user: { select: { id: true, status: true } } },
    });
    const now = new Date();
    if (
      !entry ||
      entry.usedAt ||
      !entry.verifiedAt ||
      now.getTime() - entry.verifiedAt.getTime() > RESET_TOKEN_TTL_MS ||
      entry.user.status === 'deleted'
    ) {
      throw new BadRequestException(INVALID_RESET_TOKEN_MESSAGE);
    }

    const password = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      const used = await tx.passwordResetCode.updateMany({
        where: { id: entry.id, usedAt: null },
        data: { usedAt: now },
      });
      if (used.count !== 1) throw new BadRequestException(INVALID_RESET_TOKEN_MESSAGE);
      await tx.passwordResetCode.updateMany({
        where: { userId: entry.userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.user.update({
        where: { id: entry.userId },
        data: { password, passwordResetAt: now },
      });
    });

    // Tells the owner of the number, in case it was not them.
    void this.bot.sendMessage(
      entry.telegramUserId,
      [
        '✅ تم تغيير كلمة مرور حسابك في كورساتي.',
        'إن لم تكن أنت من قام بذلك فتواصل مع الدعم فوراً.',
      ].join('\n'),
    );

    return { message: 'تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.' };
  }

  // ------------------------------------------------------------------ helpers

  private hash(kind: 'code' | 'token', value: string) {
    const secret = this.config.get<string>('JWT_SECRET') ?? 'dev-secret';
    return createHmac('sha256', `${secret}:password-reset:${kind}`).update(value).digest('hex');
  }

  private sameHash(a: string, b: string) {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    return left.length === right.length && timingSafeEqual(left, right);
  }

  /** Used by the runner when updates fail; never throws to Telegram. */
  async safeHandle(update: TelegramUpdate) {
    try {
      await this.handleUpdate(update);
    } catch (err: any) {
      this.logger.error(`Telegram update ${update?.update_id ?? '?'} failed: ${err?.message ?? err}`);
    }
  }
}

