import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { UsersService } from './users.service';

describe('UsersService soft delete', () => {
  function createService(user: any, overrides: Record<string, any> = {}) {
    const tx = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        count: jest.fn().mockResolvedValue(2),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...user, ...data })),
      },
      teacher: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      studentSubscription: {
        deleteMany: jest.fn(),
      },
      code: {
        deleteMany: jest.fn(),
      },
      teacherWithdrawal: {
        deleteMany: jest.fn(),
      },
      ...overrides,
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    };

    return {
      service: new UsersService(prisma as any, {
        getActiveEnrollment: jest.fn().mockResolvedValue(null),
        changeAcademicProfile: jest.fn().mockResolvedValue({}),
      } as any),
      tx,
    };
  }

  it('soft deletes a teacher without deleting financial or subscription records', async () => {
    const user = {
      id: 'user-1',
      phone: '0999999999',
      deletedPhone: null,
      deletedAt: null,
      userableId: 'teacher-1',
      userableType: 'TEACHER',
      status: 'active',
      createdAt: new Date(),
    };
    const { service, tx } = createService(user);

    const result = await service.updateUserStatus(user.id, 'deleted');

    expect(tx.teacher.updateMany).toHaveBeenCalledWith({
      where: { id: 'teacher-1' },
      data: { isVisibleToStudents: false },
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deletedPhone: '0999999999',
          status: 'deleted',
          fcmToken: null,
        }),
      }),
    );
    expect(tx.studentSubscription.deleteMany).not.toHaveBeenCalled();
    expect(tx.code.deleteMany).not.toHaveBeenCalled();
    expect(tx.teacherWithdrawal.deleteMany).not.toHaveBeenCalled();
    expect(result.phone).toBe('0999999999');
  });

  it('prevents deleting the last active admin', async () => {
    const user = {
      id: 'admin-user-1',
      phone: '0999999999',
      deletedPhone: null,
      deletedAt: null,
      userableId: 'admin-1',
      userableType: 'ADMIN',
      status: 'active',
      createdAt: new Date(),
    };
    const { service, tx } = createService(user);
    tx.user.count.mockResolvedValue(1);

    await expect(service.updateUserStatus(user.id, 'deleted')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('restores the original phone when it is available', async () => {
    const user = {
      id: 'user-1',
      phone: 'deleted:user-1:1',
      deletedPhone: '0999999999',
      deletedAt: new Date(),
      userableId: 'student-1',
      userableType: 'STUDENT',
      status: 'deleted',
      createdAt: new Date(),
    };
    const { service, tx } = createService(user);
    tx.user.findUnique
      .mockResolvedValueOnce(user)
      .mockResolvedValueOnce(null);

    const result = await service.updateUserStatus(user.id, 'active');

    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: {
        phone: '0999999999',
        deletedPhone: null,
        deletedAt: null,
        status: 'active',
      },
    });
    expect(result.phone).toBe('0999999999');
  });

  it('rejects restoration when the original phone was reused', async () => {
    const user = {
      id: 'user-1',
      phone: 'deleted:user-1:1',
      deletedPhone: '0999999999',
      deletedAt: new Date(),
      userableId: 'student-1',
      userableType: 'STUDENT',
      status: 'deleted',
      createdAt: new Date(),
    };
    const { service, tx } = createService(user);
    tx.user.findUnique
      .mockResolvedValueOnce(user)
      .mockResolvedValueOnce({ id: 'user-2' });

    await expect(service.updateUserStatus(user.id, 'active')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});

describe('UsersService university number from the profile', () => {
  const active = {
    id: 'enr-1',
    universityId: 'uni-1',
    collegeId: 'col-1',
    departmentId: null,
    collegeYearId: 'year-1',
    universityNumber: '1001',
  };

  function createService(
    changeAcademicProfile = jest.fn().mockResolvedValue({}),
    boundCodes = 0,
  ) {
    const user = { id: 'user-1', userableType: 'STUDENT', userableId: 'stu-1' };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn(),
      },
      student: { update: jest.fn() },
      codeRedemption: {
        findMany: jest.fn().mockResolvedValue([{ codeId: 'code-1' }]),
      },
      code: { count: jest.fn().mockResolvedValue(boundCodes) },
    };
    const enrollments = {
      getActiveEnrollment: jest.fn().mockResolvedValue(active),
      changeAcademicProfile,
    };
    const service = new UsersService(prisma as any, enrollments as any);
    jest.spyOn(service, 'getProfile').mockResolvedValue({} as any);
    return { service, prisma, enrollments };
  }

  it('changes the number through a new active enrollment, keeping the rest', async () => {
    const { service, enrollments } = createService();
    await service.updateProfile('user-1', { universityNumber: ' 2002 ' });
    expect(enrollments.changeAcademicProfile).toHaveBeenCalledWith('stu-1', {
      universityId: 'uni-1',
      collegeId: 'col-1',
      departmentId: null,
      collegeYearId: 'year-1',
      universityNumber: '2002',
    });
  });

  it('does nothing when the number is the current one', async () => {
    const { service, enrollments } = createService();
    await service.updateProfile('user-1', { universityNumber: '1001', name: 'x' });
    expect(enrollments.changeAcademicProfile).not.toHaveBeenCalled();
  });

  it('refuses an empty number', async () => {
    const { service } = createService();
    await expect(
      service.updateProfile('user-1', { universityNumber: '  ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a number in use refuses the whole edit before the name is saved', async () => {
    const { service, prisma } = createService(
      jest.fn().mockRejectedValue(
        new ConflictException('الرقم الجامعي مستخدم مسبقا داخل نفس الجامعة والكلية'),
      ),
    );
    await expect(
      service.updateProfile('user-1', { universityNumber: '3003', name: 'new' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.student.update).not.toHaveBeenCalled();
  });

  it('keeps the number once a code reserved for it was redeemed', async () => {
    const { service, prisma, enrollments } = createService(undefined, 1);
    await expect(
      service.updateProfile('user-1', { universityNumber: '2002', name: 'new' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(enrollments.changeAcademicProfile).not.toHaveBeenCalled();
    expect(prisma.student.update).not.toHaveBeenCalled();
    // Only codes reserved for a number count, redeemed either way.
    const where = prisma.code.count.mock.calls[0][0].where;
    expect(where.AND).toEqual([
      { allowedUniversityNumber: { not: null } },
      { NOT: { allowedUniversityNumber: '' } },
    ]);
    expect(where.OR).toEqual([
      { usedByStudentId: 'stu-1' },
      { id: { in: ['code-1'] } },
    ]);
  });

  it('the same rule on the student info update', async () => {
    const { service, enrollments } = createService(undefined, 1);
    await expect(
      service.updateStudentProfile('user-1', { universityNumber: '2002' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(enrollments.changeAcademicProfile).not.toHaveBeenCalled();
  });

  it('a code reserved for a number does not block other edits', async () => {
    const { service, prisma } = createService(undefined, 1);
    await service.updateProfile('user-1', { universityNumber: '1001', name: 'x' });
    expect(prisma.code.count).not.toHaveBeenCalled();
    expect(prisma.student.update).toHaveBeenCalled();
  });
});
