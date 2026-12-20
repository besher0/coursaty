import { BundlePurchaseService } from './bundle-purchase.service';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const LATER = new Date('2027-06-30T00:00:00.000Z');

function course(id: string, price: number, teacherPercentage: number, extra: any = {}) {
  return {
    id,
    name: `Course ${id}`,
    imageUrl: null,
    price,
    isFree: false,
    status: 'APPROVED',
    expiresAt: LATER,
    teacherId: `teacher-${id}`,
    teacherPercentage,
    universityId: 'uni-1',
    collegeId: 'college-1',
    teacher: { id: `teacher-${id}`, name: `Teacher ${id}`, isVisibleToStudents: true },
    university: { id: 'uni-1', name: 'Uni' },
    college: { id: 'college-1', name: 'College' },
    ...extra,
  };
}

function makeTx() {
  return {
    codeRedemption: { create: jest.fn().mockResolvedValue({}) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    studentSubscription: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    revenueTransaction: { create: jest.fn().mockResolvedValue({}) },
    studentCourseInterest: { deleteMany: jest.fn().mockResolvedValue({}) },
    bundleSubscription: {
      upsert: jest.fn().mockImplementation(({ create }) => Promise.resolve({ id: 'bs-1', ...create })),
    },
    bundleSubscriptionRequest: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
}

describe('BundlePurchaseService', () => {
  beforeAll(() => jest.useFakeTimers().setSystemTime(NOW));
  afterAll(() => jest.useRealTimers());

  it('redeems a bundle code: every course, bundle + code discount, revenue per course', async () => {
    const tx = makeTx();
    const a = course('a', 30000, 70);
    const b = course('b', 20000, 50);
    const free = course('f', 0, 50, { isFree: true });
    const prisma: any = {
      bundle: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'bundle-1',
          name: 'Year 1 S1',
          price: 40000, // 50000 of courses at 20% off
          expiresAt: LATER,
          courses: [{ course: a, courseId: 'a' }, { course: b, courseId: 'b' }, { course: free, courseId: 'f' }],
        }),
      },
      $transaction: jest.fn((cb) => cb(tx)),
    };
    const service = new BundlePurchaseService(prisma, {} as any);

    const result = await service.redeemBundleCode({
      code: { id: 'code-1', usageLimit: 1, validForDays: 30, validUntil: null },
      group: { id: 'group-1', bundleId: 'bundle-1', discountPercentage: 10 },
      studentId: 'student-1',
      studentName: 'Student',
      now: NOW,
    });

    expect(result).toEqual(
      expect.objectContaining({ courseId: 'a', bundleId: 'bundle-1', courseIds: ['a', 'b'] }),
    );
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.revenueTransaction.create).toHaveBeenCalledTimes(2);
    const [first, second] = tx.revenueTransaction.create.mock.calls.map((c) => c[0].data);
    // 30000 - 20% = 24000, - 10% code = 21600; teacher 70%.
    expect(first).toEqual(
      expect.objectContaining({
        courseId: 'a',
        type: 'INITIAL',
        codeId: 'code-1',
        codeGroupId: 'group-1',
        bundleId: 'bundle-1',
        bundleName: 'Year 1 S1',
        coursePrice: 30000,
        courseDiscountPercentage: 20,
        courseDiscountAmount: 6000,
        codeDiscountPercentage: 10,
        codeDiscountAmount: 2400,
        finalPrice: 21600,
        teacherRevenue: 15120,
        platformRevenue: 6480,
      }),
    );
    expect(second).toEqual(
      expect.objectContaining({ courseId: 'b', finalPrice: 14400, teacherRevenue: 7200 }),
    );
    expect(first.bundleSaleId).toBe(second.bundleSaleId);
    // Code subscription: 30 days from activation.
    const expected = new Date(NOW);
    expected.setDate(expected.getDate() + 30);
    expect(tx.studentSubscription.upsert.mock.calls[0][0].create.expiresAt).toEqual(expected);
    expect(tx.bundleSubscription.upsert.mock.calls[0][0].create).toEqual(
      expect.objectContaining({
        source: 'CODE',
        originalPrice: 50000,
        finalPrice: 36000,
        courseIds: ['a', 'b'],
        expiresAt: expected,
      }),
    );
  });

  it('approves a receipt from its price snapshot and renews owned courses', async () => {
    const tx = makeTx();
    const owned = new Date('2027-01-15T00:00:00.000Z');
    tx.studentSubscription.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(where.studentId_courseId.courseId === 'b' ? { expiresAt: owned } : null),
    );
    const a = course('a', 99999, 70); // price changed after the request
    const b = course('b', 20000, 50);
    const prisma: any = {
      user: { findUnique: jest.fn().mockResolvedValue({ userableId: 'admin-1', userableType: 'ADMIN' }) },
      bundleSubscriptionRequest: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'req-1',
          status: 'PENDING',
          studentId: 'student-1',
          bundleId: 'bundle-1',
          discountPercentage: 10,
          finalAmount: 45000,
          ownedCoursesDeduction: 0,
          courseLines: [
            { courseId: 'a', basePrice: 30000 },
            { courseId: 'b', basePrice: 20000 },
          ],
          student: { id: 'student-1', name: 'Student' },
          bundle: { id: 'bundle-1', name: 'Bundle' },
        }),
      },
      course: { findMany: jest.fn().mockResolvedValue([a, b]) },
      $transaction: jest.fn((cb) => cb(tx)),
    };
    const service = new BundlePurchaseService(prisma, {} as any);

    await service.approveRequest('req-1', { userId: 'u', type: 'ADMIN' });

    const rows = tx.revenueTransaction.create.mock.calls.map((c) => c[0].data);
    expect(rows.map((r) => [r.courseId, r.type, r.finalPrice, r.codeId])).toEqual([
      ['a', 'INITIAL', 27000, null],
      ['b', 'RENEWAL', 18000, null],
    ]);
    // Receipt: until the course ends (never shorter than the current one).
    expect(tx.studentSubscription.upsert.mock.calls[1][0].update.expiresAt).toEqual(LATER);
    expect(tx.bundleSubscription.upsert.mock.calls[0][0].create).toEqual(
      expect.objectContaining({ source: 'RECEIPT', requestId: 'req-1', finalPrice: 45000 }),
    );
  });

  it('refuses to approve when a course is no longer sold', async () => {
    const prisma: any = {
      user: { findUnique: jest.fn().mockResolvedValue({ userableId: 'admin-1', userableType: 'ADMIN' }) },
      bundleSubscriptionRequest: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'req-1',
          status: 'PENDING',
          studentId: 'student-1',
          bundleId: 'bundle-1',
          discountPercentage: 0,
          finalAmount: 100,
          courseLines: [{ courseId: 'a', basePrice: 100 }],
          student: { id: 'student-1', name: 'S' },
          bundle: { id: 'bundle-1', name: 'B' },
        }),
      },
      course: {
        findMany: jest.fn().mockResolvedValue([course('a', 100, 50, { status: 'REJECTED' })]),
      },
      $transaction: jest.fn(),
    };
    const service = new BundlePurchaseService(prisma, {} as any);
    await expect(
      service.approveRequest('req-1', { userId: 'u', type: 'ADMIN' }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'BUNDLE_COURSE_UNAVAILABLE' }) });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('blocks a receipt when the student already owns every course', async () => {
    const a = course('a', 100, 50);
    const prisma: any = {
      user: { findUnique: jest.fn().mockResolvedValue({ userableId: 'student-1' }) },
      student: { findUnique: jest.fn().mockResolvedValue({ id: 'student-1', name: 'S' }) },
      bundle: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'bundle-1',
          price: 100,
          expiresAt: LATER,
          courses: [{ course: a, courseId: 'a' }],
        }),
      },
      studentSubscription: { findMany: jest.fn().mockResolvedValue([{ courseId: 'a' }]) },
      bundleSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
      bundleSubscriptionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const settings: any = {
      getSettings: jest.fn().mockResolvedValue({ bundleOwnedCoursesDeduction: true }),
      getPaymentQrUrl: jest.fn().mockResolvedValue('https://x/qr.png'),
    };
    const service = new BundlePurchaseService(prisma, settings);
    await expect(
      service.assertCanRequest({ userId: 'u', type: 'STUDENT' }, 'bundle-1'),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'ALL_BUNDLE_COURSES_OWNED' }) });
  });
});
