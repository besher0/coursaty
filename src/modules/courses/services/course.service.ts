import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "@/prisma/prisma.service";
import { Prisma } from "@prisma/client";
import { CreateCourseDto } from "../dtos/create-course.dto";
import { BunnyService } from "../../../shared/bunny/bunny.service";
import { UpdateCourseDto } from "../dtos/update-course.dto";
import { DomainException } from "@/common/errors/domain.exception";
import { randomUUID } from "crypto";
import * as path from "path";
import { InitTusVideoUploadDto } from "../../lectures/dtos/init-tus-video-upload.dto";
import { CompleteTusVideoUploadDto } from "../../lectures/dtos/complete-tus-video-upload.dto";
import { RefreshTusVideoUploadDto } from "../../lectures/dtos/refresh-tus-video-upload.dto";
import { RevenueService } from "@/modules/revenues/services/revenue.service";
import { RevenuePeriodQueryDto } from "@/modules/revenues/dtos";
import { SystemSettingsService } from "@/modules/system-settings/services/system-settings.service";
import { assertBunnyVideoWritableBy } from "@/shared/bunny/bunny-video-ownership";

@Injectable()
export class CourseService {
  private static readonly BUNNY_VIDEO_GUID_PATTERN =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

  constructor(
    private readonly prisma: PrismaService,
    private readonly bunny: BunnyService,
    private readonly revenueService: RevenueService,
    private readonly systemSettingsService: SystemSettingsService,
  ) {}

  private roundMoney(value: number) {
    return Number(value.toFixed(2));
  }

  private getCourseDiscountedPrice(
    basePrice: number,
    discountPercentage: number,
  ) {
    return this.roundMoney(
      Math.max(0, basePrice - (basePrice * discountPercentage) / 100),
    );
  }

  async getCourseCategories() {
    const categories = await this.prisma.courseCategory.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });

    return {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        sortOrder: c.sortOrder,
        requiresAcademicLinks: c.requiresAcademicLinks,
        isProgram: c.isProgram,
      })),
    };
  }

  async createCourseCategory(
    name: string,
    isProgram?: boolean,
    sortOrder?: number,
  ) {
    let resolvedSortOrder = sortOrder;
    if (resolvedSortOrder === undefined) {
      const maxSortOrderResult = await this.prisma.courseCategory.aggregate({
        _max: { sortOrder: true },
      });
      resolvedSortOrder = (maxSortOrderResult._max.sortOrder ?? 0) + 1;
    }

    return this.prisma.courseCategory.create({
      data: {
        name,
        isProgram,
        sortOrder: resolvedSortOrder,
        // Keep current business rule and existing data behavior.
        requiresAcademicLinks: true,
      },
    });
  }

  async updateCourseCategory(
    id: string,
    name?: string,
    isProgram?: boolean,
    sortOrder?: number,
  ) {
    return this.prisma.courseCategory.update({
      where: { id },
      data: { name, isProgram, sortOrder },
    });
  }

  async deleteCourseCategory(id: string) {
    return this.prisma.courseCategory.delete({
      where: { id },
    });
  }

  async createCourse(
    dto: CreateCourseDto,
    user?: { userId: string | number; type: string },
  ) {
    if (!dto.categoryId) {
      throw new BadRequestException("حقل categoryId مطلوب");
    }

    if (dto.collegeYearId !== undefined || dto.seasonId !== undefined) {
      throw new DomainException();
    }

    if (
      dto.subjectId &&
      (dto.universityId !== undefined ||
        dto.collegeId !== undefined ||
        dto.departmentId !== undefined)
    ) {
      throw new DomainException();
    }

    let teacherId: string;
    if (user?.type === "TEACHER") {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: String(user.userId) },
      });
      if (!dbUser) throw new BadRequestException("المستخدم غير موجود");
      teacherId = dbUser.userableId;
    } else {
      if (!dto.teacherId)
        throw new BadRequestException("حقل teacherId مطلوب للمدير");
      teacherId = await this.resolveTeacherIdForAdmin(String(dto.teacherId));
    }

    const category = await this.prisma.courseCategory.findUnique({
      where: { id: String(dto.categoryId) },
    });
    if (!category) throw new BadRequestException("فئة الكورس غير موجودة");

    if (category.requiresAcademicLinks && !dto.subjectId) {
      throw new BadRequestException("حقل subjectId مطلوب لهذه الفئة");
    }

    let universityId: string | null = null;
    let collegeId: string | null = null;
    let departmentId: string | null = null;
    let collegeYearId: string | null = null;
    let seasonId: string | null = null;

    if (dto.subjectId) {
      const subject = await this.prisma.subject.findUnique({
        where: { id: String(dto.subjectId) },
        include: { college: true },
      });

      if (!subject) throw new BadRequestException("المادة غير موجودة");
      if (!subject.isProgram && (!subject.collegeYearId || !subject.seasonId)) {
        throw new BadRequestException("الهوية الأكاديمية للمادة غير مكتملة");
      }

      const permission = await this.prisma.teacherSubjectPermission.findUnique({
        where: {
          teacherId_subjectId: {
            teacherId,
            subjectId: String(dto.subjectId),
          },
        },
      });

      if (!permission) {
        throw new ForbiddenException(
          "لا توجد صلاحية لهذا المدرس على المادة/البرنامج",
        );
      }

      collegeId = subject.collegeId;
      universityId = subject.college.universityId;
      collegeYearId = subject.isProgram
        ? null
        : (subject.collegeYearId ?? null);
      seasonId = subject.isProgram ? null : (subject.seasonId ?? null);
      departmentId = subject.isProgram ? null : (subject.departmentId ?? null);
    } else {
      if (!dto.universityId || !dto.collegeId) {
        throw new BadRequestException("حقلا universityId و collegeId مطلوبان");
      }

      await this.ensureTeacherAffiliation(
        teacherId,
        dto.universityId,
        dto.collegeId,
        dto.departmentId,
      );

      universityId = String(dto.universityId);
      collegeId = String(dto.collegeId);
      departmentId = dto.departmentId ? String(dto.departmentId) : null;
    }

    const courseDiscountPercentage = this.resolveCourseDiscountPercentage(
      dto.price,
      this.getDiscountedPriceInput(dto),
    );

    return this.prisma.course.create({
      data: {
        name: dto.name,
        description: dto.description,
        imageUrl: dto.imageUrl,
        price: dto.price,
        courseDiscountPercentage,
        duration: 0,
        isFree: dto.isFree,
        isCompleted: dto.isCompleted ?? false,
        isPriceVisible: dto.isPriceVisible ?? true,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        teacherId,
        subjectId: dto.subjectId ? String(dto.subjectId) : null,
        collegeYearId,
        seasonId,
        universityId,
        collegeId,
        departmentId,
        categoryId: String(dto.categoryId),
        introVideoUrl: dto.introVideoUrl,
        discussionGroupUrl: dto.discussionGroupUrl,
        telegramUrl: dto.telegramUrl ?? null,
        isDiscussionGroupPublic: dto.isDiscussionGroupPublic ?? false,
        status: "PENDING",
        teacherPercentage: 0,
      },
    });
  }

  private async resolveTeacherIdForAdmin(inputTeacherId: string) {
    const directTeacher = await this.prisma.teacher.findUnique({
      where: { id: inputTeacherId },
      select: { id: true },
    });
    if (directTeacher) return directTeacher.id;

    const user = await this.prisma.user.findUnique({
      where: { id: inputTeacherId },
      select: { userableId: true, userableType: true },
    });

    if (user?.userableType === "TEACHER") {
      const mappedTeacher = await this.prisma.teacher.findUnique({
        where: { id: user.userableId },
        select: { id: true },
      });
      if (mappedTeacher) return mappedTeacher.id;
    }

    throw new BadRequestException(
      "teacherId غير صالح. استخدم Teacher.id أو User.id من نوع TEACHER",
    );
  }

  private async getAdminIdFromUser(user?: {
    userId: string | number;
    type: string;
  }) {
    if (!user || user.type !== "ADMIN")
      throw new ForbiddenException("صلاحية مدير مطلوبة");
    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
    });
    if (!dbUser) throw new BadRequestException("المستخدم غير موجود");
    return dbUser.userableId;
  }

  async approveCourse(
    id: string,
    teacherPercentage: number,
    user?: { userId: string | number; type: string },
  ) {
    const adminId = await this.getAdminIdFromUser(user);

    if (
      Number.isNaN(teacherPercentage) ||
      teacherPercentage < 0 ||
      teacherPercentage > 100
    ) {
      throw new BadRequestException("نسبة المدرس يجب أن تكون بين 0 و 100");
    }

    return this.prisma.course.update({
      where: { id: String(id) },
      data: {
        status: "APPROVED",
        teacherPercentage: teacherPercentage as any,
        approvedById: adminId,
        approvedAt: new Date(),
      },
    });
  }

  async rejectCourse(
    id: string,
    user?: { userId: string | number; type: string },
  ) {
    const adminId = await this.getAdminIdFromUser(user);
    return this.prisma.course.update({
      where: { id: String(id) },
      data: {
        status: "REJECTED",
        teacherPercentage: 0,
        approvedById: adminId,
        approvedAt: new Date(),
      },
    });
  }

  async updateCourse(
    id: string,
    dto: UpdateCourseDto,
    user?: { userId: string | number; type: string },
  ) {
    const raw = dto as Record<string, unknown>;
    if (
      raw.subjectId !== undefined ||
      raw.collegeYearId !== undefined ||
      raw.seasonId !== undefined ||
      raw.collegeId !== undefined ||
      raw.universityId !== undefined ||
      raw.status !== undefined ||
      (raw.teacherPercentage !== undefined && user?.type !== "ADMIN") ||
      raw.approvedById !== undefined ||
      raw.approvedAt !== undefined ||
      raw.departmentId !== undefined
    ) {
      throw new DomainException();
    }

    await this.assertCourseOwnership(user, id);
    const data: any = {};
    const discountedPriceInput = this.getDiscountedPriceInput(dto);
    const needsCurrentPrice =
      discountedPriceInput !== undefined && dto.price === undefined;
    const currentPricing = needsCurrentPrice
      ? await this.prisma.course.findUnique({
          where: { id: String(id) },
          select: { price: true },
        })
      : null;
    if (needsCurrentPrice && !currentPricing)
      throw new NotFoundException("الكورس غير موجود");
    const resolvedPrice =
      dto.price !== undefined ? dto.price : Number(currentPricing?.price ?? 0);

    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.imageUrl !== undefined) data.imageUrl = dto.imageUrl;
    if (dto.price !== undefined) data.price = dto.price as any;
    if (discountedPriceInput !== undefined) {
      data.courseDiscountPercentage = this.resolveCourseDiscountPercentage(
        resolvedPrice,
        discountedPriceInput,
      ) as any;
    }
    // Only admins reach here with it. Every subscription stores the share it
    // was sold with, so past revenue and teacher balances do not change.
    if (dto.teacherPercentage !== undefined)
      data.teacherPercentage = dto.teacherPercentage as any;
    if (dto.isFree !== undefined) data.isFree = dto.isFree;
    if (dto.isCompleted !== undefined) data.isCompleted = dto.isCompleted;
    if (dto.isPriceVisible !== undefined)
      data.isPriceVisible = dto.isPriceVisible;
    if (dto.expiresAt !== undefined)
      data.expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (dto.introVideoUrl !== undefined) data.introVideoUrl = dto.introVideoUrl;
    if (dto.discussionGroupUrl !== undefined)
      data.discussionGroupUrl = dto.discussionGroupUrl;
    if (dto.telegramUrl !== undefined) data.telegramUrl = dto.telegramUrl;
    if (dto.isDiscussionGroupPublic !== undefined)
      data.isDiscussionGroupPublic = dto.isDiscussionGroupPublic;
    if (dto.categoryId !== undefined) {
      if (!dto.categoryId)
        throw new BadRequestException("لا يمكن أن يكون categoryId فارغا");
      const category = await this.prisma.courseCategory.findUnique({
        where: { id: String(dto.categoryId) },
      });
      if (!category) throw new BadRequestException("فئة الكورس غير موجودة");
      data.categoryId = String(dto.categoryId);
    }

    await this.prisma.$transaction(async (tx) => {
      const currentCourse = data.expiresAt
        ? await tx.course.findUnique({
            where: { id: String(id) },
            select: { expiresAt: true },
          })
        : null;
      await tx.course.update({ where: { id: String(id) }, data });

      const isCourseExpiryShortened =
        data.expiresAt &&
        (!currentCourse?.expiresAt ||
          data.expiresAt.getTime() < currentCourse.expiresAt.getTime());

      if (isCourseExpiryShortened) {
        await tx.studentSubscription.updateMany({
          where: {
            courseId: String(id),
            OR: [{ expiresAt: null }, { expiresAt: { gt: data.expiresAt } }],
          },
          data: { expiresAt: data.expiresAt },
        });
      }
    });
    return this.getCourseDetails(String(id), user);
  }

  async deleteCourse(
    id: string,
    user?: { userId: string | number; type: string },
  ) {
    const courseId = String(id);
    await this.assertCourseOwnership(user, courseId);

    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true },
    });
    if (!course) throw new NotFoundException("الكورس غير موجود");

    return this.prisma.$transaction(async (tx) => {
      const lectures = await tx.lecture.findMany({
        where: { courseId },
        select: { id: true },
      });
      const lectureIds = lectures.map((lecture) => lecture.id);

      const videos = lectureIds.length
        ? await tx.video.findMany({
            where: { lectureId: { in: lectureIds } },
            select: { id: true },
          })
        : [];
      const videoIds = videos.map((video) => video.id);

      const questions = lectureIds.length
        ? await tx.question.findMany({
            where: { lectureId: { in: lectureIds } },
            select: { id: true },
          })
        : [];
      const questionIds = questions.map((question) => question.id);

      const codeGroups = await tx.codeGroup.findMany({
        where: { courseId },
        select: { id: true },
      });
      const codeGroupIds = codeGroups.map((group) => group.id);

      if (videoIds.length) {
        await tx.videoInteraction.deleteMany({
          where: { videoId: { in: videoIds } },
        });
        await tx.videoSegment.deleteMany({
          where: { videoId: { in: videoIds } },
        });
        await tx.video.deleteMany({ where: { id: { in: videoIds } } });
      }

      if (questionIds.length) {
        await tx.questionOption.deleteMany({
          where: { questionId: { in: questionIds } },
        });
        await tx.question.deleteMany({ where: { id: { in: questionIds } } });
      }

      if (lectureIds.length) {
        await tx.lectureFile.deleteMany({
          where: { lectureId: { in: lectureIds } },
        });
        await tx.lecture.deleteMany({ where: { id: { in: lectureIds } } });
      }

      if (codeGroupIds.length) {
        await tx.code.deleteMany({
          where: { codeGroupId: { in: codeGroupIds } },
        });
        await tx.codeGroup.deleteMany({ where: { id: { in: codeGroupIds } } });
      }

      await tx.studentSubscription.deleteMany({ where: { courseId } });
      await tx.studentCourseInterest.deleteMany({ where: { courseId } });
      await tx.courseRating.deleteMany({ where: { courseId } });

      return tx.course.delete({ where: { id: courseId } });
    });
  }

  async getCourseWithCounts(
    id: string,
    user?: { userId: string | number; type: string },
  ) {
    const course = await this.prisma.course.findUnique({
      where: { id: String(id) },
      include: {
        _count: { select: { subscriptions: true } },
        lectures: {
          include: {
            _count: { select: { videos: true, files: true } },
          },
        },
        codeGroups: true,
        teacher: {
          select: {
            id: true,
            isVisibleToStudents: true,
          },
        },
      },
    });

    if (!course) throw new NotFoundException("الكورس غير موجود");
    await this.assertCourseVisibleToRequester(course, user);
    const totalVideos = course.lectures.reduce(
      (acc, lec) => acc + (lec._count?.videos ?? 0),
      0,
    );
    const totalFiles = course.lectures.reduce(
      (acc, lec) => acc + (lec._count?.files ?? 0),
      0,
    );
    const duration = await this.getCourseDurationFromVideos(course.id);
    const { teacher: _visibilityTeacher, ...courseData } = course;

    return {
      ...courseData,
      duration,
      subscribersCount: course._count.subscriptions,
      videosCount: totalVideos,
      filesCount: totalFiles,
    };
  }

  async getCourseDetails(
    id: string,
    user?: { userId: string | number; type: string },
    _deviceId?: string,
  ) {
    const course = await this.prisma.course.findUnique({
      where: { id: String(id) },
      include: {
        teacher: true,
        collegeYear: { include: { academicYear: true } },
        season: true,
        _count: { select: { subscriptions: true, lectures: true } },
        lectures: {
          include: {
            _count: { select: { videos: true, files: true, questions: true } },
          },
          orderBy: { sortOrder: "asc" },
        },
        codeGroups: { select: { discountPercentage: true } },
      },
    });

    if (!course) throw new NotFoundException("الكورس غير موجود");
    await this.assertCourseVisibleToRequester(course, user);

    const courseDuration = await this.getCourseDurationFromVideos(course.id);
    const lectureDurations = await this.getLectureDurationsMap(
      course.lectures.map((lec) => lec.id),
    );
    const isOwnerOrAdmin = await this.isCourseOwnerOrAdmin(user, course.id);
    const isSubscribed = await this.hasStudentSubscription(user, course.id);
    const nowTs = Date.now();
    const isExpired = !!course.expiresAt && course.expiresAt.getTime() <= nowTs;
    const hasAccess =
      course.isFree || isOwnerOrAdmin || (isSubscribed && !isExpired);
    // A receipt the student sent and the admin has not reviewed yet: the app
    // shows «طلبك قيد المعالجة» instead of the subscribe button.
    const pendingRequest = hasAccess
      ? null
      : await this.findPendingSubscriptionRequest(user, course.id);
    // A subscribers-only group: its link only for those who have the course
    // (the app still shows the group, and offers to subscribe).
    const groupLinkVisible =
      course.isDiscussionGroupPublic === true || hasAccess;
    const hasDiscussionGroup = Boolean(
      course.telegramUrl?.trim() || course.discussionGroupUrl?.trim(),
    );
    const expiresInSeconds = course.expiresAt
      ? Math.max(0, Math.floor((course.expiresAt.getTime() - nowTs) / 1000))
      : null;
    const expiresInDays =
      expiresInSeconds === null
        ? null
        : Number((expiresInSeconds / 86400).toFixed(2));

    const basePrice = Number(course.price);
    const courseDiscountPct = Number(course.courseDiscountPercentage ?? 0);
    const priceAfterCourseDiscount = Number.isNaN(basePrice)
      ? null
      : this.getCourseDiscountedPrice(basePrice, courseDiscountPct);
    const {
      paymentQrUrl: systemPaymentQrUrl,
      paymentQrUrls: systemPaymentQrUrls,
      paymentVideoUrl: systemPaymentVideoUrl,
      paymentPageTexts,
    } = await this.systemSettingsService.getPaymentSettings();

    const totalVideos = course.lectures.reduce(
      (acc, lec) => acc + (lec._count?.videos ?? 0),
      0,
    );
    const totalFiles = course.lectures.reduce(
      (acc, lec) => acc + (lec._count?.files ?? 0),
      0,
    );
    const totalQuestions = course.lectures.reduce(
      (acc, lec) => acc + (lec._count?.questions ?? 0),
      0,
    );

    return {
      course: {
        id: course.id,
        imageUrl: course.imageUrl ?? null,
        name: course.name,
        basePrice: basePrice,
        discountedPrice: priceAfterCourseDiscount,
        isPriceVisible: course.isPriceVisible ?? true,
        paymentQrUrl: systemPaymentQrUrl,
        // The payment page: every account image set, and its texts.
        paymentQrUrls: systemPaymentQrUrls,
        paymentVideoUrl: systemPaymentVideoUrl,
        paymentPageTexts,
        isFree: course.isFree,
        isCompleted: course.isCompleted ?? false,
        locked: !hasAccess,
        pendingRequest,
      },
      details: {
        categoryId: course.categoryId,
        subjectId: course.subjectId,
        universityId: course.universityId,
        collegeId: course.collegeId,
        departmentId: course.departmentId,
        yearId: course.collegeYear?.academicYear?.id ?? null,
        seasonId: course.season?.id ?? null,
        teacher: {
          id: course.teacher.id,
          name: course.teacher.name,
          image: course.teacher.image,
          instagramUrl: course.teacher.instagramUrl ?? null,
          telegramUsername: course.teacher.telegramUsername ?? null,
        },
        duration: courseDuration,
        isCompleted: course.isCompleted ?? false,
        expiresAt: course.expiresAt,
        expiresInSeconds,
        expiresInDays,
        isExpired,
        description: course.description,
        introVideoUrl: course.introVideoUrl,
        discussionGroupUrl: groupLinkVisible
          ? course.discussionGroupUrl ?? null
          : null,
        telegramUrl: groupLinkVisible ? course.telegramUrl ?? null : null,
        hasDiscussionGroup,
        isDiscussionGroupPublic: course.isDiscussionGroupPublic === true,
        instagramUrl: course.teacher.instagramUrl ?? null,
        studentsCount: course._count.subscriptions,
        year: course.collegeYear?.academicYear
          ? {
              id: course.collegeYear.academicYear.id,
              name: course.collegeYear.academicYear.yearName,
              number: course.collegeYear.academicYear.yearNumber,
            }
          : null,
        season: course.season
          ? {
              id: course.season.id,
              name: course.season.seasonName,
              number: course.season.seasonNumber,
            }
          : null,
        lecturesCount: course._count.lectures,
        videosCount: totalVideos,
        filesCount: totalFiles,
        questionsCount: totalQuestions,
      },
      lectures: course.lectures.map((lec) => ({
        id: lec.id,
        title: lec.title,
        description: lec.description,
        imageUrl: lec.imageUrl,
        isCompleted: lec.isCompleted ?? false,
        sortOrder: lec.sortOrder ?? null,
        videosCount: lec._count?.videos ?? 0,
        // Total length of the lesson's videos, in seconds (lesson card chip).
        videosDurationSeconds: lectureDurations.get(lec.id) ?? 0,
        filesCount: lec._count?.files ?? 0,
        questionsCount: lec._count?.questions ?? 0,
      })),
    };
  }

  async getAdminCourseDetails(courseId: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: String(courseId) },
      include: {
        teacher: {
          select: {
            id: true,
            name: true,
            image: true,
            instagramUrl: true,
          },
        },
        subject: {
          select: {
            id: true,
            subjectName: true,
          },
        },
        college: {
          select: {
            id: true,
            name: true,
          },
        },
        department: {
          select: {
            id: true,
            name: true,
          },
        },
        collegeYear: {
          include: {
            academicYear: true,
          },
        },
        season: true,
        _count: { select: { subscriptions: true, lectures: true } },
        lectures: {
          include: {
            _count: { select: { videos: true, files: true, questions: true } },
          },
          orderBy: { sortOrder: "asc" },
        },
        codeGroups: {
          include: {
            codes: {
              orderBy: { createdAt: "desc" },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!course) throw new NotFoundException("الكورس غير موجود");
    const courseDuration = await this.getCourseDurationFromVideos(course.id);
    const lectureDurations = await this.getLectureDurationsMap(
      course.lectures.map((lec) => lec.id),
    );

    const basePrice = Number(course.price);
    const courseDiscountPct = Number(course.courseDiscountPercentage ?? 0);
    const courseDiscountedPrice = Number.isNaN(basePrice)
      ? null
      : this.getCourseDiscountedPrice(basePrice, courseDiscountPct);

    const ratingsAgg = await this.prisma.courseRating.aggregate({
      where: { courseId: course.id },
      _avg: { rating: true },
      _count: { _all: true },
    });

    const averageRating = Number(
      Number(ratingsAgg._avg.rating ?? 0).toFixed(2),
    );
    const ratingsCount = ratingsAgg._count._all;

    return {
      course: {
        id: course.id,
        name: course.name,
        imageUrl: course.imageUrl ?? null,
        basePrice,
        discountedPrice: courseDiscountedPrice,
        isPriceVisible: course.isPriceVisible ?? true,
        isCompleted: course.isCompleted ?? false,
      },
      details: {
        teacher: {
          id: course.teacher.id,
          name: course.teacher.name,
          image: course.teacher.image,
          instagramUrl: course.teacher.instagramUrl ?? null,
        },
        studentsCount: course._count.subscriptions,
        year: course.collegeYear?.academicYear
          ? {
              id: course.collegeYear.academicYear.id,
              name: course.collegeYear.academicYear.yearName,
              number: course.collegeYear.academicYear.yearNumber,
            }
          : null,
        season: course.season
          ? {
              id: course.season.id,
              name: course.season.seasonName,
              number: course.season.seasonNumber,
            }
          : null,
        lecturesCount: course._count.lectures,
        isCompleted: course.isCompleted ?? false,
        duration: courseDuration,
        expiresAt: course.expiresAt,
        college: course.college,
        department: course.department,
        subject: course.subject
          ? {
              id: course.subject.id,
              name: course.subject.subjectName,
            }
          : null,
        description: course.description,
        introVideoUrl: course.introVideoUrl,
        discussionGroupUrl: course.discussionGroupUrl ?? null,
        telegramUrl: course.telegramUrl ?? null,
        instagramUrl: course.teacher.instagramUrl ?? null,
        rating: {
          outOf: 5,
          average: averageRating,
          count: ratingsCount,
          ratersCount: ratingsCount,
        },
      },
      lectures: course.lectures.map((lec) => ({
        id: lec.id,
        title: lec.title,
        description: lec.description,
        imageUrl: lec.imageUrl,
        isCompleted: lec.isCompleted ?? false,
        sortOrder: lec.sortOrder ?? null,
        videosCount: lec._count?.videos ?? 0,
        // Total length of the lesson's videos, in seconds (lesson card chip).
        videosDurationSeconds: lectureDurations.get(lec.id) ?? 0,
        filesCount: lec._count?.files ?? 0,
        questionsCount: lec._count?.questions ?? 0,
      })),
      codes: {
        courseExpiresAt: course.expiresAt,
        teacherName: course.teacher.name,
        groups: course.codeGroups.map((group) => {
          const groupDiscountPct = Number(group.discountPercentage ?? 0);
          const codePrice = Number.isNaN(basePrice)
            ? null
            : this.getCourseDiscountedPrice(basePrice, groupDiscountPct);

          return {
            id: group.id,
            batchName: group.batchName,
            teacherName: course.teacher.name,
            discountPercentage: groupDiscountPct,
            codePrice,
            codes: group.codes.map((code) => code.codeValue),
          };
        }),
      },
    };
  }

  async getAdminCourseInfo(courseId: string) {
    const payload = await this.getAdminCourseDetails(courseId);
    return { course: payload.course, details: payload.details };
  }

  async getAdminCourseLectures(courseId: string) {
    const payload = await this.getAdminCourseDetails(courseId);
    return { course: payload.course, lectures: payload.lectures };
  }

  async getAdminCourseCodes(courseId: string) {
    const payload = await this.getAdminCourseDetails(courseId);
    return { course: payload.course, codes: payload.codes };
  }

  async getAdminCourseRevenue(
    courseId: string,
    query: RevenuePeriodQueryDto = {},
  ) {
    const course = await this.prisma.course.findUnique({
      where: { id: String(courseId) },
      select: {
        id: true,
        name: true,
        createdAt: true,
        expiresAt: true,
        price: true,
        teacherPercentage: true,
      },
    });
    if (!course) throw new NotFoundException("الكورس غير موجود");

    const [invoice, ratingsAgg, studentsCount] = await Promise.all([
      this.revenueService.buildInvoice({ courseId: course.id, ...query }, [
        { id: course.id, name: course.name },
      ]),
      this.prisma.courseRating.aggregate({
        where: { courseId: course.id },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.studentSubscription.count({ where: { courseId: course.id } }),
    ]);

    const grossRevenue = invoice.summary.totalRevenues;
    const teacherPercentage = Number(course.teacherPercentage ?? 0);
    const adminPercentage = Math.max(0, 100 - teacherPercentage);
    const teacherRevenue = invoice.summary.teacherRevenue;
    const adminRevenue = invoice.summary.platformRevenue;
    const coursePrice = Number(course.price ?? 0);

    return {
      course: {
        id: course.id,
        name: course.name,
        publishedAt: course.createdAt,
        expiresAt: course.expiresAt,
        price: Number(coursePrice.toFixed(2)),
      },
      // Students who ever subscribed: the "N طالب" shown on course cards and
      // details (one subscription row per student and course).
      studentsCount,
      // Subscriptions in the period, renewals included. `subscribersCount` keeps
      // this meaning for installed apps; it is not a student count.
      subscriptionsCount: invoice.summary.totalSubscribers,
      initialSubscriptions: invoice.summary.initialSubscriptions,
      renewals: invoice.summary.renewals,
      subscribersCount: invoice.summary.totalSubscribers,
      rating: {
        average: Number(Number(ratingsAgg._avg.rating ?? 0).toFixed(2)),
        ratersCount: ratingsAgg._count._all,
      },
      revenue: {
        grossRevenue: Number(grossRevenue.toFixed(2)),
        beforePercentage: Number(grossRevenue.toFixed(2)),
        teacherPercentage: Number(teacherPercentage.toFixed(2)),
        adminPercentage: Number(adminPercentage.toFixed(2)),
        teacherRevenue: Number(teacherRevenue.toFixed(2)),
        adminRevenue: Number(adminRevenue.toFixed(2)),
        platformRevenue: Number(adminRevenue.toFixed(2)),
        afterTeacherShareForAdmin: Number(adminRevenue.toFixed(2)),
      },
      invoice,
    };
  }

  async getCourseStatistics(
    courseId: string,
    user: { userId: string | number; type: string },
    query: RevenuePeriodQueryDto = {},
  ) {
    await this.assertCourseOwnership(user, courseId);

    const course = await this.prisma.course.findUnique({
      where: { id: String(courseId) },
      select: {
        id: true,
        name: true,
        createdAt: true,
        expiresAt: true,
        price: true,
        courseDiscountPercentage: true,
        isPriceVisible: true,
        teacherPercentage: true,
      },
    });

    if (!course) throw new NotFoundException("الكورس غير موجود");

    const [invoice, ratingsAgg] = await Promise.all([
      this.revenueService.buildInvoice({ courseId: course.id, ...query }, [
        { id: course.id, name: course.name },
      ]),
      this.prisma.courseRating.aggregate({
        where: {
          courseId: course.id,
        },
        _avg: { rating: true },
        _count: { _all: true },
      }),
    ]);

    const basePrice = Number(course.price ?? 0);
    const discountPercentage = Number(course.courseDiscountPercentage ?? 0);
    const discountedPrice = this.getCourseDiscountedPrice(
      basePrice,
      discountPercentage,
    );

    const grossRevenue = invoice.summary.totalRevenues;
    const teacherPercentage = Number(course.teacherPercentage ?? 0);
    const platformPercentage = Math.max(0, 100 - teacherPercentage);

    const requesterType = user?.type;
    const myPercentage =
      requesterType === "TEACHER" ? teacherPercentage : platformPercentage;
    const netRevenue =
      requesterType === "TEACHER"
        ? invoice.summary.teacherRevenue
        : invoice.summary.platformRevenue;

    return {
      course: {
        id: course.id,
        name: course.name,
        publishedAt: course.createdAt,
        expiresAt: course.expiresAt,
      },
      subscriptionPrice: {
        beforeDiscount: Number(basePrice.toFixed(2)),
        discountPercentage: Number(discountPercentage.toFixed(2)),
        afterDiscount: discountedPrice,
        hasDiscount: discountPercentage > 0,
        isPriceVisible: course.isPriceVisible ?? true,
      },
      subscriptions: {
        count: invoice.summary.totalSubscribers,
      },
      rating: {
        outOf: 5,
        average: Number(Number(ratingsAgg._avg.rating ?? 0).toFixed(2)),
        ratersCount: ratingsAgg._count._all,
      },
      revenue: {
        beforePercentage: Number(grossRevenue.toFixed(2)),
        afterPercentage: Number(netRevenue.toFixed(2)),
      },
      percentages: {
        myPercentage: Number(myPercentage.toFixed(2)),
        teacherPercentage: Number(teacherPercentage.toFixed(2)),
        platformPercentage: Number(platformPercentage.toFixed(2)),
      },
      context: {
        role: requesterType,
      },
      invoice,
    };
  }

  async uploadLectureVideo(
    lectureId: string,
    file: any,
    user?: { userId: string | number; type: string },
    options?: {
      videoName?: string;
      description?: string;
      isFree?: boolean;
      duration?: number;
      sortOrder?: number;
      size?: string | number;
      preferredResolution?: string;
      offlineDownloadEnabled?: boolean;
    },
  ) {
    const lecture = await this.prisma.lecture.findUnique({
      where: { id: lectureId },
    });
    if (!lecture) throw new NotFoundException("الدرس غير موجود");
    await this.assertCourseOwnershipByCourseId(user, lecture.courseId);

    const title = options?.videoName || file.originalname || "video";
    const ext = path.extname(file.originalname || "") || ".mp4";
    const fileName = `${randomUUID()}${ext}`;
    const storagePath = `lectures/${lectureId}/videos/${fileName}`;
    let storageVideoUrl: string | null = null;
    let storageUploadError: string | null = null;
    try {
      storageVideoUrl = await this.bunny.uploadImage(storagePath, file);
    } catch (error) {
      storageUploadError = this.bunny.describeError(
        error,
        "Bunny Storage upload",
      );
    }

    let streamPlayback = {
      streamVideoId: null as string | null,
      streamEmbedUrl: null as string | null,
      streamPlayUrl: null as string | null,
      streamMasterPlaylistUrl: null as string | null,
      streamPlaylistUrl: null as string | null,
      streamFallbackUrl: null as string | null,
      availableResolutions: null as string[] | null,
      playlistResolutions: null as Array<{
        resolution: string;
        path: string;
      }> | null,
      mp4Resolutions: null as Array<{
        resolution: string;
        path: string;
      }> | null,
      preferredResolution: (options?.preferredResolution ?? null) as
        | string
        | null,
      preferredPlaylistResolutionUrl: null as string | null,
      preferredResolutionUrl: null as string | null,
      isPlayable: null as boolean | null,
      isPlaylistPlayable: null as boolean | null,
    };
    let streamUploadError: string | null = null;
    let streamVideoId: string | null = null;
    try {
      const createdStream = await this.bunny.createStreamVideo(title);
      streamVideoId = createdStream.guid;
      await this.bunny.uploadStreamVideo(createdStream.guid, file);
      streamPlayback = await this.bunny.getStreamPlaybackPayload(
        createdStream.guid,
        options?.preferredResolution,
      );
    } catch (error) {
      streamUploadError = this.bunny.describeError(
        error,
        "Bunny Stream upload",
      );
      streamPlayback = {
        ...streamPlayback,
        streamVideoId,
      };
    }

    const persistedVideoUrl = streamPlayback.streamPlayUrl ?? storageVideoUrl;
    if (!persistedVideoUrl) {
      throw new BadGatewayException(
        [storageUploadError, streamUploadError].filter(Boolean).join(" | ") ||
          "Video upload failed",
      );
    }
    const sortOrder =
      options?.sortOrder ??
      (await this.getNextLectureVideoSortOrder(lectureId));
    const size = this.resolveMediaSize(options?.size, file?.size);
    const duration = this.normalizeVideoDuration(options?.duration);

    const created = await this.prisma.$transaction(async (tx) => {
      const video = await tx.video.create({
        data: {
          lectureId,
          videoName: title,
          description: options?.description,
          videoUrl: persistedVideoUrl,
          bunnyVideoId:
            streamPlayback.streamVideoId ??
            streamVideoId ??
            this.bunny.extractBunnyVideoId(persistedVideoUrl),
          duration,
          isFree: options?.isFree ?? false,
          offlineDownloadEnabled: options?.offlineDownloadEnabled ?? true,
          size,
          sortOrder,
        },
      });

      await this.recalculateCourseDuration(tx, lecture.courseId);
      return video;
    });

    return {
      ...created,
      downloadUrl: storageVideoUrl ?? persistedVideoUrl,
      storageVideoUrl,
      storageUploadError,
      streamUploadError,
      ...streamPlayback,
    };
  }

  async initTusLectureVideoUpload(
    lectureId: string,
    user?: { userId: string | number; type: string },
    dto?: InitTusVideoUploadDto,
  ) {
    const lecture = await this.prisma.lecture.findUnique({
      where: { id: String(lectureId) },
    });
    if (!lecture) throw new NotFoundException("الدرس غير موجود");
    await this.assertCourseOwnershipByCourseId(user, lecture.courseId);

    const title = dto?.videoName?.trim() || `lecture-${lectureId}-video`;
    const uploadSession = await this.bunny.createTusUploadSession(
      title,
      dto?.expiresInSeconds ?? 3600,
    );

    return {
      lectureId: String(lectureId),
      upload: {
        videoId: uploadSession.videoId,
        endpoint: uploadSession.tusEndpoint,
        libraryId: uploadSession.libraryId,
        authorizationExpire: uploadSession.authorizationExpire,
        authorizationSignature: uploadSession.authorizationSignature,
        headers: uploadSession.headers,
      },
    };
  }

  async completeTusLectureVideoUpload(
    lectureId: string,
    user?: { userId: string | number; type: string },
    dto?: CompleteTusVideoUploadDto,
  ) {
    const bunnyVideoId = this.requireBunnyVideoGuid(dto?.videoId);
    if (!dto?.videoId) throw new BadRequestException("videoId مطلوب");

    const lecture = await this.prisma.lecture.findUnique({
      where: { id: String(lectureId) },
    });
    if (!lecture) throw new NotFoundException("الدرس غير موجود");
    await this.assertCourseOwnershipByCourseId(user, lecture.courseId);
    await assertBunnyVideoWritableBy(this.prisma, bunnyVideoId, user);

    const streamPlayUrl = this.bunny.getStreamPlayUrl(bunnyVideoId);
    const existing = await this.prisma.video.findFirst({
      where: {
        lectureId: String(lectureId),
        OR: [{ bunnyVideoId }, { videoUrl: streamPlayUrl }],
      },
    });

    const streamPlayback = await this.bunny.getStreamPlaybackPayload(
      bunnyVideoId,
      dto.preferredResolution,
    );
    if (existing) {
      const updateData: any = {};
      if (!existing.bunnyVideoId) updateData.bunnyVideoId = bunnyVideoId;
      if (dto.sortOrder !== undefined && existing.sortOrder !== dto.sortOrder)
        updateData.sortOrder = dto.sortOrder;
      if (
        dto.offlineDownloadEnabled !== undefined &&
        existing.offlineDownloadEnabled !== dto.offlineDownloadEnabled
      ) {
        updateData.offlineDownloadEnabled = dto.offlineDownloadEnabled;
      }
      if (
        dto.size !== undefined &&
        existing.size !== this.resolveMediaSize(dto.size)
      ) {
        updateData.size = this.resolveMediaSize(dto.size);
      }
      if (dto.duration !== undefined) {
        const duration = this.normalizeVideoDuration(dto.duration);
        if (existing.duration !== duration) updateData.duration = duration;
      }

      if (Object.keys(updateData).length) {
        const updated = await this.prisma.$transaction(async (tx) => {
          const video = await tx.video.update({
            where: { id: existing.id },
            data: updateData,
          });

          await this.recalculateCourseDuration(tx, lecture.courseId);
          return video;
        });
        return {
          ...updated,
          ...streamPlayback,
        };
      }

      return {
        ...existing,
        ...streamPlayback,
      };
    }

    const title = dto.videoName?.trim() || `video-${bunnyVideoId}`;
    const sortOrder =
      dto.sortOrder ?? (await this.getNextLectureVideoSortOrder(lectureId));
    const duration = this.normalizeVideoDuration(dto.duration);
    const created = await this.prisma.$transaction(async (tx) => {
      const video = await tx.video.create({
        data: {
          lectureId: String(lectureId),
          videoName: title,
          description: dto.description,
          videoUrl: streamPlayUrl,
          bunnyVideoId,
          duration,
          isFree: dto.isFree ?? false,
          offlineDownloadEnabled: dto.offlineDownloadEnabled ?? true,
          size: this.resolveMediaSize(dto.size),
          sortOrder,
        },
      });

      await this.recalculateCourseDuration(tx, lecture.courseId);
      return video;
    });

    return {
      ...created,
      ...streamPlayback,
    };
  }

  async refreshTusLectureVideoUpload(
    lectureId: string,
    user?: { userId: string | number; type: string },
    dto?: RefreshTusVideoUploadDto,
  ) {
    if (!dto?.videoId) throw new BadRequestException("videoId مطلوب");

    const lecture = await this.prisma.lecture.findUnique({
      where: { id: String(lectureId) },
    });
    if (!lecture) throw new NotFoundException("الدرس غير موجود");
    await this.assertCourseOwnershipByCourseId(user, lecture.courseId);
    const bunnyVideoId = this.requireBunnyVideoGuid(dto.videoId);
    await assertBunnyVideoWritableBy(this.prisma, bunnyVideoId, user);

    const refreshed = this.bunny.signTusUpload(
      bunnyVideoId,
      dto.expiresInSeconds ?? 3600,
    );
    return {
      lectureId: String(lectureId),
      upload: {
        videoId: bunnyVideoId,
        endpoint: refreshed.tusEndpoint,
        libraryId: refreshed.libraryId,
        authorizationExpire: refreshed.authorizationExpire,
        authorizationSignature: refreshed.authorizationSignature,
        headers: refreshed.headers,
      },
    };
  }

  async listCourses() {
    const courses = await this.prisma.course.findMany({
      where: {
        teacher: { isVisibleToStudents: true },
      },
      include: {
        teacher: {
          select: {
            id: true,
            name: true,
            image: true,
            instagramUrl: true,
          },
        },
        _count: { select: { subscriptions: true, lectures: true } },
      },
    });

    const durationMap = await this.getCourseDurationsMap(
      courses.map((course) => course.id),
    );
    return courses.map((course) => ({
      ...course,
      duration: durationMap.get(course.id) ?? 0,
    }));
  }

  private async getNextLectureVideoSortOrder(lectureId: string) {
    const maxSortOrderResult = await this.prisma.video.aggregate({
      where: { lectureId: String(lectureId) },
      _max: { sortOrder: true },
    });

    return (maxSortOrderResult._max.sortOrder ?? 0) + 1;
  }

  private async assertStudentSubscription(
    user: { userId: string | number; type: string } | undefined,
    courseId: string,
  ) {
    if (!user || user.type !== "STUDENT") return;

    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
    });
    if (!dbUser) throw new ForbiddenException("المستخدم غير موجود");

    const subscription = await this.prisma.studentSubscription.findUnique({
      where: {
        studentId_courseId: {
          studentId: dbUser.userableId,
          courseId: String(courseId),
        },
      },
    });

    if (!subscription) throw new ForbiddenException("يلزم اشتراك");
    if (
      subscription.expiresAt &&
      subscription.expiresAt.getTime() <= Date.now()
    ) {
      throw new ForbiddenException("انتهت صلاحية الاشتراك على هذا الكورس");
    }
  }

  private async hasStudentSubscription(
    user: { userId: string | number; type: string } | undefined,
    courseId: string,
  ) {
    if (!user || user.type !== "STUDENT") return false;

    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
    });
    if (!dbUser) return false;

    const subscription = await this.prisma.studentSubscription.findUnique({
      where: {
        studentId_courseId: {
          studentId: dbUser.userableId,
          courseId: String(courseId),
        },
      },
    });

    if (!subscription) return false;
    if (
      subscription.expiresAt &&
      subscription.expiresAt.getTime() <= Date.now()
    )
      return false;
    return true;
  }

  /// The student's receipt for this course that waits for the admin, if any.
  private async findPendingSubscriptionRequest(
    user: { userId: string | number; type: string } | undefined,
    courseId: string,
  ): Promise<{ id: string; createdAt: Date } | null> {
    if (!user || user.type !== "STUDENT") return null;
    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
      select: { userableId: true },
    });
    if (!dbUser) return null;
    return this.prisma.subscriptionRequest.findFirst({
      where: {
        studentId: dbUser.userableId,
        courseId: String(courseId),
        status: "PENDING",
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true },
    });
  }

  private async assertCourseOwnership(
    user: { userId: string | number; type: string } | undefined,
    courseId: string,
  ) {
    if (!user || user.type === "ADMIN") return;
    if (user.type !== "TEACHER")
      throw new ForbiddenException("صلاحية مدرس مطلوبة");

    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
    });
    if (!dbUser) throw new ForbiddenException("المستخدم غير موجود");

    const course = await this.prisma.course.findUnique({
      where: { id: String(courseId) },
    });
    if (!course) throw new NotFoundException("الكورس غير موجود");
    if (course.teacherId.toString() !== dbUser.userableId.toString()) {
      throw new ForbiddenException("أنت لا تملك هذا الكورس");
    }
  }

  private async isCourseOwnerOrAdmin(
    user: { userId: string | number; type: string } | undefined,
    courseId: string,
  ) {
    if (!user) return false;
    if (user.type === "ADMIN") return true;
    if (user.type !== "TEACHER") return false;

    const dbUser = await this.prisma.user.findUnique({
      where: { id: String(user.userId) },
    });
    if (!dbUser) return false;

    const course = await this.prisma.course.findUnique({
      where: { id: String(courseId) },
    });
    if (!course) return false;
    return course.teacherId.toString() === dbUser.userableId.toString();
  }

  private async assertCourseVisibleToRequester(
    course: {
      teacherId: string;
      teacher?: { isVisibleToStudents?: boolean } | null;
    },
    user?: { userId: string | number; type: string },
  ) {
    if (course.teacher?.isVisibleToStudents === true) return;
    if (user?.type === "ADMIN") return;

    if (user?.type === "TEACHER") {
      const dbUser = await this.prisma.user.findUnique({
        where: { id: String(user.userId) },
        select: { userableId: true },
      });
      if (dbUser?.userableId === course.teacherId) return;
    }

    throw new NotFoundException("الكورس غير موجود");
  }

  private async assertCourseOwnershipByCourseId(
    user: { userId: string | number; type: string } | undefined,
    courseId: string,
  ) {
    return this.assertCourseOwnership(user, courseId);
  }

  private async getCourseDurationFromVideos(courseId: string): Promise<number> {
    const durations = await this.getCourseDurationsMap([courseId]);
    return durations.get(String(courseId)) ?? 0;
  }

  /** Seconds of video per lecture, for the lesson cards. */
  private async getLectureDurationsMap(
    lectureIds: string[],
  ): Promise<Map<string, number>> {
    if (!lectureIds.length) return new Map();
    const sums = await this.prisma.video.groupBy({
      by: ["lectureId"],
      where: { lectureId: { in: lectureIds } },
      _sum: { duration: true },
    });
    return new Map(
      sums.map((row) => [row.lectureId, row._sum.duration ?? 0]),
    );
  }

  private async getCourseDurationsMap(
    courseIds: string[],
  ): Promise<Map<string, number>> {
    const uniqueCourseIds = Array.from(
      new Set(courseIds.map((id) => String(id))),
    );
    if (!uniqueCourseIds.length) return new Map();

    const lectures = await this.prisma.lecture.findMany({
      where: { courseId: { in: uniqueCourseIds } },
      select: {
        courseId: true,
        videos: {
          select: {
            duration: true,
          },
        },
      },
    });

    const durationMap = new Map<string, number>(
      uniqueCourseIds.map((id) => [id, 0]),
    );

    for (const lecture of lectures) {
      const lectureDuration = lecture.videos.reduce(
        (sum, video) => sum + (video.duration ?? 0),
        0,
      );
      durationMap.set(
        lecture.courseId,
        (durationMap.get(lecture.courseId) ?? 0) + lectureDuration,
      );
    }

    return durationMap;
  }

  private normalizeVideoDuration(duration?: number | null): number {
    if (duration === undefined || duration === null) return 0;

    const parsed = Number(duration);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new BadRequestException(
        "مدة الفيديو يجب أن تكون رقماً صحيحاً أكبر أو يساوي صفر",
      );
    }

    return parsed;
  }

  private async recalculateCourseDuration(
    tx: Prisma.TransactionClient,
    courseId: string,
  ) {
    const aggregate = await tx.video.aggregate({
      where: {
        lecture: {
          courseId: String(courseId),
        },
      },
      _sum: { duration: true },
    });

    await tx.course.update({
      where: { id: String(courseId) },
      data: { duration: aggregate._sum.duration ?? 0 },
    });
  }

  private resolveMediaSize(
    providedSize?: string | number,
    uploadedSize?: number,
  ): string | null {
    if (providedSize === undefined || providedSize === null) {
      if (uploadedSize === undefined || uploadedSize === null) return null;
      return String(Math.round(Number(uploadedSize)));
    }

    if (typeof providedSize === "string") return providedSize;

    const sizeNum = Number(providedSize);
    if (!Number.isFinite(sizeNum) || sizeNum < 0) {
      throw new BadRequestException(
        "حجم الملف/الفيديو يجب أن يكون رقماً موجباً أو صفراً",
      );
    }

    return String(Math.round(sizeNum));
  }

  private async ensureTeacherAffiliation(
    teacherId: string,
    universityId: string,
    collegeId: string,
    departmentId?: string,
  ) {
    const university = await this.prisma.university.findUnique({
      where: { id: String(universityId) },
    });
    if (!university) throw new BadRequestException("الجامعة غير موجودة");

    const college = await this.prisma.college.findUnique({
      where: { id: String(collegeId) },
    });
    if (!college) throw new BadRequestException("الكلية غير موجودة");
    if (college.universityId.toString() !== universityId.toString()) {
      throw new BadRequestException("الكلية لا تتبع للجامعة");
    }

    if (departmentId !== undefined) {
      const department = await this.prisma.department.findUnique({
        where: { id: String(departmentId) },
      });
      if (!department) throw new BadRequestException("القسم غير موجود");
      if (department.collegeId.toString() !== collegeId.toString()) {
        throw new BadRequestException("القسم لا يتبع للكلية");
      }
    }

    const affiliation = await this.prisma.teacherAffiliation.findFirst({
      where: {
        teacherId,
        universityId: String(universityId),
        collegeId: String(collegeId),
        departmentId: departmentId ? String(departmentId) : null,
      },
    });

    if (!affiliation)
      throw new BadRequestException("المدرس غير منتسب للنطاق المحدد");
  }

  private getDiscountedPriceInput(dto: {
    discountedPrice?: number;
    courseDiscountPercentage?: number;
  }) {
    return dto.discountedPrice ?? dto.courseDiscountPercentage;
  }

  private resolveCourseDiscountPercentage(
    price: number,
    discountedPrice?: number,
  ) {
    const basePrice = Number(price);
    if (!Number.isFinite(basePrice) || basePrice < 0) {
      throw new BadRequestException("سعر الكورس يجب أن يكون أكبر أو يساوي صفر");
    }

    if (discountedPrice === undefined || discountedPrice === null) return 0;

    const finalPrice = Number(discountedPrice);
    if (!Number.isFinite(finalPrice) || finalPrice < 0) {
      throw new BadRequestException(
        "سعر الكورس بعد الحسم يجب أن يكون أكبر أو يساوي صفر",
      );
    }

    if (finalPrice > basePrice) {
      throw new BadRequestException(
        "سعر الكورس بعد الحسم لا يمكن أن يكون أكبر من سعر الكورس",
      );
    }

    if (basePrice === 0) return 0;

    return Number((((basePrice - finalPrice) * 100) / basePrice).toFixed(6));
  }

  private requireBunnyVideoGuid(value?: string | null): string {
    const guid = String(value ?? "").trim();
    if (!CourseService.BUNNY_VIDEO_GUID_PATTERN.test(guid)) {
      throw new BadRequestException("videoId يجب أن يكون Bunny Stream GUID صالح");
    }
    return guid;
  }
}
