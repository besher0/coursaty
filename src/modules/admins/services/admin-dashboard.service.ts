import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { RevenueService } from '@/modules/revenues/services/revenue.service';
import {
  AdminDashboardDto,
  AdminDashboardQueryDto,
  PaginationDto,
  CodeDisplayDto,
  CodeStatisticsDto,
  DashboardMetricsDto,
  TeacherPendingDto,
  CoursePendingDto,
  NotificationPendingDto,
} from '../dtos/admin-dashboard.dto';

@Injectable()
export class AdminDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revenueService: RevenueService,
  ) {}

  /**
   * Get start and end of month dates
   */
  private getMonthRange(): { start: Date; end: Date } {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
    return { start, end };
  }

  /**
   * Normalize pagination parameters
   */
  private normalizePagination(
    page: number | undefined,
    limit: number | undefined,
  ): { page: number; limit: number } {
    const normalizedPage = Math.max(1, page || 1);
    const normalizedLimit = Math.min(50, Math.max(1, limit || 20));
    return { page: normalizedPage, limit: normalizedLimit };
  }

  private async getTeacherIdsByUniversity(universityId: string): Promise<string[]> {
    const affiliations = await this.prisma.teacherAffiliation.findMany({
      where: { universityId },
      select: { teacherId: true },
      distinct: ['teacherId'],
    });

    return affiliations.map((item) => item.teacherId);
  }

  /**
   * Get all dashboard metrics at once
   */
  async getDashboardMetrics(universityId?: string): Promise<DashboardMetricsDto> {
    const { start: monthStart, end: monthEnd } = this.getMonthRange();
    const teacherIds = universityId
      ? await this.getTeacherIdsByUniversity(universityId)
      : [];

    const [
      monthRevenue,
      newStudentsData,
      totalVisitorsData,
      activeCoursesCount,
      totalTeachersCount,
      pendingTeachersCount,
    ] = await Promise.all([
      // This month's revenue as the revenue report computes it (Asia/Damascus,
      // renewals included). Summing StudentSubscription rows missed renewals,
      // which rewrite the row, and used the server's month.
      this.revenueService.sumTransactions({
        ...this.revenueService.damascusMonth(),
        ...(universityId ? { universityId } : {}),
      }),
      this.prisma.student.count({
        where: {
          createdAt: { gte: monthStart, lte: monthEnd },
          ...(universityId
            ? {
                enrollments: {
                  some: {
                    isActive: true,
                    universityId,
                  },
                },
              }
            : {}),
        },
      }),
      this.prisma.student.count({
        ...(universityId
          ? {
              where: {
                enrollments: {
                  some: {
                    isActive: true,
                    universityId,
                  },
                },
              },
            }
          : {}),
      }),
      this.prisma.course.count({
        where: {
          status: 'APPROVED',
          ...(universityId ? { universityId } : {}),
        },
      }),
      universityId ? Promise.resolve(teacherIds.length) : this.prisma.teacher.count(),
      universityId
        ? teacherIds.length
          ? this.prisma.user.count({
              where: {
                userableType: 'TEACHER',
                status: 'pending',
                userableId: { in: teacherIds },
              },
            })
          : Promise.resolve(0)
        : this.prisma.user.count({
            where: {
              userableType: 'TEACHER',
              status: 'pending',
            },
          }),

    ]);

    return {
      totalRevenue: monthRevenue.totalRevenues,
      newStudentsThisMonth: newStudentsData,
      totalVisitors: totalVisitorsData,
      activeCoursesCount,
      totalTeachersCount,
      pendingTeachersCount,
    };
  }

  /**
   * Get code statistics
   */
  async getCodeStatistics(): Promise<CodeStatisticsDto> {
    const [
      totalCodesCreated,
      activeCodesCount,
      usedCodesCount,
      inactiveCodesCount,
      monthWithCodes,
    ] = await Promise.all([
      this.prisma.code.count(),
      this.prisma.code.count({ where: { status: 'ACTIVE' } }),
      this.prisma.code.count({ where: { status: 'USED' } }),
      this.prisma.code.count({ where: { status: 'INACTIVE' } }),
      this.monthRevenueWithCodes(),
    ]);

    return {
      totalCodesCreated,
      activeCodesCount,
      usedCodesCount,
      inactiveCodesCount,
      totalDiscountValueApplied: monthWithCodes.codeDiscount,
      totalRevenueFromCodes: monthWithCodes.totalRevenues,
    };
  }

  /**
   * This month's subscriptions and renewals activated with a code. Reading
   * StudentSubscription rows with a code discount skipped every 0% code (the
   * default batch discount) and renewals.
   */
  private monthRevenueWithCodes() {
    return this.revenueService.sumTransactions({
      ...this.revenueService.damascusMonth(),
      withCode: true,
    });
  }

  /**
   * Get detailed code statistics with breakdown by course
   */
  async getDetailedCodeStatistics() {
    // Basic statistics
    const basicStats = await this.getCodeStatistics();

    // Get data grouped by course
    const codesByGroup = await this.prisma.codeGroup.findMany({
      select: {
        id: true,
        batchName: true,
        discountPercentage: true,
        course: { select: { id: true, name: true } },
        bundle: { select: { id: true, name: true } },
        codes: {
          select: {
            id: true,
            status: true,
            usageCount: true,
            usageLimit: true,
          },
        },
      },
    });

    // Get top used codes
    const topUsedCodes = await this.prisma.code.findMany({
      take: 10,
      orderBy: { usageCount: 'desc' },
      where: { usageCount: { gt: 0 } },
      select: {
        id: true,
        codeValue: true,
        usageCount: true,
        usageLimit: true,
        status: true,
        codeGroup: { select: { batchName: true } },
      },
    });

    // Calculate breakdown by course
    const courseBreakdown = codesByGroup.map((group) => {
      const totalCodes = group.codes.length;
      const activeCodes = group.codes.filter(
        (c) => c.status === 'ACTIVE',
      ).length;
      const usedCodes = group.codes.filter((c) => c.status === 'USED').length;
      const inactiveCodes = group.codes.filter(
        (c) => c.status === 'INACTIVE',
      ).length;
      const totalUsage = group.codes.reduce((sum, c) => sum + c.usageCount, 0);

      return {
        // Bundle batches have no course: their bundle stands in for it.
        courseId: group.course?.id ?? null,
        courseName: group.course?.name ?? group.bundle?.name ?? null,
        bundleId: group.bundle?.id ?? null,
        batchName: group.batchName,
        discountPercentage: Number(group.discountPercentage),
        statistics: {
          totalCodes,
          activeCodes,
          usedCodes,
          inactiveCodes,
          totalUsage,
        },
      };
    });

    const monthWithCodes = await this.monthRevenueWithCodes();

    return {
      summary: basicStats,
      courseBreakdown,
      topUsedCodes: topUsedCodes.map((code) => ({
        id: code.id,
        codeValue: code.codeValue,
        batchName: code.codeGroup?.batchName || 'N/A',
        usageCount: code.usageCount,
        usageLimit: code.usageLimit,
        remainingUsage: code.usageLimit
          ? code.usageLimit - code.usageCount
          : null,
        status: code.status,
      })),
      monthlyMetrics: {
        codesUsedCount: monthWithCodes.subscriptions,
        totalDiscountApplied: monthWithCodes.codeDiscount,
        totalRevenueWithCodes: monthWithCodes.totalRevenues,
      },
    };
  }
  async getCodes(
    page: number = 1,
    limit: number = 20,
  ): Promise<{ codes: CodeDisplayDto[]; pagination: PaginationDto }> {
    const { page: normalizedPage, limit: normalizedLimit } =
      this.normalizePagination(page, limit);
    const skip = (normalizedPage - 1) * normalizedLimit;

    const [codes, total] = await Promise.all([
      this.prisma.code.findMany({
        skip,
        take: normalizedLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          codeGroup: {
            select: {
              id: true,
              batchName: true,
              discountPercentage: true,
              course: {
                select: { id: true, name: true },
              },
              bundle: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.code.count(),
    ]);

    const codesDisplay: CodeDisplayDto[] = codes.map((code) => {
      // A bundle batch has no course: show the bundle instead.
      const bundle = code.codeGroup?.bundle;
      const courseData = code.codeGroup?.course ||
        (bundle ? { id: bundle.id, name: `باقة: ${bundle.name}` } : { id: 0, name: 'N/A' });
      const codeGroupData = {
        id: code.codeGroup?.id || 0,
        batchName: code.codeGroup?.batchName || 'N/A',
      };

      return {
        id: code.id,
        codeValue: code.codeValue,
        status: code.status,
        discountPercentage: Number(code.codeGroup?.discountPercentage || 0),
        usageCount: code.usageCount,
        usageLimit: code.usageLimit,
        validUntil: code.validUntil,
        createdAt: code.createdAt,
        course: courseData as any,
        codeGroup: codeGroupData as any,
      };
    });

    return {
      codes: codesDisplay,
      pagination: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
      },
    };
  }

  /**
   * Get codes by status
   */
  async getCodesByStatus(
    status: 'ACTIVE' | 'USED' | 'INACTIVE',
    page: number = 1,
    limit: number = 20,
  ): Promise<{ codes: CodeDisplayDto[]; pagination: PaginationDto }> {
    const { page: normalizedPage, limit: normalizedLimit } =
      this.normalizePagination(page, limit);
    const skip = (normalizedPage - 1) * normalizedLimit;

    const [codes, total] = await Promise.all([
      this.prisma.code.findMany({
        where: { status },
        skip,
        take: normalizedLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          codeGroup: {
            select: {
              id: true,
              batchName: true,
              discountPercentage: true,
              course: {
                select: { id: true, name: true },
              },
              bundle: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.code.count({ where: { status } }),
    ]);

    const codesDisplay: CodeDisplayDto[] = codes.map((code) => {
      // A bundle batch has no course: show the bundle instead.
      const bundle = code.codeGroup?.bundle;
      const courseData = code.codeGroup?.course ||
        (bundle ? { id: bundle.id, name: `باقة: ${bundle.name}` } : { id: 0, name: 'N/A' });
      const codeGroupData = {
        id: code.codeGroup?.id || 0,
        batchName: code.codeGroup?.batchName || 'N/A',
      };

      return {
        id: code.id,
        codeValue: code.codeValue,
        status: code.status,
        discountPercentage: Number(code.codeGroup?.discountPercentage || 0),
        usageCount: code.usageCount,
        usageLimit: code.usageLimit,
        validUntil: code.validUntil,
        createdAt: code.createdAt,
        course: courseData as any,
        codeGroup: codeGroupData as any,
      };
    });

    return {
      codes: codesDisplay,
      pagination: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
      },
    };
  }

  /**
   * Get pending teachers without pagination
   */
  async getPendingTeachers(
    universityId?: string,
  ): Promise<{
    teachers: TeacherPendingDto[];
  }> {
    const teacherIdsFilter = universityId
      ? await this.getTeacherIdsByUniversity(universityId)
      : null;

    if (teacherIdsFilter && !teacherIdsFilter.length) {
      return {
        teachers: [],
      };
    }

    const pendingTeacherUsers = await this.prisma.user.findMany({
      where: {
        userableType: 'TEACHER',
        status: 'pending',
        ...(teacherIdsFilter ? { userableId: { in: teacherIdsFilter } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userableId: true,
      },
    });

    const teacherIds = pendingTeacherUsers.map((user) => user.userableId);

    const teachers =
      teacherIds.length > 0
        ? await this.prisma.teacher.findMany({
            where: {
              id: { in: teacherIds },
            },
            include: {
              courses: {
                where: {
                  status: 'PENDING',
                  ...(universityId ? { universityId } : {}),
                },
                select: {
                  id: true,
                  name: true,
                  subject: {
                    select: { subjectName: true },
                  },
                  status: true,
                },
              },
            },
          })
        : [];

    const teachersMap = new Map(teachers.map((teacher) => [teacher.id.toString(), teacher]));

    const teachersDisplay: TeacherPendingDto[] = [];
    for (const user of pendingTeacherUsers) {
      const teacher = teachersMap.get(user.userableId.toString());
      if (!teacher) continue;

      teachersDisplay.push({
        id: teacher.id,
        userId: user.id,
        name: teacher.name,
        description: teacher.description,
        pendingCoursesCount: teacher.courses.length,
        pendingCourses: teacher.courses.map((course) => ({
          id: course.id,
          name: course.name,
          subject: course.subject?.subjectName || 'N/A',
          status: course.status,
        })),
      });
    }

    return {
      teachers: teachersDisplay,
    };
  }

  async getPendingTeachersByUniversityId(
    universityId: string,
  ) {
    return this.getPendingTeachers(universityId);
  }

  /**
   * Get pending courses without pagination
   */
  async getPendingCourses(
    universityId?: string,
  ): Promise<{
    courses: CoursePendingDto[];
  }> {
    const courses = await this.prisma.course.findMany({
      where: {
        status: 'PENDING',
        ...(universityId ? { universityId } : {}),
      },
      include: {
        teacher: {
          select: { id: true, name: true },
        },
        subject: {
          select: { subjectName: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const teacherIds = courses.map((course) => course.teacher.id);
    const teacherUsers = teacherIds.length
      ? await this.prisma.user.findMany({
          where: {
            userableType: 'TEACHER',
            userableId: { in: teacherIds },
          },
          select: {
            id: true,
            userableId: true,
          },
        })
      : [];
    const teacherUserIdByTeacherId = new Map(
      teacherUsers.map((user) => [user.userableId, user.id]),
    );

    const coursesDisplay: CoursePendingDto[] = courses.map((course) => ({
      id: course.id,
      name: course.name,
      subject: course.subject?.subjectName || 'N/A',
      teacher: {
        id: course.teacher.id,
        userId: teacherUserIdByTeacherId.get(course.teacher.id) ?? null,
        name: course.teacher.name,
      },
      status: course.status,
      createdAt: course.createdAt,
    }));

    return {
      courses: coursesDisplay,
    };
  }

  async getPendingCoursesByUniversityId(
    universityId: string,
  ) {
    return this.getPendingCourses(universityId);
  }

  /**
   * Get pending notifications without pagination
   */
  async getPendingNotifications(
    universityId?: string,
  ): Promise<{
    notifications: NotificationPendingDto[];
  }> {
    const where = {
      status: 'PENDING' as const,
      ...(universityId
        ? {
            OR: [
              { universityId },
              { college: { universityId } },
              { department: { college: { universityId } } },
            ],
          }
        : {}),
    };

    const notifications = await this.prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        createdBy: {
          select: {
            id: true,
            userableId: true,
            userableType: true,
          },
        },
      },
    });

    const teacherIds = Array.from(
      new Set(
        notifications
          .filter((notification) => notification.createdBy?.userableType === 'TEACHER')
          .map((notification) => notification.createdBy!.userableId),
      ),
    );
    const adminIds = Array.from(
      new Set(
        notifications
          .filter((notification) => notification.createdBy?.userableType === 'ADMIN')
          .map((notification) => notification.createdBy!.userableId),
      ),
    );

    const [teachers, admins] = await Promise.all([
      teacherIds.length
        ? this.prisma.teacher.findMany({
            where: { id: { in: teacherIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      adminIds.length
        ? this.prisma.admin.findMany({
            where: { id: { in: adminIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);

    const teacherNameById = new Map(teachers.map((teacher) => [teacher.id, teacher.name]));
    const adminNameById = new Map(admins.map((admin) => [admin.id, admin.name]));

    const notificationsDisplay: NotificationPendingDto[] = notifications.map(
      (notif) => ({
        id: notif.id,
        title: notif.title,
        description: notif.description,
        link: notif.link ?? null,
        status: notif.status,
        createdAt: notif.createdAt,
        sender: {
          userId: notif.createdBy?.id ?? null,
          userType: (notif.createdBy?.userableType as 'TEACHER' | 'ADMIN' | null) ?? null,
          entityId: notif.createdBy?.userableId ?? null,
          name:
            notif.createdBy?.userableType === 'TEACHER'
              ? (teacherNameById.get(notif.createdBy.userableId) ?? null)
              : notif.createdBy?.userableType === 'ADMIN'
                ? (adminNameById.get(notif.createdBy.userableId) ?? null)
                : null,
        },
      }),
    );

    return {
      notifications: notificationsDisplay,
    };
  }

  async getPendingNotificationsByUniversityId(
    universityId: string,
  ) {
    return this.getPendingNotifications(universityId);
  }

  /**
   * Get complete dashboard with all metrics and collections
   */
  async getDashboard(
    query: AdminDashboardQueryDto,
  ): Promise<AdminDashboardDto> {
    const [
      metrics,
      // { codes, pagination: codesPagination },
      { teachers: pendingTeachers },
      { courses: pendingCourses },
      { notifications },
    ] = await Promise.all([
      this.getDashboardMetrics(query.universityId),
      // this.getCodes(query.codesPage, query.codesLimit),
      this.getPendingTeachers(query.universityId),
      this.getPendingCourses(query.universityId),
      this.getPendingNotifications(query.universityId),
    ]);

    return {
      metrics,
      // codesPagination,
      // codes,
      pendingTeachers,
      pendingCourses,
      notifications,
    };
  }
}
