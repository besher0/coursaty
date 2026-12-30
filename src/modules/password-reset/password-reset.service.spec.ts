import * as bcrypt from 'bcryptjs';
import {
  INVALID_CODE_MESSAGE,
  INVALID_RESET_TOKEN_MESSAGE,
  PasswordResetService,
  RESET_CODE_COOLDOWN_MS,
  RESET_CODE_MAX_ATTEMPTS,
  RESET_CODE_TTL_MS,
  RESET_TOKEN_TTL_MS,
} from './password-reset.service';
import { syrianLocalPhone } from './telegram-phone';

type Row = Record<string, any>;

/** Just enough of Prisma for the reset flow, kept in memory. */
function fakePrisma(users: Row[]) {
  const codes: Row[] = [];
  let seq = 0;
  const matches = (row: Row, where: Row = {}) =>
    Object.entries(where).every(([key, cond]) => {
      const value = row[key];
      if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
        if ('gt' in cond) return value != null && value > cond.gt;
        if ('lt' in cond) return value != null && value < cond.lt;
      }
      return value === cond;
    });
  const apply = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      row[key] =
        value && typeof value === 'object' && 'increment' in value
          ? row[key] + value.increment
          : value;
    }
  };
  const newest = (rows: Row[]) =>
    [...rows].sort((a, b) => b.createdAt - a.createdAt || b.seq - a.seq);

  const prisma: any = {
    codes,
    user: {
      findUnique: jest.fn(async ({ where }) => users.find((u) => matches(u, where)) ?? null),
      update: jest.fn(async ({ where, data }) => {
        const user = users.find((u) => u.id === where.id)!;
        apply(user, data);
        return user;
      }),
    },
    passwordResetCode: {
      count: jest.fn(async ({ where }) => codes.filter((c) => matches(c, where)).length),
      findFirst: jest.fn(async ({ where }) => newest(codes.filter((c) => matches(c, where)))[0] ?? null),
      findUnique: jest.fn(async ({ where }) => {
        const row = codes.find((c) => matches(c, where));
        return row ? { ...row, user: users.find((u) => u.id === row.userId) } : null;
      }),
      create: jest.fn(async ({ data }) => {
        const row = {
          id: `code-${++seq}`,
          seq,
          attempts: 0,
          verifiedAt: null,
          resetTokenHash: null,
          usedAt: null,
          createdAt: new Date(),
          ...data,
        };
        codes.push(row);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        const rows = codes.filter((c) => matches(c, where));
        rows.forEach((row) => apply(row, data));
        return { count: rows.length };
      }),
    },
  };
  prisma.$transaction = jest.fn(async (arg: any) =>
    typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
  );
  return prisma;
}

function setup(extraUsers: Row[] = []) {
  const users: Row[] = [
    { id: 'student-1', phone: '0912345678', status: 'active', userableType: 'STUDENT', password: 'old' },
    { id: 'admin-1', phone: '0933333333', status: 'active', userableType: 'ADMIN', password: 'old' },
    ...extraUsers,
  ];
  const prisma = fakePrisma(users);
  const bot = { sendMessage: jest.fn().mockResolvedValue(true) };
  const config = { get: jest.fn((key: string) => (key === 'JWT_SECRET' ? 'test-secret' : undefined)) };
  const service = new PasswordResetService(prisma, bot as any, config as any);
  return { service, prisma, bot, users };
}

const contactUpdate = (fromId: number, phone: string, contactUserId: number | null = fromId) => ({
  update_id: 1,
  message: {
    chat: { id: fromId, type: 'private' },
    from: { id: fromId },
    contact: { phone_number: phone, user_id: contactUserId ?? undefined },
  },
});

/** The code the bot sent in its last message. */
const sentCode = (bot: { sendMessage: jest.Mock }) => {
  const text: string = bot.sendMessage.mock.calls.at(-1)[1];
  return /<code>(\d{6})<\/code>/.exec(text)?.[1];
};

describe('syrianLocalPhone', () => {
  it('turns Telegram numbers into the account form', () => {
    expect(syrianLocalPhone('963912345678')).toBe('0912345678');
    expect(syrianLocalPhone('+963 912 345 678')).toBe('0912345678');
    expect(syrianLocalPhone('00963912345678')).toBe('0912345678');
    expect(syrianLocalPhone('0912345678')).toBe('0912345678');
  });

  it('refuses numbers that cannot belong to an account', () => {
    expect(syrianLocalPhone('905321234567')).toBeNull();
    expect(syrianLocalPhone('963112345678')).toBeNull();
    expect(syrianLocalPhone('')).toBeNull();
    expect(syrianLocalPhone(undefined)).toBeNull();
  });
});

describe('PasswordResetService', () => {
  it('sends a code to the owner of the number and lets the app reset the password', async () => {
    const { service, bot, users, prisma } = setup();

    await service.handleUpdate(contactUpdate(42, '963912345678'));
    const code = sentCode(bot);
    expect(code).toMatch(/^\d{6}$/);
    // Only a hash is stored.
    expect(prisma.codes[0].codeHash).not.toContain(code);

    const { resetToken, expiresInSeconds } = await service.verifyCode('0912345678', code!);
    expect(resetToken.length).toBeGreaterThan(20);
    expect(expiresInSeconds).toBe(RESET_TOKEN_TTL_MS / 1000);

    await service.completeReset(resetToken, 'new-password', 'new-password');
    const student = users[0];
    expect(await bcrypt.compare('new-password', student.password)).toBe(true);
    expect(student.passwordResetAt).toBeInstanceOf(Date);
    // The owner is told on Telegram.
    expect(bot.sendMessage).toHaveBeenLastCalledWith('42', expect.stringContaining('تم تغيير كلمة مرور'));

    // The token works once.
    await expect(service.completeReset(resetToken, 'other-pass', 'other-pass')).rejects.toThrow(
      INVALID_RESET_TOKEN_MESSAGE,
    );
  });

  it('sends the code alone in its own message with a copy button', async () => {
    const { service, bot } = setup();

    await service.handleUpdate(contactUpdate(42, '963912345678'));

    const [chatId, text, markup] = bot.sendMessage.mock.calls.at(-1);
    const code = sentCode(bot);
    expect(chatId).toBe(42);
    expect(text).toBe(`<code>${code}</code>`);
    expect(markup).toEqual({
      inline_keyboard: [[{ text: expect.any(String), copy_text: { text: code } }]],
    });
    // The instructions come just before it and take the share keyboard away.
    const [, instructions, before] = bot.sendMessage.mock.calls.at(-2);
    expect(instructions).toContain('لا تشارك هذا الرمز');
    expect(instructions).not.toMatch(/\d{6}/);
    expect(before).toEqual({ remove_keyboard: true });
  });

  it('sends the code without the button when Telegram refuses it', async () => {
    const { service, bot } = setup();
    bot.sendMessage.mockImplementation(async (_id: unknown, _text: string, markup?: any) =>
      !markup?.inline_keyboard,
    );

    await service.handleUpdate(contactUpdate(42, '963912345678'));

    const last = bot.sendMessage.mock.calls.at(-1);
    expect(last[1]).toMatch(/^<code>\d{6}<\/code>$/);
    expect(last[2]).toBeUndefined();
  });

  it('refuses a contact that is not the sender’s own number', async () => {
    const { service, bot, prisma } = setup();

    await service.handleUpdate(contactUpdate(42, '963912345678', 99));
    await service.handleUpdate(contactUpdate(42, '963912345678', null));

    expect(prisma.codes).toHaveLength(0);
    expect(bot.sendMessage).toHaveBeenCalledWith(42, expect.stringContaining('رقمك أنت'), expect.anything());
  });

  it('sends no code for unknown, deleted or admin accounts', async () => {
    const { service, bot, prisma } = setup([
      { id: 'gone', phone: '0944444444', status: 'deleted', userableType: 'STUDENT', password: 'x' },
    ]);

    await service.handleUpdate(contactUpdate(1, '963955555555'));
    await service.handleUpdate(contactUpdate(2, '963944444444'));
    await service.handleUpdate(contactUpdate(3, '963933333333'));
    await service.handleUpdate(contactUpdate(4, '905321234567'));

    expect(prisma.codes).toHaveLength(0);
    expect(bot.sendMessage).toHaveBeenCalledTimes(4);
  });

  it('ignores groups and answers plain messages with the share button', async () => {
    const { service, bot } = setup();

    await service.handleUpdate({ message: { chat: { id: -5, type: 'group' }, from: { id: 1 }, text: '/start' } });
    expect(bot.sendMessage).not.toHaveBeenCalled();

    await service.handleUpdate({ message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, text: '/start reset' } });
    expect(bot.sendMessage).toHaveBeenCalledWith(
      7,
      expect.any(String),
      expect.objectContaining({ keyboard: [[expect.objectContaining({ request_contact: true })]] }),
    );
  });

  it('waits between codes and limits codes per hour', async () => {
    const { service, prisma } = setup();

    await service.handleUpdate(contactUpdate(42, '963912345678'));
    await service.handleUpdate(contactUpdate(42, '963912345678'));
    expect(prisma.codes).toHaveLength(1);

    for (let i = 0; i < 10; i++) {
      prisma.codes.at(-1).createdAt = new Date(Date.now() - RESET_CODE_COOLDOWN_MS - 1000);
      await service.handleUpdate(contactUpdate(42, '963912345678'));
    }
    expect(prisma.codes).toHaveLength(5);
  });

  it('accepts only the newest code', async () => {
    const { service, bot, prisma } = setup();

    await service.handleUpdate(contactUpdate(42, '963912345678'));
    const first = sentCode(bot)!;
    prisma.codes[0].createdAt = new Date(Date.now() - RESET_CODE_COOLDOWN_MS - 1000);
    await service.handleUpdate(contactUpdate(42, '963912345678'));
    const second = sentCode(bot)!;

    if (first !== second) {
      await expect(service.verifyCode('0912345678', first)).rejects.toThrow();
    }
    await expect(service.verifyCode('0912345678', second)).resolves.toHaveProperty('resetToken');
  });

  it('locks a code after too many wrong entries', async () => {
    const { service, bot } = setup();
    await service.handleUpdate(contactUpdate(42, '963912345678'));
    const code = sentCode(bot)!;
    const wrong = code === '000000' ? '111111' : '000000';

    for (let i = 0; i < RESET_CODE_MAX_ATTEMPTS; i++) {
      await expect(service.verifyCode('0912345678', wrong)).rejects.toThrow();
    }
    await expect(service.verifyCode('0912345678', code)).rejects.toThrow(INVALID_CODE_MESSAGE);
  });

  it('refuses expired codes and late passwords', async () => {
    const { service, bot, prisma } = setup();
    await service.handleUpdate(contactUpdate(42, '963912345678'));
    const code = sentCode(bot)!;

    prisma.codes[0].expiresAt = new Date(Date.now() - 1);
    await expect(service.verifyCode('0912345678', code)).rejects.toThrow(INVALID_CODE_MESSAGE);

    prisma.codes[0].expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS);
    const { resetToken } = await service.verifyCode('0912345678', code);
    prisma.codes[0].verifiedAt = new Date(Date.now() - RESET_TOKEN_TTL_MS - 1000);
    await expect(service.completeReset(resetToken, 'new-password', 'new-password')).rejects.toThrow(
      INVALID_RESET_TOKEN_MESSAGE,
    );
  });

  it('refuses a code for another account and mismatched passwords', async () => {
    const { service, bot } = setup([
      { id: 'student-2', phone: '0987654321', status: 'active', userableType: 'STUDENT', password: 'x' },
    ]);
    await service.handleUpdate(contactUpdate(42, '963912345678'));
    const code = sentCode(bot)!;

    await expect(service.verifyCode('0987654321', code)).rejects.toThrow(INVALID_CODE_MESSAGE);
    const { resetToken } = await service.verifyCode('0912345678', code);
    await expect(service.completeReset(resetToken, 'new-password', 'other-password')).rejects.toThrow(
      'تأكيد كلمة المرور غير مطابق',
    );
  });

  it('reports whether the bot is on', () => {
    const { service } = setup();
    expect(service.info()).toEqual({ enabled: false, botUsername: null, botUrl: null });
    service.botUsername = 'CoursatyBot';
    expect(service.info()).toEqual({
      enabled: true,
      botUsername: 'CoursatyBot',
      botUrl: 'https://t.me/CoursatyBot?start=reset',
    });
  });
});
