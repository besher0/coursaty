import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { UsersService } from './users.service';

describe('UsersService.changePassword', () => {
  async function setup(currentPassword = 'old-password-1') {
    const user = { id: 'user-1', password: await bcrypt.hash(currentPassword, 4) };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue(user),
      },
    };
    const service = new UsersService(prisma as any, {} as any);
    return { service, prisma };
  }

  it('changes the password with the new one only', async () => {
    const { service, prisma } = await setup();

    await expect(
      service.changePassword('user-1', {
        newPassword: 'new-password-1',
        confirmNewPassword: 'new-password-1',
      }),
    ).resolves.toEqual({ message: 'تم تغيير كلمة المرور بنجاح' });

    const saved = prisma.user.update.mock.calls[0][0].data.password;
    expect(await bcrypt.compare('new-password-1', saved)).toBe(true);
  });

  it('ignores a wrong current password sent by an older app', async () => {
    const { service, prisma } = await setup();

    await service.changePassword('user-1', {
      currentPassword: 'not-the-password',
      newPassword: 'new-password-1',
      confirmNewPassword: 'new-password-1',
    });

    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });

  it('still refuses a confirmation that does not match', async () => {
    const { service, prisma } = await setup();

    await expect(
      service.changePassword('user-1', {
        newPassword: 'new-password-1',
        confirmNewPassword: 'new-password-2',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('still refuses the same password as now', async () => {
    const { service, prisma } = await setup('same-password-1');

    await expect(
      service.changePassword('user-1', {
        newPassword: 'same-password-1',
        confirmNewPassword: 'same-password-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
