import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "@/prisma/prisma.service";
import { Prisma } from "@prisma/client";
import { CreateAdminDto } from "../dtos/create-admin.dto";
import {
  UsersDirectoryQueryDto,
  UsersDirectoryType,
} from "../dtos/users-directory-query.dto";
import { AllowedUserStatus } from "../dtos/update-user-status.dto";
import * as bcrypt from "bcryptjs";
import { UsersService } from "@/modules/users/services/users.service";
import { AdminRevenueQueryDto } from "@/modules/revenues/dtos";
import { RevenueService } from "@/modules/revenues/services/revenue.service";

@Injectable()
export class AdminsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly revenueService: RevenueService,
  ) {}

  private buildCourseCardWithTeacher(course: any) {
    return {
      id: course.id,
      name: course.name,
      description: course.description ?? null,
      imageUrl: course.imageUrl ?? null,
      price: course.price,
      isPriceVisible: course.isPriceVisible ?? true,
      duration: course.resolvedDuration ?? 0,
      isCompleted: course.isCompleted ?? false,
      status: course.status,
      expiresAt: course.expiresAt ?? null,
      season: course.season
        ? {
            id: course.season.id,
            name: course.season.seasonName,
            number: course.season.seasonNumber,
          }
        : null,
      year: course.collegeYear?.academicYear
        ? {
            id: course.collegeYear.academicYear.id,
            name: course.collegeYear.academicYear.yearName,
            number: course.collegeYear.academicYear.yearNumber,
          }
        : null,
      academicYear: course.collegeYear?.academicYear
        ? {
            id: course.collegeYear.academicYear.id,
            yearName: course.collegeYear.academicYear.yearName,
            yearNumber: course.collegeYear.academicYear.yearNumber,
          }
        : null,
      teacher: course.teacher
        ? {
            id: course.teacher.id,
            name: course.teacher.name,
            image: course.teacher.image ?? null,
            instagramUrl: course.teacher.instagramUrl ?? null,
          }
        : null,
      telegramUrl: course.telegramUrl ?? null,
      subject: course.subject
        ? {
            id: course.subject.id,
            name: course.subject.subjectName,
            isProgram: course.subject.isProgram ?? null,
          }
        : null,
      category: course.category
        ? {
            id: course.category.id,
            name: course.category.name,
            isProgram: course.category.isProgram ?? null,
          }
        : null,
      college: course.college
        ? {
            id: course.college.id,
            name: course.college.name,
          }
        : null,
      department: course.department
        ? {
            id: course.department.id,
            name: course.department.name,
          }
        : null,
      studentsCount: course._count?.subscriptions ?? 0,
    };
  }

  private async getCourseDurationsMap(courseIds: string[]) {
    const uniqueCourseIds = Array.from(
      new Set(courseIds.map((id) => String(id))),
    );
    if (!uniqueCourseIds.length) return new Map<string, number>();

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

  private async withCourseDurations<T extends { id: string }>(courses: T[]) {
    const durationMap = await this.getCourseDurationsMap(
      courses.map((course) => course.id),
    );
    return courses.map((course) => ({
      ...course,
      resolvedDuration: durationMap.get(course.id) ?? 0,
    }));
  }

  private normalizePagination(page?: number, limit?: number) {
    const normalizedPage =
      Number.isFinite(page) && page! > 0 ? Math.floor(page!) : 1;
    const normalizedLimit =
      Number.isFinite(limit) && limit! > 0
        ? Math.min(50, Math.floor(limit!))
        : 20;
    const skip = (normalizedPage - 1) * normalizedLimit;

    return {
      page: normalizedPage,
      limit: normalizedLimit,
      skip,
      take: normalizedLimit,
    };
  }

  private buildPagination(page: number, limit: number, total: number) {
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    };
  }

  async create(dto: CreateAdminDto, tx?: Prisma.TransactionClient) {
    const client = tx ?? this.prisma;
    return client.admin.create({
      data: {
        name: dto.name,
      },
    });
  }

  async list() {
    return this.prisma.admin.findMany({ orderBy: { createdAt: "desc" } });
  }

  async getAdminProfile(userIdOrAdminId: string) {
    const normalizedId = userIdOrAdminId?.trim();
    if (!normalizedId) {
      throw new BadRequestException("User id is required");
    }

    const user = await this.prisma.user.findUnique({
      where: { id: normalizedId },
      select: {
        id: true,
        phone: true,
        gender: true,
        userableType: true,
        userableId: true,
        status: true,
        createdAt: true,
      },
    });

    if (user) {
      if (user.userableType !== "ADMIN") {
        throw new NotFoundException("Admin not found");
      }

      const adminByUser = await this.prisma.admin.findUnique({
        where: { id: user.userableId },
      });
      if (!adminByUser) throw new NotFoundException("Admin not found");
      return {
        ...adminByUser,
        user,
      };
    }

    const admin = await this.prisma.admin.findUnique({
      where: { id: normalizedId },
    });
    if (!admin) throw new NotFoundException("Admin not found");

    const userByAdmin = await this.prisma.user.findFirst({
      where: {
        userableType: "ADMIN",
        userableId: admin.id,
      },
      select: {
        id: true,
        phone: true,
        gender: true,
        userableType: true,
        userableId: true,
        status: true,
        createdAt: true,
      },
    });

    return {
      ...admin,
      user: userByAdmin,
    };
  }

  async updateUserStatus(userId: string, status: AllowedUserStatus) {
    return this.usersService.updateUserStatus(userId, status);
  }

  async updateUserPassword(userNumber: string, password: string) {
    const normalizedUserNumber = userNumber?.trim();
    if (!normalizedUserNumber) {
      throw new BadRequestException("User number is required");
    }

    const resolvedPassword = password?.trim();
    if (!resolvedPassword || resolvedPassword.length < 8) {
      throw new BadRequestException("Password must be at least 8 characters");
    }

    const user = await this.prisma.user.findUnique({
      where: { phone: normalizedUserNumber },
      select: {
        id: true,
      },
    });

    if (!user) throw new NotFoundException("User not found");

    const hashedPassword = await bcrypt.hash(resolvedPassword, 10);

    return this.prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
      select: {
        id: true,
        phone: true,
        userableType: true,
        userableId: true,
        status: true,
        createdAt: true,
      },
    });
  }

  async getUsersDirectory(query: UsersDirectoryQueryDto) {
    const search = query.search?.trim();
    const pagination = this.normalizePagination(query.page, query.limit);

    if (query.type === UsersDirectoryType.TEACHER) {
      const where: Prisma.TeacherWhereInput = {
        ...(search
          ? {
              name: {
                contains: search,
                mode: "insensitive" as const,
              },
            }
          : {}),
        ...(query.universityId
          ? {
              affiliations: {
                some: {
                  universityId: query.universityId,
                },
              },
            }
          : {}),
      };

      const [teachers, total] = await Promise.all([
        this.prisma.teacher.findMany({
          where,
          skip: pagination.skip,
          take: pagination.take,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            name: true,
            image: true,
            likesCount: true,
            _count: {
              select: {
                courses: true,
              },
            },
          },
        }),
        this.prisma.teacher.count({ where }),
      ]);

      const teacherIds = teachers.map((teacher) => teacher.id);
      const users = await this.prisma.user.findMany({
        where: {
          userableType: "TEACHER",
          userableId: { in: teacherIds },
        },
        select: {
          userableId: true,
          status: true,
        },
      });

      const statusByTeacherId = new Map(
        users.map((user) => [user.userableId, user.status]),
      );

      const likes = query.studentId
        ? await this.prisma.teacherLike.findMany({
            where: {
              studentId: query.studentId,
              teacherId: { in: teacherIds },
            },
            select: {
              teacherId: true,
            },
          })
        : [];

      const likedTeacherIds = new Set(likes.map((like) => like.teacherId));

      return {
        type: UsersDirectoryType.TEACHER,
        pagination: this.buildPagination(
          pagination.page,
          pagination.limit,
          total,
        ),
        items: teachers.map((teacher) => ({
          id: teacher.id,
          name: teacher.name,
          image: teacher.image,
          status: statusByTeacherId.get(teacher.id) ?? null,
          likesCount: teacher.likesCount,
          isLikedByMe: likedTeacherIds.has(teacher.id),
          coursesCount: teacher._count.courses,
        })),
      };
    }

    const studentPhoneMatchedIds = search
      ? await this.prisma.user.findMany({
          where: {
            userableType: "STUDENT",
            phone: {
              contains: search,
              mode: "insensitive",
            },
          },
          select: {
            userableId: true,
          },
        })
      : [];

    const where: Prisma.StudentWhereInput = {
      ...(query.universityId
        ? {
            enrollments: {
              some: {
                isActive: true,
                universityId: query.universityId,
              },
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              {
                name: {
                  contains: search,
                  mode: "insensitive" as const,
                },
              },
              {
                enrollments: {
                  some: {
                    isActive: true,
                    universityNumber: {
                      contains: search,
                      mode: "insensitive" as const,
                    },
                  },
                },
              },
              ...(studentPhoneMatchedIds.length
                ? [
                    {
                      id: {
                        in: studentPhoneMatchedIds.map(
                          (item) => item.userableId,
                        ),
                      },
                    },
                  ]
                : []),
            ],
          }
        : {}),
    };

    const [students, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          enrollments: {
            where: { isActive: true },
            take: 1,
            select: {
              university: {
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
            },
          },
        },
      }),
      this.prisma.student.count({ where }),
    ]);

    const studentIds = students.map((student) => student.id);
    const users = await this.prisma.user.findMany({
      where: {
        userableType: "STUDENT",
        userableId: { in: studentIds },
      },
      select: {
        userableId: true,
        status: true,
      },
    });

    const statusByStudentId = new Map(
      users.map((user) => [user.userableId, user.status]),
    );

    return {
      type: UsersDirectoryType.STUDENT,
      pagination: this.buildPagination(
        pagination.page,
        pagination.limit,
        total,
      ),
      items: students.map((student) => {
        const enrollment = student.enrollments?.[0] ?? null;
        return {
          id: student.id,
          name: student.name,
          status: statusByStudentId.get(student.id) ?? null,
          university: enrollment?.university
            ? {
                id: enrollment.university.id,
                name: enrollment.university.name,
              }
            : null,
          department: enrollment?.department
            ? {
                id: enrollment.department.id,
                name: enrollment.department.name,
              }
            : null,
        };
      }),
    };
  }

  async searchSubjects(name?: string) {
    return this.prisma.subject.findMany({
      where: {
        isProgram: false,
        ...(name
          ? {
              subjectName: {
                contains: name,
                mode: "insensitive",
              },
            }
          : {}),
      },
      select: {
        id: true,
        subjectName: true,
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
      },
      orderBy: {
        subjectName: "asc",
      },
    });
  }

  async searchPrograms(name?: string) {
    return this.prisma.subject.findMany({
      where: {
        isProgram: true,
        ...(name
          ? {
              subjectName: {
                contains: name,
                mode: "insensitive",
              },
            }
          : {}),
      },
      select: {
        id: true,
        subjectName: true,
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
      },
      orderBy: {
        subjectName: "asc",
      },
    });
  }

  async searchStudents(query?: string) {
    const searchQuery = query?.trim();
    if (!searchQuery) {
      return [];
    }

    const students = await this.prisma.student.findMany({
      where: {
        OR: [
          {
            enrollments: {
              some: {
                isActive: true,
                universityNumber: {
                  contains: searchQuery,
                  mode: "insensitive",
                },
              },
            },
          },
          {
            name: {
              contains: searchQuery,
              mode: "insensitive",
            },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityNumber: true,
            university: {
              select: {
                id: true,
                name: true,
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
              select: {
                id: true,
                academicYear: {
                  select: {
                    id: true,
                    yearName: true,
                    yearNumber: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    // Also search by phone in User table
    const phoneUsers = await this.prisma.user.findMany({
      where: {
        userableType: "STUDENT",
        phone: {
          contains: searchQuery,
          mode: "insensitive",
        },
      },
      select: {
        userableId: true,
        phone: true,
      },
    });

    const studentIdsFromPhone = new Set(phoneUsers.map((u) => u.userableId));
    const phoneSearchResults = await this.prisma.student.findMany({
      where: {
        id: {
          in: Array.from(studentIdsFromPhone),
        },
      },
      select: {
        id: true,
        name: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityNumber: true,
            university: {
              select: {
                id: true,
                name: true,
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
              select: {
                id: true,
                academicYear: {
                  select: {
                    id: true,
                    yearName: true,
                    yearNumber: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    // Merge results and remove duplicates
    const combined = [...students, ...phoneSearchResults];
    const uniqueMap = new Map(combined.map((s) => [s.id, s]));
    return Array.from(uniqueMap.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((student) => this.mapStudentWithActiveEnrollment(student));
  }

  /**
   * API compatibility: academic fields used to live on Student. Responses
   * expose them flat, mapped from the student's active enrollment.
   */
  private mapStudentWithActiveEnrollment<
    T extends {
      id: string;
      name: string;
      enrollments?: Array<{
        universityNumber: string | null;
        university: { id: string; name: string } | null;
        college: { id: string; name: string } | null;
        department: { id: string; name: string } | null;
        collegeYear?: {
          id: string;
          academicYear: {
            id: string;
            yearName: string;
            yearNumber: number;
          } | null;
        } | null;
      }> | null;
    },
  >(student: T) {
    const enrollment = student.enrollments?.[0] ?? null;
    return {
      ...student,
      enrollments: undefined,
      universityNumber: enrollment?.universityNumber ?? null,
      university: enrollment?.university ?? null,
      college: enrollment?.college ?? null,
      department: enrollment?.department ?? null,
      collegeYear: enrollment?.collegeYear ?? null,
    };
  }

  async getSubjectsByCollegeId(collegeId: string) {
    return this.prisma.subject.findMany({
      where: {
        collegeId,
        isProgram: false,
      },
      select: {
        id: true,
        subjectName: true,
        imageUrl: true,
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
          select: {
            id: true,
            academicYear: {
              select: {
                id: true,
                yearName: true,
                yearNumber: true,
              },
            },
          },
        },
        season: {
          select: {
            id: true,
            seasonName: true,
            seasonNumber: true,
          },
        },
      },
      orderBy: {
        subjectName: "asc",
      },
    });
  }

  async getSubjectsByDepartmentId(departmentId: string) {
    return this.prisma.subject.findMany({
      where: {
        departmentId,
        isProgram: false,
      },
      select: {
        id: true,
        subjectName: true,
        imageUrl: true,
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
          select: {
            id: true,
            academicYear: {
              select: {
                id: true,
                yearName: true,
                yearNumber: true,
              },
            },
          },
        },
        season: {
          select: {
            id: true,
            seasonName: true,
            seasonNumber: true,
          },
        },
      },
      orderBy: {
        subjectName: "asc",
      },
    });
  }

  async getProgramsByCollegeId(collegeId: string) {
    return this.prisma.subject.findMany({
      where: {
        collegeId,
        isProgram: true,
      },
      select: {
        id: true,
        subjectName: true,
        imageUrl: true,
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
          select: {
            id: true,
            academicYear: {
              select: {
                id: true,
                yearName: true,
                yearNumber: true,
              },
            },
          },
        },
        season: {
          select: {
            id: true,
            seasonName: true,
            seasonNumber: true,
          },
        },
      },
      orderBy: {
        subjectName: "asc",
      },
    });
  }

  async getSubjectTeachers(subjectId: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
      select: {
        id: true,
        subjectName: true,
        isProgram: true,
      },
    });

    if (!subject)
      throw new NotFoundException(
        "المادة/البرنامج غير موجود",
      );

    const permissions = await this.prisma.teacherSubjectPermission.findMany({
      where: { subjectId },
      include: {
        teacher: {
          select: {
            id: true,
            name: true,
            image: true,
            description: true,
            _count: {
              select: {
                courses: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    const teacherIds = permissions.map((permission) => permission.teacherId);
    const users = teacherIds.length
      ? await this.prisma.user.findMany({
          where: {
            userableType: "TEACHER",
            userableId: { in: teacherIds },
          },
          select: {
            userableId: true,
            status: true,
          },
        })
      : [];

    const statusByTeacherId = new Map(
      users.map((user) => [user.userableId, user.status]),
    );

    return {
      subject: {
        id: subject.id,
        name: subject.subjectName,
        isProgram: subject.isProgram,
      },
      teachers: permissions.map((permission) => ({
        id: permission.teacher.id,
        name: permission.teacher.name,
        image: permission.teacher.image,
        description: permission.teacher.description,
        coursesCount: permission.teacher._count.courses,
        status: statusByTeacherId.get(permission.teacher.id) ?? null,
        assignedAt: permission.createdAt,
      })),
    };
  }

  async getAvailableTeachersForSubject(subjectId: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
      select: {
        id: true,
        collegeId: true,
        departmentId: true,
        isProgram: true,
      },
    });

    if (!subject)
      throw new NotFoundException(
        "المادة/البرنامج غير موجود",
      );

    const assigned = await this.prisma.teacherSubjectPermission.findMany({
      where: { subjectId },
      select: { teacherId: true },
    });

    const assignedIds = new Set(assigned.map((a) => a.teacherId));

    const whereAffiliation: any = {
      ...(subject.collegeId ? { collegeId: subject.collegeId } : {}),
      ...(subject.departmentId
        ? {
            OR: [
              { departmentId: subject.departmentId },
              { departmentId: null },
            ],
          }
        : {}),
    };

    const teachers = await this.prisma.teacher.findMany({
      where: {
        affiliations: {
          some: whereAffiliation,
        },
      },
      select: {
        id: true,
        name: true,
        image: true,
        description: true,
        affiliations: {
          select: {
            university: { select: { id: true, name: true } },
            college: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } },
          },
        },
        _count: { select: { courses: true } },
      },
      orderBy: { name: "asc" },
    });

    const teacherIds = teachers.map((t) => t.id);
    const users = teacherIds.length
      ? await this.prisma.user.findMany({
          where: { userableType: "TEACHER", userableId: { in: teacherIds } },
          select: { userableId: true, status: true },
        })
      : [];

    const statusById = new Map(users.map((u) => [u.userableId, u.status]));

    return teachers
      .filter((t) => !assignedIds.has(t.id))
      .map((t) => ({
        id: t.id,
        name: t.name,
        image: t.image,
        description: t.description,
        affiliations: t.affiliations.map((a) => ({
          university: a.university,
          college: a.college,
          department: a.department ?? null,
        })),
        coursesCount: t._count.courses,
        status: statusById.get(t.id) ?? null,
      }));
  }

  async assignTeacherToSubject(subjectId: string, teacherId: string) {
    const [subject, teacher] = await this.prisma.$transaction([
      this.prisma.subject.findUnique({
        where: { id: subjectId },
        select: {
          id: true,
          subjectName: true,
          isProgram: true,
        },
      }),
      this.prisma.teacher.findUnique({
        where: { id: teacherId },
        select: {
          id: true,
          name: true,
        },
      }),
    ]);

    if (!subject)
      throw new NotFoundException(
        "المادة/البرنامج غير موجود",
      );
    if (!teacher)
      throw new NotFoundException("الأستاذ غير موجود");

    const existing = await this.prisma.teacherSubjectPermission.findUnique({
      where: {
        teacherId_subjectId: {
          teacherId,
          subjectId,
        },
      },
      select: {
        teacherId: true,
        subjectId: true,
        createdAt: true,
      },
    });

    if (existing) {
      return {
        assigned: false,
        message:
          "الأستاذ مرتبط مسبقاً بهذه المادة/البرنامج",
        subject: {
          id: subject.id,
          name: subject.subjectName,
          isProgram: subject.isProgram,
        },
        teacher: {
          id: teacher.id,
          name: teacher.name,
        },
        assignedAt: existing.createdAt,
      };
    }

    const permission = await this.prisma.teacherSubjectPermission.create({
      data: {
        teacherId,
        subjectId,
      },
      select: {
        createdAt: true,
      },
    });

    return {
      assigned: true,
      subject: {
        id: subject.id,
        name: subject.subjectName,
        isProgram: subject.isProgram,
      },
      teacher: {
        id: teacher.id,
        name: teacher.name,
      },
      assignedAt: permission.createdAt,
    };
  }

  async removeTeacherFromSubject(subjectId: string, teacherId: string) {
    const [subject, teacher] = await this.prisma.$transaction([
      this.prisma.subject.findUnique({
        where: { id: subjectId },
        select: {
          id: true,
          subjectName: true,
          isProgram: true,
        },
      }),
      this.prisma.teacher.findUnique({
        where: { id: teacherId },
        select: {
          id: true,
          name: true,
        },
      }),
    ]);

    if (!subject)
      throw new NotFoundException(
        "المادة/البرنامج غير موجود",
      );
    if (!teacher)
      throw new NotFoundException("الأستاذ غير موجود");

    const removed = await this.prisma.teacherSubjectPermission.deleteMany({
      where: {
        subjectId,
        teacherId,
      },
    });

    if (!removed.count) {
      throw new NotFoundException(
        "الأستاذ غير مرتبط بهذه المادة/البرنامج",
      );
    }

    return {
      removed: true,
      subject: {
        id: subject.id,
        name: subject.subjectName,
        isProgram: subject.isProgram,
      },
      teacher: {
        id: teacher.id,
        name: teacher.name,
      },
    };
  }

  async getTeacherAllowedSubjects(teacherId: string) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id: teacherId },
      select: {
        id: true,
        name: true,
      },
    });

    if (!teacher)
      throw new NotFoundException("الأستاذ غير موجود");

    const permissions = await this.prisma.teacherSubjectPermission.findMany({
      where: { teacherId },
      include: {
        subject: {
          select: {
            id: true,
            subjectName: true,
            isProgram: true,
            imageUrl: true,
            collegeId: true,
            collegeYearId: true,
            seasonId: true,
            departmentId: true,
            collegeYear: {
              select: {
                id: true,
                academicYear: {
                  select: {
                    id: true,
                    yearName: true,
                    yearNumber: true,
                  },
                },
              },
            },
            season: {
              select: {
                id: true,
                seasonName: true,
                seasonNumber: true,
              },
            },
          },
        },
      },
      orderBy: [{ subject: { subjectName: "asc" } }],
    });

    return {
      teacher,
      subjects: permissions.map((permission) => ({
        id: permission.subject.id,
        subjectName: permission.subject.subjectName,
        isProgram: permission.subject.isProgram,
        imageUrl: permission.subject.imageUrl,
        collegeId: permission.subject.collegeId,
        collegeYearId: permission.subject.collegeYearId,
        seasonId: permission.subject.seasonId,
        departmentId: permission.subject.departmentId,
        assignedAt: permission.createdAt,
        season: permission.subject.season
          ? {
              id: permission.subject.season.id,
              name: permission.subject.season.seasonName,
              number: permission.subject.season.seasonNumber,
            }
          : null,
        academicYear: permission.subject.collegeYear?.academicYear
          ? {
              id: permission.subject.collegeYear.academicYear.id,
              name: permission.subject.collegeYear.academicYear.yearName,
              number: permission.subject.collegeYear.academicYear.yearNumber,
            }
          : null,
      })),
    };
  }

  async getTeachersByUniversityId(universityId: string) {
    return this.prisma.teacher.findMany({
      where: {
        affiliations: {
          some: {
            universityId,
          },
        },
      },
      select: {
        id: true,
        name: true,
        description: true,
        image: true,
        likesCount: true,
        _count: {
          select: {
            courses: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });
  }

  async getStudentsByUniversityId(universityId: string) {
    const students = await this.prisma.student.findMany({
      where: {
        enrollments: {
          some: {
            isActive: true,
            universityId,
          },
        },
      },
      select: {
        id: true,
        name: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityNumber: true,
            university: {
              select: {
                id: true,
                name: true,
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
              select: {
                id: true,
                academicYear: {
                  select: {
                    id: true,
                    yearName: true,
                    yearNumber: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    return students.map((student) =>
      this.mapStudentWithActiveEnrollment(student),
    );
  }

  async getTeachersByCollegeId(collegeId: string) {
    return this.prisma.teacher.findMany({
      where: {
        affiliations: {
          some: {
            collegeId,
          },
        },
      },
      select: {
        id: true,
        name: true,
        description: true,
        image: true,
        likesCount: true,
        _count: {
          select: {
            courses: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });
  }

  async getTeachersByDepartmentId(departmentId: string) {
    return this.prisma.teacher.findMany({
      where: {
        affiliations: {
          some: {
            departmentId,
          },
        },
      },
      select: {
        id: true,
        name: true,
        description: true,
        image: true,
        likesCount: true,
        _count: {
          select: {
            courses: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });
  }

  async getYearsOfCollege(collegeId: string) {
    return this.prisma.academicYear.findMany({
      where: {
        collegeYears: {
          some: {
            collegeId,
          },
        },
      },
      select: {
        id: true,
        yearNumber: true,
        yearName: true,
      },
      orderBy: {
        yearNumber: "asc",
      },
    });
  }

  async getDashboardSubjectCourses(
    subjectId?: string,
    universityId?: string,
    page?: number,
    limit?: number,
  ) {
    const pagination = this.normalizePagination(page, limit);
    let subject: { id: string; name: string } | null = null;
    if (subjectId) {
      const foundSubject = await this.prisma.subject.findFirst({
        where: {
          id: subjectId,
          isProgram: false,
          ...(universityId ? { college: { universityId } } : {}),
        },
        select: {
          id: true,
          subjectName: true,
        },
      });

      if (!foundSubject)
        throw new NotFoundException("المادة غير موجودة");
      subject = {
        id: foundSubject.id,
        name: foundSubject.subjectName,
      };
    }

    const where: Prisma.CourseWhereInput = {
      ...(universityId ? { universityId } : {}),
      subject: {
        isProgram: false,
        ...(subjectId ? { id: subjectId } : {}),
      },
    };

    const [courses, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        include: {
          subject: {
            select: {
              id: true,
              subjectName: true,
            },
          },
          collegeYear: { include: { academicYear: true } },
          season: true,
          teacher: true,
          _count: { select: { subscriptions: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.course.count({ where }),
    ]);
    const coursesWithDurations = await this.withCourseDurations(courses);

    return {
      subject,
      courses: {
        data: coursesWithDurations.map((course) => ({
          ...this.buildCourseCardWithTeacher(course),
          subject: course.subject
            ? {
                id: course.subject.id,
                name: course.subject.subjectName,
              }
            : null,
        })),
        pagination: this.buildPagination(
          pagination.page,
          pagination.limit,
          total,
        ),
      },
    };
  }

  async getDashboardProgramCourses(
    programId?: string,
    universityId?: string,
    page?: number,
    limit?: number,
  ) {
    const pagination = this.normalizePagination(page, limit);
    let program: { id: string; name: string } | null = null;
    if (programId) {
      const foundProgram = await this.prisma.subject.findFirst({
        where: {
          id: programId,
          isProgram: true,
          ...(universityId ? { college: { universityId } } : {}),
        },
        select: {
          id: true,
          subjectName: true,
        },
      });

      if (!foundProgram)
        throw new NotFoundException("البرنامج غير موجود");
      program = {
        id: foundProgram.id,
        name: foundProgram.subjectName,
      };
    }

    const where: Prisma.CourseWhereInput = {
      ...(universityId ? { universityId } : {}),
      subject: {
        isProgram: true,
        ...(programId ? { id: programId } : {}),
      },
    };

    const [courses, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        include: {
          subject: {
            select: {
              id: true,
              subjectName: true,
            },
          },
          collegeYear: { include: { academicYear: true } },
          season: true,
          teacher: true,
          _count: { select: { subscriptions: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.course.count({ where }),
    ]);
    const coursesWithDurations = await this.withCourseDurations(courses);

    return {
      program,
      courses: {
        data: coursesWithDurations.map((course) => ({
          ...this.buildCourseCardWithTeacher(course),
          program: course.subject
            ? {
                id: course.subject.id,
                name: course.subject.subjectName,
              }
            : null,
        })),
        pagination: this.buildPagination(
          pagination.page,
          pagination.limit,
          total,
        ),
      },
    };
  }

  async getCoursesOfSubject(subjectId: string) {
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
      select: { id: true, subjectName: true, isProgram: true },
    });
    if (!subject)
      throw new NotFoundException(
        "المادة/البرنامج غير موجود",
      );

    const courses = await this.prisma.course.findMany({
      where: { subjectId },
      include: {
        teacher: { select: { id: true, name: true, image: true } },
        subject: { select: { id: true, subjectName: true, isProgram: true } },
        college: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        season: { select: { id: true, seasonName: true, seasonNumber: true } },
        collegeYear: { include: { academicYear: true } },
        category: { select: { id: true, name: true, isProgram: true } },
        _count: { select: { subscriptions: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const coursesWithDurations = await this.withCourseDurations(courses);

    return {
      subject: {
        id: subject.id,
        name: subject.subjectName,
        isProgram: subject.isProgram,
      },
      courses: coursesWithDurations.map((course) =>
        this.buildCourseCardWithTeacher(course),
      ),
    };
  }

  async getCoursesOfProgram(programId: string) {
    // program is stored in subjects with isProgram = true
    const program = await this.prisma.subject.findUnique({
      where: { id: programId },
      select: { id: true, subjectName: true, isProgram: true },
    });
    if (!program)
      throw new NotFoundException("البرنامج غير موجود");

    const courses = await this.prisma.course.findMany({
      where: { subjectId: programId },
      include: {
        teacher: { select: { id: true, name: true, image: true } },
        subject: { select: { id: true, subjectName: true, isProgram: true } },
        college: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        season: { select: { id: true, seasonName: true, seasonNumber: true } },
        collegeYear: { include: { academicYear: true } },
        category: { select: { id: true, name: true, isProgram: true } },
        _count: { select: { subscriptions: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const coursesWithDurations = await this.withCourseDurations(courses);

    return {
      program: { id: program.id, name: program.subjectName },
      courses: coursesWithDurations.map((course) =>
        this.buildCourseCardWithTeacher(course),
      ),
    };
  }

  async getCoursesOfTeacher(teacherId: string, status?: "active" | "expired") {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id: teacherId },
      select: { id: true, name: true },
    });
    if (!teacher)
      throw new NotFoundException("الأستاذ غير موجود");

    const now = new Date();
    const statusFilter: Prisma.CourseWhereInput =
      status === "active"
        ? {
            status: "APPROVED",
            OR: [{ expiresAt: null }, { expiresAt: { gte: now } }],
          }
        : status === "expired"
          ? {
              status: "APPROVED",
              expiresAt: { lt: now },
            }
          : {};

    const courses = await this.prisma.course.findMany({
      where: {
        teacherId,
        ...statusFilter,
      },
      include: {
        teacher: {
          select: { id: true, name: true, image: true, instagramUrl: true },
        },
        subject: { select: { id: true, subjectName: true, isProgram: true } },
        college: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        season: { select: { id: true, seasonName: true, seasonNumber: true } },
        collegeYear: { include: { academicYear: true } },
        category: { select: { id: true, name: true, isProgram: true } },
        _count: { select: { subscriptions: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const coursesWithDurations = await this.withCourseDurations(courses);

    return {
      teacher: { id: teacher.id, name: teacher.name },
      filters: {
        status: status ?? null,
      },
      courses: coursesWithDurations.map((course) => ({
        ...this.buildCourseCardWithTeacher(course),
        approverAt: course.approvedAt ?? null,
      })),
    };
  }

  async getCoursesOfStudent(studentId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        name: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityNumber: true,
            college: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!student) throw new NotFoundException("الطالب غير موجود");

    const enrollment = student.enrollments?.[0] ?? null;

    const subs = await this.prisma.studentSubscription.findMany({
      where: { studentId },
      include: {
        course: {
          include: {
            teacher: {
              select: { id: true, name: true, image: true, instagramUrl: true },
            },
            subject: {
              select: { id: true, subjectName: true, isProgram: true },
            },
            college: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } },
            season: {
              select: { id: true, seasonName: true, seasonNumber: true },
            },
            collegeYear: { include: { academicYear: true } },
            category: { select: { id: true, name: true, isProgram: true } },
            _count: { select: { subscriptions: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    const coursesWithDurations = await this.withCourseDurations(
      subs.map((subscription) => subscription.course),
    );

    return {
      student: {
        id: student.id,
        name: student.name,
        universityNumber: enrollment?.universityNumber ?? null,
        college: enrollment?.college ?? null,
      },
      courses: subs.map((s, index) => ({
        ...this.buildCourseCardWithTeacher(coursesWithDurations[index]),
        subscribedAt: s.createdAt,
      })),
    };
  }

  async searchCourses(
    name?: string,
    relatedTo?: "subject" | "program",
    status: "active" | "expired" | "deleted" | "pending" = "pending",
  ) {
    const now = new Date();

    const courses = await this.prisma.course.findMany({
      where: {
        ...(name
          ? {
              name: {
                contains: name,
                mode: "insensitive",
              },
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        teacher: {
          select: {
            id: true,
            name: true,
          },
        },
        subject: {
          select: {
            id: true,
            subjectName: true,
            isProgram: true,
          },
        },
        category: {
          select: {
            id: true,
            name: true,
            isProgram: true,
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
      },
      orderBy: { createdAt: "desc" },
    });

    const mapped = courses.map((course) => {
      const resolvedIsProgram =
        course.subject?.isProgram ?? course.category?.isProgram ?? false;

      const relationType = resolvedIsProgram ? "program" : "subject";

      return {
        id: course.id,
        name: course.name,
        teacherId: course.teacher?.id ?? null,
        teacherName: course.teacher?.name ?? null,
        status: course.status,
        expiresAt: course.expiresAt,
        relatedTo: relationType,
        subjectOrProgramName:
          course.subject?.subjectName ?? course.category?.name ?? null,
        college: course.college,
        department: course.department,
        createdAt: course.createdAt,
      };
    });

    const filtered = relatedTo
      ? mapped.filter((course) => course.relatedTo === relatedTo)
      : mapped;

    const activeCourses = filtered.filter(
      (course) =>
        course.status === "APPROVED" &&
        (!course.expiresAt || new Date(course.expiresAt) >= now),
    );

    const expiredCourses = filtered.filter(
      (course) =>
        course.status === "APPROVED" &&
        !!course.expiresAt &&
        new Date(course.expiresAt) < now,
    );

    const deletedCourses = filtered.filter(
      (course) => course.status === "REJECTED",
    );
    const pendingCourses = filtered.filter(
      (course) => course.status === "PENDING",
    );

    const statusMap = {
      active: activeCourses,
      expired: expiredCourses,
      deleted: deletedCourses,
      pending: pendingCourses,
    };

    const items = statusMap[status] ?? activeCourses;

    return {
      tabs: {
        activeCourses: activeCourses.length,
        expiredCourses: expiredCourses.length,
        deletedCourses: deletedCourses.length,
        pendingCourses: pendingCourses.length,
      },
      filters: {
        name: name ?? null,
        relatedTo: relatedTo ?? null,
        status,
      },
      items,
    };
  }

  async getRevenue(query: AdminRevenueQueryDto = {}) {
    const revenueFilters = {
      courseId: query.courseId,
      universityId: query.universityId,
      collegeId: query.collegeId,
      year: query.year,
      month: query.month,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
    };
    const [transactions, selectedCourse] = await Promise.all([
      this.revenueService.findTransactions(revenueFilters),
      query.courseId
        ? this.prisma.course.findUnique({
            where: { id: query.courseId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
    ]);
    const invoice = this.revenueService.buildInvoiceFromTransactions(
      transactions,
      revenueFilters,
      selectedCourse ? [selectedCourse] : [],
      await this.revenueService.findCodeGroupNames(transactions),
    );

    const round = (value: number) =>
      Math.round((value + Number.EPSILON) * 100) / 100;
    const monthFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Damascus",
      year: "numeric",
      month: "numeric",
    });
    const periodYearsMap = new Map<
      number,
      Map<
        number,
        {
          subscribersCount: number;
          totalRevenue: number;
          platformRevenue: number;
          teacherRevenue: number;
        }
      >
    >();

    for (const transaction of transactions) {
      const dateParts = monthFormatter.formatToParts(transaction.purchasedAt);
      const yearKey = Number(
        dateParts.find((part) => part.type === "year")?.value,
      );
      const monthKey = Number(
        dateParts.find((part) => part.type === "month")?.value,
      );
      const price = Number(transaction.finalPrice);
      const teacherShare = Number(transaction.teacherRevenue);
      const platformShare = Number(transaction.platformRevenue);

      if (!periodYearsMap.has(yearKey)) {
        periodYearsMap.set(yearKey, new Map());
      }

      const monthMap = periodYearsMap.get(yearKey)!;
      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, {
          subscribersCount: 0,
          totalRevenue: 0,
          platformRevenue: 0,
          teacherRevenue: 0,
        });
      }

      const monthSummary = monthMap.get(monthKey)!;
      monthSummary.subscribersCount += 1;
      monthSummary.totalRevenue += price;
      monthSummary.platformRevenue += platformShare;
      monthSummary.teacherRevenue += teacherShare;
    }

    const years = Array.from(periodYearsMap.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([periodYear, monthsMap]) => ({
        year: periodYear,
        months: Array.from(monthsMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([periodMonth, monthSummary]) => ({
            month: periodMonth,
            subscribersCount: monthSummary.subscribersCount,
            totalRevenue: round(monthSummary.totalRevenue),
            platformRevenue: round(monthSummary.platformRevenue),
            teacherRevenue: round(monthSummary.teacherRevenue),
          })),
      }));

    if (query.collegeId) {
      let totalRevenue = 0;
      let platformRevenue = 0;
      let teacherRevenue = 0;

      for (const transaction of transactions) {
        totalRevenue += Number(transaction.finalPrice);
        teacherRevenue += Number(transaction.teacherRevenue);
        platformRevenue += Number(transaction.platformRevenue);
      }

      const firstTransaction = transactions[0] ?? null;

      return {
        filters: {
          courseId: query.courseId ?? null,
          universityId:
            query.universityId ?? firstTransaction?.universityId ?? null,
          universityName: firstTransaction?.universityName ?? null,
          collegeId: query.collegeId,
          collegeName: firstTransaction?.collegeName ?? null,
          year: query.year ?? null,
          month: query.month ?? null,
          dateFrom: query.dateFrom ?? null,
          dateTo: query.dateTo ?? null,
        },
        subscribersCount: transactions.length,
        totalRevenue: round(totalRevenue),
        platformRevenue: round(platformRevenue),
        teacherRevenue: round(teacherRevenue),
        years,
        invoice,
      };
    }

    if (query.universityId) {
      const collegeMap = new Map<
        string,
        {
          collegeName: string;
          subscribersCount: number;
          totalRevenue: number;
          platformRevenue: number;
          teacherRevenue: number;
        }
      >();

      let grandTotal = 0;
      let grandPlatform = 0;
      let grandTeacher = 0;

      for (const transaction of transactions) {
        const price = Number(transaction.finalPrice);
        const teacherShare = Number(transaction.teacherRevenue);
        const platformShare = Number(transaction.platformRevenue);

        grandTotal += price;
        grandPlatform += platformShare;
        grandTeacher += teacherShare;

        const collegeId = transaction.collegeId;
        if (!collegeId) continue;

        const existing = collegeMap.get(collegeId);
        if (existing) {
          existing.subscribersCount += 1;
          existing.totalRevenue += price;
          existing.platformRevenue += platformShare;
          existing.teacherRevenue += teacherShare;
        } else {
          collegeMap.set(collegeId, {
            collegeName: transaction.collegeName ?? "Unknown",
            subscribersCount: 1,
            totalRevenue: price,
            platformRevenue: platformShare,
            teacherRevenue: teacherShare,
          });
        }
      }

      const colleges = Array.from(collegeMap.entries())
        .map(([collegeId, data]) => ({
          collegeId,
          collegeName: data.collegeName,
          subscribersCount: data.subscribersCount,
          totalRevenue: round(data.totalRevenue),
          platformRevenue: round(data.platformRevenue),
          teacherRevenue: round(data.teacherRevenue),
        }))
        .sort((a, b) => b.totalRevenue - a.totalRevenue);

      return {
        filters: {
          courseId: query.courseId ?? null,
          universityId: query.universityId,
          universityName: transactions[0]?.universityName ?? null,
          collegeId: null,
          year: query.year ?? null,
          month: query.month ?? null,
          dateFrom: query.dateFrom ?? null,
          dateTo: query.dateTo ?? null,
        },
        summary: {
          subscribersCount: transactions.length,
          totalRevenue: round(grandTotal),
          platformRevenue: round(grandPlatform),
          teacherRevenue: round(grandTeacher),
        },
        years,
        colleges,
        invoice,
      };
    }

    const universityMap = new Map<
      string,
      {
        universityName: string;
        subscribersCount: number;
        totalRevenue: number;
        platformRevenue: number;
        teacherRevenue: number;
      }
    >();

    let grandTotal = 0;
    let grandPlatform = 0;
    let grandTeacher = 0;

    for (const transaction of transactions) {
      const price = Number(transaction.finalPrice);
      const teacherShare = Number(transaction.teacherRevenue);
      const platformShare = Number(transaction.platformRevenue);

      grandTotal += price;
      grandPlatform += platformShare;
      grandTeacher += teacherShare;

      const universityId = transaction.universityId;
      if (!universityId) continue;

      const existing = universityMap.get(universityId);
      if (existing) {
        existing.subscribersCount += 1;
        existing.totalRevenue += price;
        existing.platformRevenue += platformShare;
        existing.teacherRevenue += teacherShare;
      } else {
        universityMap.set(universityId, {
          universityName: transaction.universityName ?? "Unknown",
          subscribersCount: 1,
          totalRevenue: price,
          platformRevenue: platformShare,
          teacherRevenue: teacherShare,
        });
      }
    }

    const universities = Array.from(universityMap.entries())
      .map(([universityId, data]) => ({
        universityId,
        universityName: data.universityName,
        subscribersCount: data.subscribersCount,
        totalRevenue: round(data.totalRevenue),
        platformRevenue: round(data.platformRevenue),
        teacherRevenue: round(data.teacherRevenue),
      }))
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    return {
      filters: {
        courseId: query.courseId ?? null,
        universityId: null,
        collegeId: null,
        year: query.year ?? null,
        month: query.month ?? null,
        dateFrom: query.dateFrom ?? null,
        dateTo: query.dateTo ?? null,
      },
      summary: {
        subscribersCount: transactions.length,
        totalRevenue: round(grandTotal),
        platformRevenue: round(grandPlatform),
        teacherRevenue: round(grandTeacher),
      },
      years,
      universities,
      invoice,
    };
  }

  async getStudentProfile(studentIdOrUniversityNumber: string) {
    const now = new Date();

    const student = await this.prisma.student.findFirst({
      where: {
        OR: [
          { id: studentIdOrUniversityNumber },
          {
            enrollments: {
              some: {
                isActive: true,
                universityNumber: studentIdOrUniversityNumber,
              },
            },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        createdAt: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityNumber: true,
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
              select: {
                id: true,
                academicYear: {
                  select: { id: true, yearName: true, yearNumber: true },
                },
              },
            },
          },
        },
        subscriptions: {
          select: {
            course: {
              select: {
                id: true,
                name: true,
                duration: true,
                status: true,
                expiresAt: true,
                teacher: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
                season: {
                  select: {
                    id: true,
                    seasonName: true,
                    seasonNumber: true,
                  },
                },
                category: {
                  select: {
                    id: true,
                    name: true,
                    isProgram: true,
                  },
                },
                collegeYear: {
                  select: {
                    id: true,
                    academicYear: {
                      select: {
                        id: true,
                        yearName: true,
                        yearNumber: true,
                      },
                    },
                  },
                },
                _count: {
                  select: {
                    subscriptions: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!student) throw new NotFoundException("Student not found");

    const studentUser = await this.prisma.user.findFirst({
      where: {
        userableType: "STUDENT",
        userableId: student.id,
      },
      select: {
        id: true,
        createdAt: true,
        phone: true,
        status: true,
        loginDeviceId: true,
        loginDeviceBoundAt: true,
        loginDeviceExempt: true,
      },
    });

    const subscribedCourseIds = student.subscriptions.map(
      (subscription) => subscription.course.id,
    );
    const durationMap = await this.getCourseDurationsMap(subscribedCourseIds);

    const mappedCourses = student.subscriptions.map((subscription) => {
      const course = subscription.course;

      return {
        courseId: course.id,
        courseName: course.name,
        studentsCount: course._count.subscriptions,
        year: course.collegeYear?.academicYear
          ? {
              id: course.collegeYear.academicYear.id,
              name: course.collegeYear.academicYear.yearName,
              number: course.collegeYear.academicYear.yearNumber,
            }
          : null,
        courseHours: durationMap.get(course.id) ?? 0,
        category: course.category
          ? {
              id: course.category.id,
              name: course.category.name,
              isProgram: course.category.isProgram,
            }
          : null,
        season: course.season
          ? {
              id: course.season.id,
              name: course.season.seasonName,
              number: course.season.seasonNumber,
            }
          : null,
        expiresAt: course.expiresAt,
        teacher: {
          id: course.teacher.id,
          name: course.teacher.name,
        },
        status: course.status,
      };
    });

    const activeEnrollment = student.enrollments?.[0] ?? null;

    const studentYear = activeEnrollment?.collegeYear?.academicYear
      ? {
          id: activeEnrollment.collegeYear.academicYear.id,
          name: activeEnrollment.collegeYear.academicYear.yearName,
          number: activeEnrollment.collegeYear.academicYear.yearNumber,
        }
      : null;

    return {
      student: {
        id: student.id,
        userId: studentUser?.id ?? null,
        name: student.name,
        college: activeEnrollment?.college ?? null,
        department: activeEnrollment?.department ?? null,
        universityNumber: activeEnrollment?.universityNumber ?? null,
        phone: studentUser?.phone ?? null,
        password: null,
        status: studentUser?.status ?? "active",
        hasUserAccount: !!studentUser,
        // Single-device login: whether a phone is bound and since when. The
        // device id itself is never sent.
        loginDevice: {
          bound: !!studentUser?.loginDeviceId,
          boundAt: studentUser?.loginDeviceBoundAt ?? null,
          exempt: studentUser?.loginDeviceExempt ?? false,
        },
        academicYear: studentYear,
        year: studentYear,
        subscriptionsCount: student.subscriptions.length,
        accountCreatedAt: studentUser?.createdAt ?? student.createdAt,
        activeCoursesCount: mappedCourses.filter(
          (course) =>
            course.status === "APPROVED" && !courseHasEnded(course, now),
        ).length,
        finishedCoursesCount: mappedCourses.filter((course) =>
          courseHasEnded(course, now),
        ).length,
      },
      coursesByStatus: {
        activeCourses: mappedCourses.filter(
          (course) =>
            course.status === "APPROVED" && !courseHasEnded(course, now),
        ),
        inactiveCourses: mappedCourses.filter(
          (course) =>
            course.status !== "APPROVED" ||
            (course.status === "APPROVED" && courseHasEnded(course, now)),
        ),
      },
    };
  }

  async resetStudentPassword(
    studentIdOrUniversityNumber: string,
    newPassword?: string,
  ) {
    const student = await this.prisma.student.findFirst({
      where: {
        OR: [
          { id: studentIdOrUniversityNumber },
          {
            enrollments: {
              some: {
                isActive: true,
                universityNumber: studentIdOrUniversityNumber,
              },
            },
          },
        ],
      },
      select: {
        id: true,
        enrollments: {
          where: { isActive: true },
          take: 1,
          select: {
            universityNumber: true,
          },
        },
      },
    });

    if (!student) throw new NotFoundException("Student not found");

    const enrollment = student.enrollments?.[0] ?? null;

    const studentUser = await this.prisma.user.findFirst({
      where: {
        userableType: "STUDENT",
        userableId: student.id,
      },
      select: {
        id: true,
        phone: true,
      },
    });

    if (!studentUser) throw new NotFoundException("Student account not found");

    const resolvedPassword = (
      newPassword?.trim() || this.generateTemporaryPassword()
    ).trim();
    if (resolvedPassword.length < 6) {
      throw new BadRequestException("Password must be at least 6 characters");
    }

    const hashedPassword = await bcrypt.hash(resolvedPassword, 10);

    await this.prisma.user.update({
      where: { id: studentUser.id },
      data: { password: hashedPassword },
    });

    return {
      studentId: student.id,
      universityNumber: enrollment?.universityNumber ?? null,
      userId: studentUser.id,
      phone: studentUser.phone ?? null,
      password: resolvedPassword,
    };
  }

  /**
   * Frees a student account from its bound login devices (phone and PC). Every session issued
   * before the reset stops being accepted (so the old phone cannot claim the
   * account again) and the next device that signs in is bound.
   */
  async resetStudentLoginDevice(studentIdOrUniversityNumber: string) {
    const student = await this.prisma.student.findFirst({
      where: {
        OR: [
          { id: studentIdOrUniversityNumber },
          {
            enrollments: {
              some: {
                isActive: true,
                universityNumber: studentIdOrUniversityNumber,
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!student) throw new NotFoundException("Student not found");

    const users = await this.prisma.user.findMany({
      where: { userableType: "STUDENT", userableId: student.id },
      select: { id: true },
    });
    if (users.length === 0) {
      throw new NotFoundException("Student account not found");
    }
    const userIds = users.map((user) => user.id);
    const now = new Date();

    // The old phone must stop working at once: its sign-in token is void
    // (issued before loginDeviceResetAt), and so are its open video sessions,
    // its video device and its offline licenses (they can no longer renew).
    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { id: { in: userIds } },
        data: {
          loginDeviceId: null,
          loginDeviceAltId: null,
          loginDeviceBoundAt: null,
          // Both the phone and the Windows PC are freed.
          loginDesktopDeviceId: null,
          loginDesktopDeviceBoundAt: null,
          loginDeviceResetAt: now,
        },
      }),
      this.prisma.videoPlaybackSession.updateMany({
        where: { userId: { in: userIds }, revokedAt: null },
        data: { revokedAt: now },
      }),
      this.prisma.fileAccessSession.updateMany({
        where: { userId: { in: userIds }, revokedAt: null },
        data: { revokedAt: now },
      }),
      this.prisma.studentDevice.updateMany({
        where: { userId: { in: userIds }, revokedAt: null },
        data: { revokedAt: now, replacedAt: now },
      }),
      this.prisma.offlineVideoLicense.updateMany({
        where: { userId: { in: userIds }, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);

    return { studentId: student.id, loginDeviceReset: true };
  }

  /**
   * Lets a student account sign in and play videos on any device (test
   * accounts), or applies the single-device login again.
   */
  async setStudentLoginDeviceExempt(
    studentIdOrUniversityNumber: string,
    exempt: boolean,
  ) {
    const student = await this.prisma.student.findFirst({
      where: {
        OR: [
          { id: studentIdOrUniversityNumber },
          {
            enrollments: {
              some: {
                isActive: true,
                universityNumber: studentIdOrUniversityNumber,
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!student) throw new NotFoundException("Student not found");

    const updated = await this.prisma.user.updateMany({
      where: { userableType: "STUDENT", userableId: student.id },
      data: { loginDeviceExempt: exempt },
    });
    if (updated.count === 0) {
      throw new NotFoundException("Student account not found");
    }

    return { studentId: student.id, loginDeviceExempt: exempt };
  }

  private generateTemporaryPassword(length: number = 8) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    let result = "";
    for (let i = 0; i < length; i += 1) {
      result += chars[Math.floor(Math.random() * chars.length)];
    }
    return result;
  }

  async getTeacherProfile(teacherId: string) {
    const now = new Date();

    const [teacher, teacherUser] = await this.prisma.$transaction([
      this.prisma.teacher.findUnique({
        where: { id: teacherId },
        select: {
          id: true,
          name: true,
          description: true,
          image: true,
          createdAt: true,
          _count: {
            select: {
              courses: true,
            },
          },
          affiliations: {
            select: {
              university: { select: { id: true, name: true } },
              college: { select: { id: true, name: true } },
              department: { select: { id: true, name: true } },
            },
          },
          courses: {
            select: {
              id: true,
              name: true,
              status: true,
              createdAt: true,
              expiresAt: true,
              season: {
                select: {
                  id: true,
                  seasonName: true,
                  seasonNumber: true,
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
                select: {
                  id: true,
                  academicYear: {
                    select: {
                      id: true,
                      yearName: true,
                      yearNumber: true,
                    },
                  },
                },
              },
            },
            orderBy: {
              createdAt: "desc",
            },
          },
        },
      }),
      this.prisma.user.findFirst({
        where: {
          userableType: "TEACHER",
          userableId: teacherId,
        },
        select: {
          id: true,
          createdAt: true,
          phone: true,
          status: true,
        },
      }),
    ]);

    if (!teacher) throw new NotFoundException("Teacher not found");

    const courseIds = teacher.courses.map((course) => course.id);
    const [teacherLikes, courseRatings, videoInteractions, ratingsByCourse] =
      await Promise.all([
        this.prisma.teacherLike.findMany({
          where: { teacherId },
          select: { studentId: true },
          distinct: ["studentId"],
        }),
        this.prisma.courseRating.findMany({
          where: {
            course: { teacherId },
          },
          select: { studentId: true },
          distinct: ["studentId"],
        }),
        this.prisma.videoInteraction.findMany({
          where: {
            video: {
              lecture: {
                course: {
                  teacherId,
                },
              },
            },
            user: {
              userableType: "STUDENT",
            },
          },
          select: {
            user: {
              select: {
                userableId: true,
              },
            },
          },
          distinct: ["userId"],
        }),
        courseIds.length
          ? this.prisma.courseRating.groupBy({
              by: ["courseId"],
              where: { courseId: { in: courseIds } },
              _avg: { rating: true },
            })
          : Promise.resolve([]),
      ]);

    const interactiveStudentIds = new Set<string>();
    teacherLikes.forEach((item) => interactiveStudentIds.add(item.studentId));
    courseRatings.forEach((item) => interactiveStudentIds.add(item.studentId));
    videoInteractions.forEach((item) => {
      if (item.user?.userableId)
        interactiveStudentIds.add(item.user.userableId);
    });

    const ratingMap = new Map<string, number>(
      ratingsByCourse.map((item) => [
        item.courseId,
        Number(Number(item._avg.rating ?? 0).toFixed(2)),
      ]),
    );

    const coursesForResponse = teacher.courses
      .filter((course) => course.status === "APPROVED")
      .map((course) => ({
        id: course.id,
        name: course.name,
        year: course.collegeYear?.academicYear
          ? {
              id: course.collegeYear.academicYear.id,
              name: course.collegeYear.academicYear.yearName,
              number: course.collegeYear.academicYear.yearNumber,
            }
          : null,
        college: course.college
          ? {
              id: course.college.id,
              name: course.college.name,
            }
          : null,
        department: course.department
          ? {
              id: course.department.id,
              name: course.department.name,
            }
          : null,
        rating: ratingMap.get(course.id) ?? 0,
        season: course.season
          ? {
              id: course.season.id,
              name: course.season.seasonName,
              number: course.season.seasonNumber,
            }
          : null,
        startDate: course.createdAt,
        endDate: course.expiresAt,
      }));

    return {
      teacher: {
        id: teacher.id,
        userId: teacherUser?.id ?? null,
        name: teacher.name,
        image: teacher.image,
        coursesCount: teacher._count.courses,
        interactiveStudentsCount: interactiveStudentIds.size,
        description: teacher.description,
        accountCreatedAt: teacherUser?.createdAt ?? teacher.createdAt,
        phone: teacherUser?.phone ?? null,
        status: teacherUser?.status ?? null,
        affiliations: teacher.affiliations.map((a) => ({
          university: a.university,
          college: a.college,
          department: a.department ?? null,
        })),
        activeCoursesCount: coursesForResponse.filter(
          (course) => !course.endDate || course.endDate > now,
        ).length,
        finishedCoursesCount: coursesForResponse.filter(
          (course) => !!course.endDate && course.endDate <= now,
        ).length,
      },
      coursesByStatus: {
        activeCourses: coursesForResponse.filter(
          (course) => !course.endDate || course.endDate > now,
        ),
        finishedCourses: coursesForResponse.filter(
          (course) => !!course.endDate && course.endDate <= now,
        ),
      },
    };
  }
}

function courseHasEnded(course: { expiresAt?: Date | null }, now: Date) {
  return !!course.expiresAt && course.expiresAt <= now;
}
