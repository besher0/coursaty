import { BundlesService } from './bundles.service';

describe('BundlesService price checks', () => {
  function service(extra: any = {}) {
    const prisma: any = {
      college: { findUnique: jest.fn().mockResolvedValue({ id: 'college-1', universityId: 'uni-1' }) },
      course: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', name: 'A', status: 'APPROVED', isFree: false, price: 30000, expiresAt: null, collegeId: 'college-1', subject: null },
          { id: 'b', name: 'B', status: 'APPROVED', isFree: false, price: 20000, expiresAt: null, collegeId: 'college-1', subject: null },
        ]),
      },
      bundle: { create: jest.fn(), findUnique: jest.fn() },
      $transaction: jest.fn(),
      ...extra,
    };
    return { prisma, bundles: new BundlesService(prisma, {} as any, {} as any) };
  }
  const base = {
    collegeId: 'college-1',
    name: 'Pack',
    expiresAt: '2099-01-01T00:00:00.000Z',
    courseIds: ['a', 'b'],
  };

  it('refuses a price above the sum of the courses', async () => {
    const { prisma, bundles } = service();
    await expect(bundles.create({ ...base, price: 50001 })).rejects.toThrow(
      /أكبر من مجموع أسعار كورساتها/,
    );
    expect(prisma.bundle.create).not.toHaveBeenCalled();
  });

  it('stores the price after discount', async () => {
    const { prisma, bundles } = service();
    prisma.bundle.create.mockResolvedValue({ id: 'bundle-1' });
    jest.spyOn(bundles, 'adminDetail').mockResolvedValue({} as any);
    await bundles.create({ ...base, price: 40000 });
    expect(prisma.bundle.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ price: 40000, universityId: 'uni-1' }),
    );
  });

  it('lets the price change after a sale, but not the courses', async () => {
    const { prisma, bundles } = service();
    prisma.bundle.findUnique.mockResolvedValue({
      id: 'bundle-1',
      collegeId: 'college-1',
      price: 40000,
      courses: [{ courseId: 'a' }, { courseId: 'b' }],
      _count: { subscriptions: 1, requests: 0, codeGroups: 0 },
    });
    prisma.$transaction.mockImplementation((cb: any) =>
      cb({ bundle: { update: jest.fn() }, bundleCourse: {} }),
    );
    jest.spyOn(bundles, 'adminDetail').mockResolvedValue({} as any);
    await expect(bundles.update('bundle-1', { price: 45000 })).resolves.toBeDefined();
    await expect(bundles.update('bundle-1', { courseIds: ['a'] })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'BUNDLE_LOCKED' }),
    });
  });
});
