import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { ApiCodeException } from '@/common/errors/api-code.exception';
import { SystemSettingsService } from '@/modules/system-settings/services/system-settings.service';
import {
  BUNDLE_PURCHASE_BLOCK_MESSAGES,
  BUNDLE_PURCHASE_COURSE_SELECT,
  BundlePurchaseService,
} from '@/modules/financials/services/bundle-purchase.service';
import {
  bundleBasePrice,
  bundlePriceRatio,
  isCourseSellable,
  isSubscriptionActive,
  priceBundleAtRatio,
  ratioToDiscountPercentage,
  round2,
  toNumber,
} from '../bundle-pricing';
import {
  AdminBundlesQueryDto,
  BundleCourseOptionsQueryDto,
  CreateBundleDto,
  StudentBundlesQueryDto,
  UpdateBundleDto,
} from '../dtos/bundle.dto';

type TokenUser = { userId: string | number; type: string } | undefined;

const ACADEMIC_YEAR_SELECT = {
  select: { id: true, yearName: true, yearNumber: true },
} as const;
const SEASON_SELECT = {
  select: { id: true, seasonName: true, seasonNumber: true },
} as const;

/** Course fields shown on bundle pages (a superset of the purchase fields). */
const BUNDLE_COURSE_SELECT = {
  ...BUNDLE_PURCHASE_COURSE_SELECT,
  description: true,
  courseDiscountPercentage: true,
  teacher: {
    select: { id: true, name: true, image: true, isVisibleToStudents: true },
  },
  subject: {
    select: {
      id: true,
      subjectName: true,
      isProgram: true,
      collegeId: true,
      collegeYear: { select: { academicYear: ACADEMIC_YEAR_SELECT } },
      season: SEASON_SELECT,
    },
  },
  collegeYear: { select: { academicYear: ACADEMIC_YEAR_SELECT } },
  season: SEASON_SELECT,
  _count: { select: { lectures: true } },
} satisfies Prisma.CourseSelect;

type BundleCourseRow = Prisma.CourseGetPayload<{
  select: typeof BUNDLE_COURSE_SELECT;
}>;

const BUNDLE_INCLUDE = {
  university: { select: { id: true, name: true } },
  college: { select: { id: true, name: true } },
  courses: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: { course: { select: BUNDLE_COURSE_SELECT } },
  },
} satisfies Prisma.BundleInclude;

type BundleRow = Prisma.BundleGetPayload<{ include: typeof BUNDLE_INCLUDE }>;

type Year = { id: string; yearName: string; yearNumber: number };
type Season = { id: string; seasonName: string; seasonNumber: number };

function courseYear(course: BundleCourseRow): Year | null {
  return (
    course.collegeYear?.academicYear ??
    course.subject?.collegeYear?.academicYear ??
    null
  );
}

function courseSeason(course: BundleCourseRow): Season | null {
  return course.season ?? course.subject?.season ?? null;
}

function uniqueSorted<T extends { id: string }>(
  items: Array<T | null>,
  order: (item: T) => number,
): T[] {
  const byId = new Map<string, T>();
  for (const item of items) if (item) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => order(a) - order(b));
}

/** Prisma filter: a course that can be sold right now. */
function sellableCourseWhere(now: Date): Prisma.CourseWhereInput {
  return {
    status: 'APPROVED',
    isFree: false,
    price: { gt: 0 },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    teacher: { isVisibleToStudents: true },
  };
}

@Injectable()
export class BundlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly purchases: BundlePurchaseService,
    private readonly systemSettings: SystemSettingsService,
  ) {}

  // ------------------------------------------------------------- mapping

  private mapCourse(course: BundleCourseRow, now: Date) {
    return {
      id: course.id,
      name: course.name,
      description: course.description ?? null,
      imageUrl: course.imageUrl ?? null,
      price: toNumber(course.price),
      isFree: course.isFree,
      isAvailable: isCourseSellable(course, now),
      expiresAt: course.expiresAt ?? null,
      lecturesCount: course._count?.lectures ?? 0,
      teacher: course.teacher
        ? {
            id: course.teacher.id,
            name: course.teacher.name,
            image: course.teacher.image ?? null,
          }
        : null,
      subject: course.subject
        ? {
            id: course.subject.id,
            name: course.subject.subjectName,
            isProgram: course.subject.isProgram,
          }
        : null,
      year: courseYear(course),
      season: courseSeason(course),
    };
  }

  /** What a bundle card shows (the standard price, for anyone). */
  private mapCard(bundle: BundleRow, now: Date) {
    const courses = bundle.courses.map((item) => item.course);
    const sellable = courses
      .filter((course) => isCourseSellable(course, now))
      .map((course) => ({ courseId: course.id, basePrice: toNumber(course.price) }));
    // The admin's price; a course that stopped being sold takes its share
    // off (price / sum of every course's price, times the sellable ones).
    const ratio = bundlePriceRatio(
      bundle.price,
      courses.map((course) => bundleBasePrice(course)),
    );
    const price = priceBundleAtRatio(sellable, ratio);
    return {
      id: bundle.id,
      name: bundle.name,
      description: bundle.description ?? null,
      imageUrl: bundle.imageUrl ?? null,
      expiresAt: bundle.expiresAt,
      isExpired: bundle.expiresAt.getTime() <= now.getTime(),
      createdAt: bundle.createdAt,
      updatedAt: bundle.updatedAt,
      university: bundle.university,
      college: bundle.college,
      /** The price the admin set (after discount, all courses). */
      price: round2(toNumber(bundle.price)),
      discountPercentage: ratioToDiscountPercentage(ratio),
      coursesCount: courses.length,
      availableCoursesCount: sellable.length,
      originalPrice: price.originalPrice,
      discountAmount: price.discountAmount,
      finalPrice: price.finalPrice,
      currency: 'SYP',
      years: uniqueSorted(courses.map(courseYear), (y) => y.yearNumber),
      seasons: uniqueSorted(courses.map(courseSeason), (s) => s.seasonNumber),
      teachers: [
        ...new Map(
          courses
            .filter((course) => course.teacher)
            .map((course) => [course.teacher.id, { id: course.teacher.id, name: course.teacher.name, image: course.teacher.image ?? null }]),
        ).values(),
      ],
      courses: courses.map((course) => ({
        id: course.id,
        name: course.name,
        imageUrl: course.imageUrl ?? null,
      })),
    };
  }

  // --------------------------------------------------------------- admin

  async courseOptions(query: BundleCourseOptionsQueryDto) {
    const now = new Date();
    const inCollege: Prisma.CourseWhereInput = {
      status: 'APPROVED',
      isFree: false,
      price: { gt: 0 },
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        {
          OR: [
            { collegeId: query.collegeId },
            { subject: { collegeId: query.collegeId } },
          ],
        },
      ],
    };

    const filters: Prisma.CourseWhereInput[] = [];
    if (query.academicYearId) {
      filters.push({
        OR: [
          { collegeYear: { academicYearId: query.academicYearId } },
          { subject: { collegeYear: { academicYearId: query.academicYearId } } },
        ],
      });
    }
    if (query.seasonId) {
      filters.push({
        OR: [{ seasonId: query.seasonId }, { subject: { seasonId: query.seasonId } }],
      });
    }
    if (query.subjectId) filters.push({ subjectId: query.subjectId });
    if (query.teacherId) filters.push({ teacherId: query.teacherId });
    const q = query.q?.trim();
    if (q) {
      filters.push({
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { teacher: { name: { contains: q, mode: 'insensitive' } } },
          { subject: { subjectName: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const [all, matching] = await Promise.all([
      this.prisma.course.findMany({
        where: inCollege,
        select: BUNDLE_COURSE_SELECT,
        take: 2000,
      }),
      this.prisma.course.findMany({
        where: filters.length ? { AND: [inCollege, ...filters] } : inCollege,
        select: BUNDLE_COURSE_SELECT,
        orderBy: [{ name: 'asc' }],
        take: 500,
      }),
    ]);

    return {
      items: matching.map((course) => ({
        ...this.mapCourse(course, now),
        courseDiscountPercentage: toNumber(course.courseDiscountPercentage),
        teacherVisible: course.teacher?.isVisibleToStudents ?? false,
      })),
      // Choices for the picker's filters, from every course of the college.
      filters: {
        years: uniqueSorted(all.map(courseYear), (y) => y.yearNumber),
        seasons: uniqueSorted(all.map(courseSeason), (s) => s.seasonNumber),
        subjects: uniqueSorted(
          all.map((c) =>
            c.subject ? { id: c.subject.id, name: c.subject.subjectName } : null,
          ),
          () => 0,
        ).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
        teachers: uniqueSorted(
          all.map((c) => (c.teacher ? { id: c.teacher.id, name: c.teacher.name } : null)),
          () => 0,
        ).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
      },
    };
  }

  async adminList(query: AdminBundlesQueryDto) {
    const now = new Date();
    const where: Prisma.BundleWhereInput = {};
    if (query.collegeId) where.collegeId = query.collegeId;
    if (query.universityId) where.universityId = query.universityId;
    if (query.status === 'active') where.expiresAt = { gt: now };
    if (query.status === 'expired') where.expiresAt = { lte: now };
    const q = query.q?.trim();
    if (q) where.name = { contains: q, mode: 'insensitive' };

    const bundles = await this.prisma.bundle.findMany({
      where,
      include: {
        ...BUNDLE_INCLUDE,
        _count: {
          select: {
            subscriptions: true,
            codeGroups: true,
            requests: { where: { status: 'PENDING' } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
    return bundles.map((bundle) => ({
      ...this.mapCard(bundle, now),
      subscribersCount: bundle._count.subscriptions,
      codeGroupsCount: bundle._count.codeGroups,
      pendingRequestsCount: bundle._count.requests,
    }));
  }

  async adminDetail(id: string) {
    const now = new Date();
    const bundle = await this.prisma.bundle.findUnique({
      where: { id },
      include: BUNDLE_INCLUDE,
    });
    if (!bundle) throw new NotFoundException('الباقة غير موجودة');

    const [subscriptions, pending, codeGroups, requestsCount, revenue, sales] =
      await Promise.all([
        this.prisma.bundleSubscription.findMany({
          where: { bundleId: id },
          select: { expiresAt: true },
        }),
        this.prisma.bundleSubscriptionRequest.count({
          where: { bundleId: id, status: 'PENDING' },
        }),
        this.prisma.codeGroup.count({ where: { bundleId: id } }),
        this.prisma.bundleSubscriptionRequest.count({ where: { bundleId: id } }),
        this.prisma.revenueTransaction.aggregate({
          where: { bundleId: id },
          _sum: {
            finalPrice: true,
            teacherRevenue: true,
            platformRevenue: true,
            courseDiscountAmount: true,
            codeDiscountAmount: true,
          },
        }),
        this.prisma.revenueTransaction.findMany({
          where: { bundleId: id },
          distinct: ['bundleSaleId'],
          select: { bundleSaleId: true, codeId: true },
        }),
      ]);

    const deduction = await this.purchases.deductionEnabled();
    return {
      ...this.mapCard(bundle, now),
      courses: bundle.courses.map((item) => ({
        ...this.mapCourse(item.course, now),
        courseDiscountPercentage: toNumber(item.course.courseDiscountPercentage),
        teacherVisible: item.course.teacher?.isVisibleToStudents ?? false,
      })),
      // The courses stay as sold: only editable before the first sale,
      // receipt or code batch. The price can always change.
      isLocked: subscriptions.length > 0 || requestsCount > 0 || codeGroups > 0,
      ownedCoursesDeductionEnabled: deduction,
      stats: {
        subscribersCount: subscriptions.length,
        activeSubscribersCount: subscriptions.filter((s) => isSubscriptionActive(s, now)).length,
        salesCount: sales.length,
        salesByCode: sales.filter((s) => s.codeId).length,
        salesByReceipt: sales.filter((s) => !s.codeId).length,
        pendingRequestsCount: pending,
        codeGroupsCount: codeGroups,
        revenue: {
          total: round2(toNumber(revenue._sum.finalPrice)),
          teacherRevenue: round2(toNumber(revenue._sum.teacherRevenue)),
          platformRevenue: round2(toNumber(revenue._sum.platformRevenue)),
          discount: round2(
            toNumber(revenue._sum.courseDiscountAmount) +
              toNumber(revenue._sum.codeDiscountAmount),
          ),
        },
      },
    };
  }

  /**
   * Checks that every course can go in a bundle of [collegeId]; returns the
   * sum of their prices.
   */
  private async assertCoursesFit(collegeId: string, courseIds: string[]) {
    const now = new Date();
    const courses = await this.prisma.course.findMany({
      where: { id: { in: courseIds } },
      select: {
        id: true,
        name: true,
        status: true,
        isFree: true,
        price: true,
        expiresAt: true,
        collegeId: true,
        subject: { select: { collegeId: true } },
      },
    });
    const byId = new Map(courses.map((course) => [course.id, course]));
    const problems: string[] = [];
    for (const id of courseIds) {
      const course = byId.get(id);
      if (!course) {
        problems.push('كورس غير موجود');
        continue;
      }
      const college = course.collegeId ?? course.subject?.collegeId ?? null;
      if (college !== collegeId) problems.push(`${course.name}: من كلية أخرى`);
      else if (course.status !== 'APPROVED') problems.push(`${course.name}: غير معتمد`);
      else if (course.isFree || toNumber(course.price) <= 0) problems.push(`${course.name}: مجاني`);
      else if (course.expiresAt && course.expiresAt.getTime() <= now.getTime())
        problems.push(`${course.name}: منتهي`);
    }
    if (problems.length) {
      throw new BadRequestException(
        `لا يمكن إضافة هذه الكورسات للباقة: ${problems.join('، ')}`,
      );
    }
    return round2(courses.reduce((total, course) => total + bundleBasePrice(course), 0));
  }

  /** The price after discount must be above 0 and at most the courses' sum. */
  private assertPriceFits(price: number, coursesTotal: number) {
    if (!(price > 0)) {
      throw new BadRequestException('سعر الباقة بعد الحسم يجب أن يكون أكبر من صفر');
    }
    if (round2(price) > coursesTotal) {
      throw new BadRequestException(
        `سعر الباقة (${round2(price)}) أكبر من مجموع أسعار كورساتها (${coursesTotal})`,
      );
    }
  }

  private async coursesTotal(courseIds: string[]) {
    const courses = await this.prisma.course.findMany({
      where: { id: { in: courseIds } },
      select: { price: true, isFree: true },
    });
    return round2(courses.reduce((total, course) => total + bundleBasePrice(course), 0));
  }

  private parseDate(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('تاريخ الانتهاء غير صالح');
    }
    return date;
  }

  async create(dto: CreateBundleDto) {
    const college = await this.prisma.college.findUnique({
      where: { id: dto.collegeId },
      select: { id: true, universityId: true },
    });
    if (!college) throw new NotFoundException('الكلية غير موجودة');
    const expiresAt = this.parseDate(dto.expiresAt);
    if (expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('تاريخ انتهاء الباقة يجب أن يكون في المستقبل');
    }
    const coursesTotal = await this.assertCoursesFit(college.id, dto.courseIds);
    this.assertPriceFits(dto.price, coursesTotal);

    const bundle = await this.prisma.bundle.create({
      data: {
        universityId: college.universityId,
        collegeId: college.id,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        imageUrl: dto.imageUrl?.trim() || null,
        price: round2(dto.price),
        expiresAt,
        courses: {
          create: dto.courseIds.map((courseId, index) => ({
            courseId,
            sortOrder: index,
          })),
        },
      },
    });
    return this.adminDetail(bundle.id);
  }

  async update(id: string, dto: UpdateBundleDto) {
    const bundle = await this.prisma.bundle.findUnique({
      where: { id },
      include: {
        courses: { select: { courseId: true }, orderBy: { sortOrder: 'asc' } },
        _count: { select: { subscriptions: true, requests: true, codeGroups: true } },
      },
    });
    if (!bundle) throw new NotFoundException('الباقة غير موجودة');

    const locked =
      bundle._count.subscriptions > 0 ||
      bundle._count.requests > 0 ||
      bundle._count.codeGroups > 0;
    const currentIds = bundle.courses.map((item) => item.courseId);
    const coursesChanged =
      dto.courseIds !== undefined &&
      (dto.courseIds.length !== currentIds.length ||
        dto.courseIds.some((courseId, index) => courseId !== currentIds[index]));
    const priceChanged =
      dto.price !== undefined && round2(dto.price) !== round2(toNumber(bundle.price));
    // The price can change at any time (a pending receipt keeps the amount
    // the student saw); the courses cannot once the bundle was sold.
    if (locked && coursesChanged) {
      throw new ApiCodeException(
        HttpStatus.CONFLICT,
        'BUNDLE_LOCKED',
        'لا يمكن تعديل كورسات الباقة بعد بيعها أو توليد أكواد لها. أنشئ باقة جديدة بدلاً منها',
      );
    }
    if (coursesChanged || priceChanged) {
      const coursesTotal = coursesChanged
        ? await this.assertCoursesFit(bundle.collegeId, dto.courseIds!)
        : await this.coursesTotal(currentIds);
      this.assertPriceFits(priceChanged ? dto.price! : toNumber(bundle.price), coursesTotal);
    }

    const data: Prisma.BundleUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.imageUrl !== undefined) data.imageUrl = dto.imageUrl?.trim() || null;
    if (dto.expiresAt !== undefined) data.expiresAt = this.parseDate(dto.expiresAt);
    if (priceChanged) data.price = round2(dto.price!);

    await this.prisma.$transaction(async (tx) => {
      await tx.bundle.update({ where: { id }, data });
      if (coursesChanged) {
        await tx.bundleCourse.deleteMany({ where: { bundleId: id } });
        await tx.bundleCourse.createMany({
          data: dto.courseIds!.map((courseId, index) => ({
            bundleId: id,
            courseId,
            sortOrder: index,
          })),
        });
      }
    });
    return this.adminDetail(id);
  }

  async remove(id: string) {
    const bundle = await this.prisma.bundle.findUnique({
      where: { id },
      include: { _count: { select: { subscriptions: true, requests: true } } },
    });
    if (!bundle) throw new NotFoundException('الباقة غير موجودة');
    if (bundle._count.subscriptions > 0 || bundle._count.requests > 0) {
      throw new ApiCodeException(
        HttpStatus.CONFLICT,
        'BUNDLE_HAS_SALES',
        'لا يمكن حذف باقة لها اشتراكات أو طلبات. غيّر تاريخ انتهائها لإخفائها',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const groups = await tx.codeGroup.findMany({
        where: { bundleId: id },
        select: { id: true },
      });
      const groupIds = groups.map((group) => group.id);
      if (groupIds.length) {
        await tx.code.deleteMany({ where: { codeGroupId: { in: groupIds } } });
        await tx.codeGroup.deleteMany({ where: { id: { in: groupIds } } });
      }
      await tx.bundle.delete({ where: { id } });
    });
    return { deleted: true };
  }

  // ------------------------------------------------------------- student

  /** The signed-in student's id, college and study year (null for others). */
  private async studentContext(user: TokenUser) {
    if (user?.type !== 'STUDENT') return null;
    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
      select: { userableId: true },
    });
    if (!dbUser) return null;
    const enrollment = await this.prisma.studentEnrollment.findFirst({
      where: { studentId: dbUser.userableId, isActive: true },
      select: {
        collegeId: true,
        collegeYear: { select: { academicYearId: true } },
      },
    });
    return {
      studentId: dbUser.userableId,
      collegeId: enrollment?.collegeId ?? null,
      academicYearId: enrollment?.collegeYear?.academicYearId ?? null,
    };
  }

  async list(user: TokenUser, query: StudentBundlesQueryDto) {
    const now = new Date();
    const student = await this.studentContext(user);
    const collegeId = query.collegeId ?? student?.collegeId ?? null;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const empty = {
      items: [],
      pagination: { page, limit, total: 0, totalPages: 0, hasMore: false },
      filters: { years: [], seasons: [] },
    };
    if (!collegeId) return empty;

    // A college has few bundles: load the visible ones, filter in memory.
    const bundles = await this.prisma.bundle.findMany({
      where: {
        collegeId,
        expiresAt: { gt: now },
        courses: { some: { course: sellableCourseWhere(now) } },
      },
      include: BUNDLE_INCLUDE,
      orderBy: [{ createdAt: 'desc' }],
    });

    const coursesOf = (bundle: BundleRow) => bundle.courses.map((item) => item.course);
    const filters = {
      years: uniqueSorted(bundles.flatMap(coursesOf).map(courseYear), (y) => y.yearNumber),
      seasons: uniqueSorted(bundles.flatMap(coursesOf).map(courseSeason), (s) => s.seasonNumber),
    };

    // One course must match both filters: «first year» + «first semester»
    // means a first-year course of the first semester.
    const matching = bundles.filter((bundle) =>
      coursesOf(bundle).some(
        (course) =>
          (!query.academicYearId || courseYear(course)?.id === query.academicYearId) &&
          (!query.seasonId || courseSeason(course)?.id === query.seasonId),
      ),
    );

    const studentYear = student?.academicYearId;
    if ((query.sort ?? 'relevant') === 'relevant' && studentYear) {
      const ofStudentYear = (bundle: BundleRow) =>
        coursesOf(bundle).some((course) => courseYear(course)?.id === studentYear) ? 0 : 1;
      matching.sort((a, b) => ofStudentYear(a) - ofStudentYear(b));
    }

    const total = matching.length;
    const items = matching
      .slice((page - 1) * limit, page * limit)
      .map((bundle) => this.mapCard(bundle, now));
    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasMore: page * limit < total,
      },
      filters,
    };
  }

  async detail(user: TokenUser, id: string) {
    const now = new Date();
    const bundle = await this.prisma.bundle.findUnique({
      where: { id },
      include: BUNDLE_INCLUDE,
    });
    if (!bundle) throw new NotFoundException('الباقة غير موجودة');
    const student = await this.studentContext(user);

    const card = this.mapCard(bundle, now);
    const payment = await this.systemSettings.getPaymentSettings();
    const quote = await this.purchases.quote(bundle, student?.studentId ?? null, now);

    let owned = new Map<string, Date | null>();
    let myStatus: Record<string, unknown> | null = null;
    let purchaseBlock: string | null = null;
    if (student) {
      const [subscriptions, bundleSubscription, pending, lastRejected] =
        await Promise.all([
          this.prisma.studentSubscription.findMany({
            where: {
              studentId: student.studentId,
              courseId: { in: bundle.courses.map((item) => item.courseId) },
            },
            select: { courseId: true, expiresAt: true },
          }),
          this.prisma.bundleSubscription.findUnique({
            where: {
              studentId_bundleId: { studentId: student.studentId, bundleId: id },
            },
          }),
          this.prisma.bundleSubscriptionRequest.findFirst({
            where: { studentId: student.studentId, bundleId: id, status: 'PENDING' },
            select: { id: true, createdAt: true, finalAmount: true, receiptUrl: true },
          }),
          this.prisma.bundleSubscriptionRequest.findFirst({
            where: { studentId: student.studentId, bundleId: id, status: 'REJECTED' },
            orderBy: { reviewedAt: 'desc' },
            select: { id: true, adminNote: true, reviewedAt: true, createdAt: true },
          }),
        ]);
      owned = new Map(
        subscriptions
          .filter((s) => isSubscriptionActive(s, now))
          .map((s) => [s.courseId, s.expiresAt]),
      );
      myStatus = {
        subscription: bundleSubscription
          ? {
              id: bundleSubscription.id,
              source: bundleSubscription.source,
              finalPrice: toNumber(bundleSubscription.finalPrice),
              subscribedAt: bundleSubscription.createdAt,
              expiresAt: bundleSubscription.expiresAt,
              isActive: isSubscriptionActive(bundleSubscription, now),
            }
          : null,
        pendingRequest: pending
          ? { ...pending, finalAmount: toNumber(pending.finalAmount) }
          : null,
        // Shown until the student sends a new receipt.
        lastRejectedRequest:
          lastRejected && (!pending || pending.createdAt < lastRejected.createdAt)
            ? lastRejected
            : null,
      };
      purchaseBlock = await this.purchases.purchaseBlock(
        bundle,
        student.studentId,
        quote,
        now,
      );
    } else if (card.isExpired || quote.standard.lines.length === 0) {
      purchaseBlock = 'BUNDLE_NOT_AVAILABLE';
    }

    const ownedNames = bundle.courses
      .filter((item) => quote.ownedCourseIds.includes(item.courseId))
      .map((item) => ({
        id: item.course.id,
        name: item.course.name,
        price: toNumber(item.course.price),
      }));

    return {
      ...card,
      courses: bundle.courses.map((item) => ({
        ...this.mapCourse(item.course, now),
        isOwned: owned.has(item.courseId),
        ownedUntil: owned.get(item.courseId) ?? null,
      })),
      isAvailable: !card.isExpired && quote.standard.lines.length > 0,
      pricing: {
        originalPrice: quote.standard.originalPrice,
        discountPercentage: ratioToDiscountPercentage(quote.ratio),
        discountAmount: quote.standard.discountAmount,
        finalPrice: quote.standard.finalPrice,
        coursesCount: quote.standard.lines.length,
      },
      // The student's own price (null for guests).
      personalPricing: student
        ? {
            deductionEnabled: quote.deductionEnabled,
            ownedCourses: ownedNames,
            ownedCoursesDeduction: quote.ownedCoursesDeduction,
            originalPrice: quote.personal.originalPrice,
            discountPercentage: ratioToDiscountPercentage(quote.ratio),
            discountAmount: quote.personal.discountAmount,
            finalPrice: quote.personal.finalPrice,
            payableCoursesCount: quote.personal.lines.length,
            savedAmount: round2(quote.standard.finalPrice - quote.personal.finalPrice),
          }
        : null,
      myStatus,
      canPurchase: purchaseBlock === null,
      purchaseBlock,
      purchaseBlockMessage: purchaseBlock
        ? BUNDLE_PURCHASE_BLOCK_MESSAGES[purchaseBlock as keyof typeof BUNDLE_PURCHASE_BLOCK_MESSAGES] ?? null
        : null,
      payment,
    };
  }

  async mySubscriptions(user: TokenUser) {
    const student = await this.purchases.resolveStudent(user);
    const now = new Date();
    const subscriptions = await this.prisma.bundleSubscription.findMany({
      where: { studentId: student.id },
      include: { bundle: { include: BUNDLE_INCLUDE } },
      orderBy: { createdAt: 'desc' },
    });
    const courseIds = [
      ...new Set(subscriptions.flatMap((s) => s.bundle.courses.map((item) => item.courseId))),
    ];
    const courseSubscriptions = courseIds.length
      ? await this.prisma.studentSubscription.findMany({
          where: { studentId: student.id, courseId: { in: courseIds } },
          select: { courseId: true, expiresAt: true },
        })
      : [];
    const courseExpiry = new Map(courseSubscriptions.map((s) => [s.courseId, s]));

    const items = subscriptions.map((subscription) => {
      const isActive = isSubscriptionActive(subscription, now);
      return {
        ...this.mapCard(subscription.bundle, now),
        subscription: {
          id: subscription.id,
          source: subscription.source,
          originalPrice: toNumber(subscription.originalPrice),
          ownedCoursesDeduction: toNumber(subscription.ownedCoursesDeduction),
          discountAmount: round2(
            toNumber(subscription.bundleDiscountAmount) +
              toNumber(subscription.codeDiscountAmount),
          ),
          finalPrice: toNumber(subscription.finalPrice),
          subscribedAt: subscription.createdAt,
          expiresAt: subscription.expiresAt,
          isActive,
        },
        courses: subscription.bundle.courses.map((item) => {
          const own = courseExpiry.get(item.courseId);
          return {
            ...this.mapCourse(item.course, now),
            includedInPurchase: subscription.courseIds.includes(item.courseId),
            subscriptionExpiresAt: own?.expiresAt ?? null,
            isSubscribed: isSubscriptionActive(own, now) &&
              (!item.course.expiresAt || item.course.expiresAt.getTime() > now.getTime()),
          };
        }),
      };
    });
    return {
      active: items.filter((item) => item.subscription.isActive),
      expired: items.filter((item) => !item.subscription.isActive),
    };
  }
}
