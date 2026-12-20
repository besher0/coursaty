import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { $Enums, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { ApiCodeException } from '@/common/errors/api-code.exception';
import { FirebaseService } from '@/shared/firebase/firebase.service';
import { SystemSettingsService } from '@/modules/system-settings/services/system-settings.service';
import {
  BundleCourseLineInput,
  BundlePrice,
  BundleQuote,
  bundleBasePrice,
  bundlePriceRatio,
  isCourseSellable,
  isSubscriptionActive,
  priceBundleAtRatio,
  priceBundleToTotal,
  quoteBundle,
  splitRevenue,
  toNumber,
} from '@/modules/bundles/bundle-pricing';
import { claimCodeUse } from '../code-claim';
import {
  renewedSubscriptionExpiry,
  subscriptionExpiryFromCode,
} from '../subscription-expiry';

type TokenUser = { userId: string | number; type: string } | undefined;

/** Course fields a bundle purchase needs (price, shares, names for revenue). */
export const BUNDLE_PURCHASE_COURSE_SELECT = {
  id: true,
  name: true,
  imageUrl: true,
  price: true,
  isFree: true,
  status: true,
  expiresAt: true,
  teacherId: true,
  teacherPercentage: true,
  universityId: true,
  collegeId: true,
  teacher: { select: { id: true, name: true, isVisibleToStudents: true } },
  university: { select: { id: true, name: true } },
  college: { select: { id: true, name: true } },
} satisfies Prisma.CourseSelect;

export type BundlePurchaseCourse = Prisma.CourseGetPayload<{
  select: typeof BUNDLE_PURCHASE_COURSE_SELECT;
}>;

export const BUNDLE_PURCHASE_INCLUDE = {
  courses: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: { course: { select: BUNDLE_PURCHASE_COURSE_SELECT } },
  },
} satisfies Prisma.BundleInclude;

export type BundleForPurchase = Prisma.BundleGetPayload<{
  include: typeof BUNDLE_PURCHASE_INCLUDE;
}>;

/** Why a student cannot buy a bundle right now (null: they can). */
export type BundlePurchaseBlock =
  | 'BUNDLE_NOT_AVAILABLE'
  | 'ACTIVE_BUNDLE_SUBSCRIPTION_EXISTS'
  | 'ALL_BUNDLE_COURSES_OWNED'
  | 'BUNDLE_REQUEST_ALREADY_PENDING'
  | 'PAYMENT_QR_MISSING';

export const BUNDLE_PURCHASE_BLOCK_MESSAGES: Record<BundlePurchaseBlock, string> = {
  BUNDLE_NOT_AVAILABLE: 'الباقة غير متاحة للاشتراك حالياً',
  ACTIVE_BUNDLE_SUBSCRIPTION_EXISTS: 'أنت مشترك بهذه الباقة بالفعل',
  ALL_BUNDLE_COURSES_OWNED: 'أنت مشترك بكل كورسات هذه الباقة',
  BUNDLE_REQUEST_ALREADY_PENDING: 'يوجد طلب اشتراك معلق لهذه الباقة',
  PAYMENT_QR_MISSING: 'QR الدفع غير متوفر حاليًا',
};

const BLOCK_STATUS: Record<BundlePurchaseBlock, HttpStatus> = {
  BUNDLE_NOT_AVAILABLE: HttpStatus.FORBIDDEN,
  ACTIVE_BUNDLE_SUBSCRIPTION_EXISTS: HttpStatus.CONFLICT,
  ALL_BUNDLE_COURSES_OWNED: HttpStatus.CONFLICT,
  BUNDLE_REQUEST_ALREADY_PENDING: HttpStatus.CONFLICT,
  PAYMENT_QR_MISSING: HttpStatus.BAD_REQUEST,
};

export interface BundleCourseLineSnapshot {
  courseId: string;
  basePrice: number;
}

/**
 * Buying bundles: Sham Cash receipt requests (create, review) and bundle
 * codes. Both end in [grant], which subscribes the student to each course
 * like a normal purchase and writes one revenue line per course.
 */
@Injectable()
export class BundlePurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly systemSettings: SystemSettingsService,
    @Optional() private readonly firebase?: FirebaseService,
  ) {}

  private readonly requestInclude = {
    student: {
      select: {
        id: true,
        name: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityId: true,
            collegeId: true,
            departmentId: true,
            collegeYearId: true,
            universityNumber: true,
            university: { select: { id: true, name: true } },
            college: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } },
            collegeYear: {
              select: {
                id: true,
                academicYear: {
                  select: { id: true, yearName: true, yearNumber: true },
                },
              },
            },
          },
        },
      },
    },
    bundle: {
      select: {
        id: true,
        name: true,
        description: true,
        imageUrl: true,
        price: true,
        expiresAt: true,
        university: { select: { id: true, name: true } },
        college: { select: { id: true, name: true } },
      },
    },
    reviewedBy: { select: { id: true, name: true } },
  } satisfies Prisma.BundleSubscriptionRequestInclude;

  // ---------------------------------------------------------------- shared

  async deductionEnabled(): Promise<boolean> {
    const settings = await this.systemSettings.getSettings();
    return Boolean(settings.bundleOwnedCoursesDeduction);
  }

  async resolveStudent(user: TokenUser) {
    if (user?.type !== 'STUDENT') {
      throw new ForbiddenException('يجب تسجيل الدخول بحساب طالب');
    }
    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
      select: { userableId: true },
    });
    if (!dbUser) throw new NotFoundException('المستخدم غير موجود');
    const student = await this.prisma.student.findUnique({
      where: { id: dbUser.userableId },
      select: { id: true, name: true },
    });
    if (!student) throw new NotFoundException('الطالب غير موجود');
    return student;
  }

  loadBundle(bundleId: string) {
    return this.prisma.bundle.findUnique({
      where: { id: bundleId },
      include: BUNDLE_PURCHASE_INCLUDE,
    });
  }

  /** Every course of the bundle with its base price (free = 0). */
  allLines(bundle: BundleForPurchase): BundleCourseLineInput[] {
    return bundle.courses.map((item) => ({
      courseId: item.course.id,
      basePrice: bundleBasePrice(item.course),
    }));
  }

  /** Price after discount / sum of all the bundle's course prices. */
  ratioOf(bundle: BundleForPurchase): number {
    return bundlePriceRatio(
      bundle.price,
      this.allLines(bundle).map((line) => line.basePrice),
    );
  }

  /** The bundle's sellable courses with their current base price. */
  sellableLines(bundle: BundleForPurchase, now: Date): BundleCourseLineInput[] {
    return bundle.courses
      .filter((item) => isCourseSellable(item.course, now))
      .map((item) => ({
        courseId: item.course.id,
        basePrice: toNumber(item.course.price),
      }));
  }

  async activeCourseIds(
    studentId: string,
    courseIds: string[],
    now: Date,
  ): Promise<Set<string>> {
    if (!courseIds.length) return new Set();
    const rows = await this.prisma.studentSubscription.findMany({
      where: {
        studentId,
        courseId: { in: courseIds },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { courseId: true },
    });
    return new Set(rows.map((row) => row.courseId));
  }

  /** Price of [bundle] for [studentId] (null: a guest, nothing owned). */
  async quote(
    bundle: BundleForPurchase,
    studentId: string | null,
    now: Date,
    deductOwned?: boolean,
  ): Promise<BundleQuote & { deductionEnabled: boolean }> {
    const sellable = this.sellableLines(bundle, now);
    const deductionEnabled = deductOwned ?? (await this.deductionEnabled());
    const owned = studentId
      ? await this.activeCourseIds(
          studentId,
          bundle.courses.map((item) => item.courseId),
          now,
        )
      : new Set<string>();
    return {
      ...quoteBundle({
        allCourses: this.allLines(bundle),
        sellable,
        ownedCourseIds: owned,
        bundlePrice: bundle.price,
        deductOwnedCourses: deductionEnabled,
      }),
      deductionEnabled,
    };
  }

  /**
   * Why [studentId] cannot send a receipt for [bundle] now, or null.
   * [excludeRequestId] ignores one pending request (not used yet).
   */
  async purchaseBlock(
    bundle: BundleForPurchase,
    studentId: string,
    quote: BundleQuote,
    now: Date,
    options: { checkPaymentQr?: boolean } = {},
  ): Promise<BundlePurchaseBlock | null> {
    if (
      bundle.expiresAt.getTime() <= now.getTime() ||
      quote.standard.lines.length === 0
    ) {
      return 'BUNDLE_NOT_AVAILABLE';
    }
    const subscription = await this.prisma.bundleSubscription.findUnique({
      where: { studentId_bundleId: { studentId, bundleId: bundle.id } },
      select: { expiresAt: true },
    });
    if (isSubscriptionActive(subscription, now)) {
      return 'ACTIVE_BUNDLE_SUBSCRIPTION_EXISTS';
    }
    if (
      quote.ownedCourseIds.length >= quote.standard.lines.length ||
      quote.personal.lines.length === 0 ||
      quote.personal.finalPrice <= 0
    ) {
      return 'ALL_BUNDLE_COURSES_OWNED';
    }
    const pending = await this.prisma.bundleSubscriptionRequest.findFirst({
      where: { studentId, bundleId: bundle.id, status: 'PENDING' },
      select: { id: true },
    });
    if (pending) return 'BUNDLE_REQUEST_ALREADY_PENDING';
    if (options.checkPaymentQr !== false) {
      const qr = await this.systemSettings.getPaymentQrUrl();
      if (!qr) return 'PAYMENT_QR_MISSING';
    }
    return null;
  }

  private blockError(block: BundlePurchaseBlock) {
    return new ApiCodeException(
      BLOCK_STATUS[block],
      block,
      BUNDLE_PURCHASE_BLOCK_MESSAGES[block],
    );
  }

  // ----------------------------------------------------- receipt requests

  /** Checks done before the receipt file is stored (repeated on create). */
  async assertCanRequest(user: TokenUser, bundleId: string) {
    const student = await this.resolveStudent(user);
    const bundle = await this.loadBundle(bundleId);
    if (!bundle) throw new NotFoundException('الباقة غير موجودة');
    const now = new Date();
    const quote = await this.quote(bundle, student.id, now);
    const block = await this.purchaseBlock(bundle, student.id, quote, now);
    if (block) throw this.blockError(block);
    return { student, bundle, quote };
  }

  async createRequest(
    user: TokenUser,
    dto: {
      bundleId: string;
      receiptUrl: string;
      receiptFileName?: string | null;
      receiptMimeType?: string | null;
      receiptSizeBytes?: number | null;
      note?: string | null;
    },
  ) {
    const { student, bundle, quote } = await this.assertCanRequest(
      user,
      dto.bundleId,
    );
    this.assertReceiptUrlFromSecureUpload(dto.receiptUrl);

    // Snapshot of the price the student saw: approval uses it, never the
    // current course prices.
    const price = quote.personal;
    const courseLines: BundleCourseLineSnapshot[] = price.lines.map((line) => ({
      courseId: line.courseId,
      basePrice: line.basePrice,
    }));

    try {
      const request = await this.prisma.bundleSubscriptionRequest.create({
        data: {
          studentId: student.id,
          bundleId: bundle.id,
          receiptUrl: dto.receiptUrl,
          receiptFileName: dto.receiptFileName ?? null,
          receiptMimeType: dto.receiptMimeType ?? null,
          receiptSizeBytes: dto.receiptSizeBytes ?? null,
          originalPrice: price.originalPrice,
          ownedCoursesDeduction: quote.ownedCoursesDeduction,
          discountPercentage: price.discountPercentage,
          discountAmount: price.discountAmount,
          finalAmount: price.finalPrice,
          courseLines: courseLines as unknown as Prisma.InputJsonValue,
          note: dto.note ?? null,
        },
        include: this.requestInclude,
      });
      const [mapped] = await this.mapRequests([request]);
      return mapped;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw this.blockError('BUNDLE_REQUEST_ALREADY_PENDING');
      }
      throw error;
    }
  }

  async listMyRequests(user: TokenUser, status?: $Enums.SubscriptionRequestStatus) {
    const student = await this.resolveStudent(user);
    const requests = await this.prisma.bundleSubscriptionRequest.findMany({
      where: { studentId: student.id, status },
      include: this.requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return this.mapRequests(requests);
  }

  async listRequests(query: {
    status?: $Enums.SubscriptionRequestStatus;
    studentId?: string;
    bundleId?: string;
  }) {
    const requests = await this.prisma.bundleSubscriptionRequest.findMany({
      where: {
        status: query.status,
        studentId: query.studentId,
        bundleId: query.bundleId,
      },
      include: this.requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return this.mapRequests(requests);
  }

  async getRequest(id: string) {
    const request = await this.prisma.bundleSubscriptionRequest.findUnique({
      where: { id },
      include: this.requestInclude,
    });
    if (!request) throw new NotFoundException('طلب الاشتراك غير موجود');
    const [mapped] = await this.mapRequests([request]);
    return mapped;
  }

  async approveRequest(id: string, user: TokenUser, adminNote?: string | null) {
    const adminId = await this.adminIdOf(user);
    const now = new Date();
    const request = await this.prisma.bundleSubscriptionRequest.findUnique({
      where: { id },
      include: {
        student: { select: { id: true, name: true } },
        bundle: { select: { id: true, name: true } },
      },
    });
    if (!request) throw new NotFoundException('طلب الاشتراك غير موجود');
    if (request.status !== 'PENDING') {
      throw new BadRequestException('تمت مراجعة هذا الطلب مسبقا');
    }

    const snapshot = this.readCourseLines(request.courseLines);
    if (!snapshot.length) {
      throw new BadRequestException('الطلب لا يحتوي كورسات');
    }
    const courses = await this.prisma.course.findMany({
      where: { id: { in: snapshot.map((line) => line.courseId) } },
      select: BUNDLE_PURCHASE_COURSE_SELECT,
    });
    const byId = new Map(courses.map((course) => [course.id, course]));
    const unavailable = snapshot
      .map((line) => byId.get(line.courseId))
      .filter((course) => !course || !isCourseSellable(course, now));
    if (unavailable.length) {
      const names = unavailable
        .map((course) => course?.name ?? 'كورس محذوف')
        .join('، ');
      throw new ApiCodeException(
        HttpStatus.CONFLICT,
        'BUNDLE_COURSE_UNAVAILABLE',
        `لم يعد متاحاً الاشتراك في: ${names}. ارفض الطلب وأبلغ الطالب`,
      );
    }

    // The amount the student was shown and paid, split over the courses.
    const price = priceBundleToTotal(snapshot, toNumber(request.finalAmount));
    const result = await this.prisma.$transaction(async (tx) => {
      const marked = await tx.bundleSubscriptionRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          adminNote: adminNote ?? null,
          reviewedById: adminId,
          reviewedAt: now,
        },
      });
      if (marked.count === 0) {
        throw new BadRequestException('تمت مراجعة هذا الطلب مسبقا');
      }
      const subscription = await this.grant(tx, {
        studentId: request.studentId,
        studentName: request.student.name,
        bundle: request.bundle,
        price,
        courses: byId,
        source: 'RECEIPT',
        requestId: request.id,
        ownedCoursesDeduction: toNumber(request.ownedCoursesDeduction),
        now,
      });
      const reviewed = await tx.bundleSubscriptionRequest.findUnique({
        where: { id },
        include: this.requestInclude,
      });
      return { reviewed, subscription };
    });

    await this.sendReviewedPush(
      request.studentId,
      request.bundleId,
      request.id,
      'APPROVED',
      adminNote ?? null,
    );
    const [mapped] = result.reviewed
      ? await this.mapRequests([result.reviewed])
      : [null];
    return { request: mapped, bundleSubscription: result.subscription };
  }

  async rejectRequest(id: string, user: TokenUser, adminNote: string) {
    const adminId = await this.adminIdOf(user);
    const reason = adminNote?.trim();
    if (!reason) throw new BadRequestException('سبب الرفض مطلوب');
    const request = await this.prisma.bundleSubscriptionRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('طلب الاشتراك غير موجود');
    const marked = await this.prisma.bundleSubscriptionRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        adminNote: reason,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
    });
    if (marked.count === 0) {
      throw new BadRequestException('تمت مراجعة هذا الطلب مسبقا');
    }
    await this.sendReviewedPush(
      request.studentId,
      request.bundleId,
      request.id,
      'REJECTED',
      reason,
    );
    return this.getRequest(id);
  }

  // ------------------------------------------------------------- codes

  /**
   * Redeems a bundle code (already checked by the code flow: active, not
   * used up, not expired, allowed university number). A code was sold at
   * the bundle's full price, so every sellable course is subscribed (owned
   * ones are renewed) and shares the revenue.
   */
  async redeemBundleCode(params: {
    code: {
      id: string;
      usageLimit: number | null;
      validForDays: number | null;
      validUntil: Date | null;
    };
    group: { id: string; bundleId: string | null; discountPercentage: Prisma.Decimal | number };
    studentId: string;
    studentName: string;
    now: Date;
  }) {
    const { code, group, studentId, studentName, now } = params;
    const bundle = group.bundleId ? await this.loadBundle(group.bundleId) : null;
    if (!bundle) throw new BadRequestException('الكود غير صالح');

    const sellable = this.sellableLines(bundle, now);
    if (!sellable.length) {
      throw new ApiCodeException(
        HttpStatus.FORBIDDEN,
        'BUNDLE_NOT_AVAILABLE',
        'كورسات هذه الباقة غير متاحة حالياً',
      );
    }
    const price = priceBundleAtRatio(
      sellable,
      this.ratioOf(bundle),
      group.discountPercentage,
    );
    const courses = new Map(bundle.courses.map((item) => [item.course.id, item.course]));

    let subscription: Awaited<ReturnType<BundlePurchaseService['grant']>>;
    try {
      subscription = await this.prisma.$transaction(async (tx) => {
        await claimCodeUse(tx, code, studentId, now);
        return this.grant(tx, {
          studentId,
          studentName,
          bundle,
          price,
          courses,
          source: 'CODE',
          code,
          codeGroupId: group.id,
          ownedCoursesDeduction: 0,
          now,
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const already = await this.prisma.codeRedemption.findUnique({
          where: { codeId_studentId: { codeId: code.id, studentId } },
          select: { id: true },
        });
        if (already) {
          throw new ApiCodeException(
            HttpStatus.CONFLICT,
            'CODE_ALREADY_REDEEMED',
            'الكود مفعل مسبقا',
          );
        }
      }
      throw error;
    }

    return {
      // Older apps open this course after a code; newer ones read bundleId.
      courseId: price.lines[0].courseId,
      bundleId: bundle.id,
      bundleName: bundle.name,
      courseIds: price.lines.map((line) => line.courseId),
      bundleSubscription: subscription,
    };
  }

  // ------------------------------------------------------------- grant

  /**
   * Subscribes the student to every line's course (renewing an existing
   * subscription like a course purchase would), writes one revenue line per
   * course, and records the bundle purchase.
   */
  private async grant(
    tx: Prisma.TransactionClient,
    p: {
      studentId: string;
      studentName: string;
      bundle: { id: string; name: string };
      price: BundlePrice;
      courses: Map<string, BundlePurchaseCourse>;
      source: $Enums.BundlePurchaseSource;
      code?: { id: string; validForDays: number | null; validUntil: Date | null };
      codeGroupId?: string;
      requestId?: string;
      ownedCoursesDeduction: number;
      now: Date;
    },
  ) {
    const saleId = randomUUID();
    const expiries: Array<Date | null> = [];

    for (const line of p.price.lines) {
      const course = p.courses.get(line.courseId);
      if (!course) throw new BadRequestException('الكورس غير موجود');
      const existing = await tx.studentSubscription.findUnique({
        where: {
          studentId_courseId: { studentId: p.studentId, courseId: course.id },
        },
        select: { expiresAt: true },
      });
      const purchased =
        p.source === 'CODE' && p.code
          ? subscriptionExpiryFromCode(
              p.now,
              p.code.validForDays,
              p.code.validUntil,
              course.expiresAt,
            )
          : course.expiresAt ?? null;
      const expiresAt = renewedSubscriptionExpiry(
        existing?.expiresAt,
        purchased,
        course.expiresAt ?? null,
      );
      expiries.push(expiresAt);

      const pricing = {
        basePrice: line.basePrice,
        courseDiscountAmount: line.discountAmount,
        codeDiscountAmount: line.codeDiscountAmount,
        finalPrice: line.finalPrice,
        expiresAt,
      };
      await tx.studentSubscription.upsert({
        where: {
          studentId_courseId: { studentId: p.studentId, courseId: course.id },
        },
        create: { studentId: p.studentId, courseId: course.id, ...pricing },
        update: { ...pricing, createdAt: p.now },
      });

      const shares = splitRevenue(line.finalPrice, course.teacherPercentage);
      await tx.revenueTransaction.create({
        data: {
          type: existing ? 'RENEWAL' : 'INITIAL',
          studentId: p.studentId,
          studentName: p.studentName,
          courseId: course.id,
          courseName: course.name,
          teacherId: course.teacherId,
          teacherName: course.teacher?.name ?? '',
          universityId: course.universityId,
          universityName: course.university?.name ?? null,
          collegeId: course.collegeId,
          collegeName: course.college?.name ?? null,
          codeId: p.code?.id ?? null,
          codeGroupId: p.codeGroupId ?? null,
          purchasedAt: p.now,
          currency: 'SYP',
          coursePrice: line.basePrice,
          courseDiscountPercentage: p.price.discountPercentage,
          courseDiscountAmount: line.discountAmount,
          codeDiscountPercentage: p.price.codeDiscountPercentage,
          codeDiscountAmount: line.codeDiscountAmount,
          finalPrice: line.finalPrice,
          teacherPercentage: shares.teacherPercentage,
          teacherRevenue: shares.teacherRevenue,
          platformRevenue: shares.platformRevenue,
          bundleId: p.bundle.id,
          bundleName: p.bundle.name,
          bundleSaleId: saleId,
        },
      });
    }

    const courseIds = p.price.lines.map((line) => line.courseId);
    await tx.studentCourseInterest.deleteMany({
      where: { studentId: p.studentId, courseId: { in: courseIds } },
    });

    // The bundle stays "active" while its longest course subscription does.
    const bundleExpiresAt = expiries.some((date) => date === null)
      ? null
      : new Date(Math.max(...expiries.map((date) => date!.getTime())));
    const data = {
      source: p.source,
      originalPrice: p.price.originalPrice,
      ownedCoursesDeduction: p.ownedCoursesDeduction,
      bundleDiscountPercentage: p.price.discountPercentage,
      bundleDiscountAmount: p.price.discountAmount,
      codeDiscountPercentage: p.price.codeDiscountPercentage,
      codeDiscountAmount: p.price.codeDiscountAmount,
      finalPrice: p.price.finalPrice,
      courseIds,
      codeId: p.code?.id ?? null,
      requestId: p.requestId ?? null,
      lastSaleId: saleId,
      expiresAt: bundleExpiresAt,
    };
    return tx.bundleSubscription.upsert({
      where: {
        studentId_bundleId: { studentId: p.studentId, bundleId: p.bundle.id },
      },
      create: { studentId: p.studentId, bundleId: p.bundle.id, ...data },
      update: { ...data, createdAt: p.now },
    });
  }

  // ----------------------------------------------------------- helpers

  private readCourseLines(value: Prisma.JsonValue): BundleCourseLineSnapshot[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((item: any) => ({
        courseId: String(item?.courseId ?? ''),
        basePrice: toNumber(item?.basePrice),
      }))
      .filter((line) => line.courseId);
  }

  private async mapRequests(
    requests: Prisma.BundleSubscriptionRequestGetPayload<{
      include: BundlePurchaseService['requestInclude'];
    }>[],
  ) {
    const courseIds = new Set<string>();
    for (const request of requests) {
      for (const line of this.readCourseLines(request.courseLines)) {
        courseIds.add(line.courseId);
      }
    }
    const courses = courseIds.size
      ? await this.prisma.course.findMany({
          where: { id: { in: [...courseIds] } },
          select: {
            id: true,
            name: true,
            imageUrl: true,
            teacher: { select: { id: true, name: true } },
          },
        })
      : [];
    const byId = new Map(courses.map((course) => [course.id, course]));
    return requests.map((request) => {
      const lines = this.readCourseLines(request.courseLines);
      const price = priceBundleToTotal(lines, toNumber(request.finalAmount));
      return this.mapRequest(request, price, byId);
    });
  }

  private mapRequest(
    request: Prisma.BundleSubscriptionRequestGetPayload<{
      include: BundlePurchaseService['requestInclude'];
    }>,
    price?: BundlePrice,
    courses?: Map<string, { id: string; name: string; imageUrl: string | null; teacher: { id: string; name: string } | null }>,
  ) {
    const lines = price?.lines ?? [];
    const enrollment = request.student?.enrollments?.[0] ?? null;
    const { courseLines, ...rest } = request;
    return {
      ...rest,
      type: 'BUNDLE' as const,
      student: request.student
        ? {
            id: request.student.id,
            name: request.student.name,
            universityId: enrollment?.universityId ?? null,
            collegeId: enrollment?.collegeId ?? null,
            departmentId: enrollment?.departmentId ?? null,
            collegeYearId: enrollment?.collegeYearId ?? null,
            universityNumber: enrollment?.universityNumber ?? null,
            university: enrollment?.university ?? null,
            college: enrollment?.college ?? null,
            department: enrollment?.department ?? null,
            collegeYear: enrollment?.collegeYear ?? null,
          }
        : null,
      courses: lines.map((line) => {
        const course = courses?.get(line.courseId);
        return {
          id: line.courseId,
          name: course?.name ?? null,
          imageUrl: course?.imageUrl ?? null,
          teacher: course?.teacher ?? null,
          basePrice: line.basePrice,
          discountAmount: line.discountAmount,
          finalPrice: line.finalPrice,
        };
      }),
      coursesCount: lines.length || this.readCourseLines(courseLines).length,
    };
  }

  private assertReceiptUrlFromSecureUpload(receiptUrl: string) {
    let pathname: string;
    try {
      pathname = new URL(receiptUrl).pathname;
    } catch {
      throw new BadRequestException('رابط إثبات الدفع غير صالح');
    }
    if (!pathname.includes('/uploads/subscription-receipts/')) {
      throw new BadRequestException('يجب رفع إثبات الدفع عبر رفع الفواتير المخصص');
    }
  }

  private async adminIdOf(user: TokenUser) {
    if (!user || user.type !== 'ADMIN') {
      throw new ForbiddenException('صلاحية مدير مطلوبة');
    }
    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
      select: { userableId: true, userableType: true },
    });
    if (!dbUser || dbUser.userableType !== 'ADMIN') {
      throw new BadRequestException('المدير غير موجود');
    }
    return dbUser.userableId;
  }

  private async sendReviewedPush(
    studentId: string,
    bundleId: string,
    requestId: string,
    status: 'APPROVED' | 'REJECTED',
    adminNote: string | null,
  ) {
    if (!this.firebase) return;
    try {
      const user = await this.prisma.user.findFirst({
        where: {
          userableType: 'STUDENT',
          userableId: studentId,
          fcmToken: { not: null },
        },
        select: { fcmToken: true },
      });
      if (!user?.fcmToken) return;
      const approved = status === 'APPROVED';
      await this.firebase.sendPush(
        user.fcmToken,
        approved ? 'تم قبول طلب اشتراك الباقة' : 'تم رفض طلب اشتراك الباقة',
        approved
          ? 'تم قبول الإيصال وتفعيل كورسات الباقة'
          : adminNote || 'تم رفض الإيصال',
        {
          type: 'BUNDLE_REQUEST_REVIEWED',
          bundleId,
          requestId,
          status,
          adminNote: adminNote ?? '',
        },
      );
    } catch {
      // A failed push never undoes the review.
    }
  }
}
