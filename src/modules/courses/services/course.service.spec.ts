import { CourseService } from "./course.service";
import { DomainException } from "@/common/errors/domain.exception";

describe("CourseService academic identity immutability", () => {
  const systemSettings = {
    getPaymentSettings: jest.fn().mockResolvedValue({
      paymentQrUrl: "https://cdn.example.com/uploads/payment-qr/system.webp",
      paymentVideoUrl: null,
    }),
  };

  it("rejects academic identity overrides on create", async () => {
    const prisma = {} as any;
    const bunny = {} as any;
    const service = new CourseService(
      prisma,
      bunny,
      {} as any,
      systemSettings as any,
    );

    const dto = {
      categoryId: 1,
      collegeYearId: 2,
    };

    await expect(
      service.createCourse(dto as any, { userId: 1, type: "ADMIN" }),
    ).rejects.toThrow(DomainException);
  });

  it("rejects academic identity overrides on update", async () => {
    const prisma = {} as any;
    const bunny = {} as any;
    const service = new CourseService(
      prisma,
      bunny,
      {} as any,
      systemSettings as any,
    );

    await expect(
      service.updateCourse("1", { collegeId: 5 } as any, {
        userId: 1,
        type: "ADMIN",
      }),
    ).rejects.toThrow(DomainException);
  });

  it("stores a discounted final price as the internal discount percentage on create", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ userableId: "teacher-1" }),
      },
      courseCategory: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: "category-1",
            requiresAcademicLinks: false,
          }),
      },
      university: {
        findUnique: jest.fn().mockResolvedValue({ id: "university-1" }),
      },
      college: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: "college-1", universityId: "university-1" }),
      },
      teacherAffiliation: {
        findFirst: jest.fn().mockResolvedValue({ id: "affiliation-1" }),
      },
      course: { create: jest.fn().mockResolvedValue({ id: "course-1" }) },
    };
    const service = new CourseService(
      prisma as any,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    await service.createCourse(
      {
        name: "Course",
        categoryId: "category-1",
        universityId: "university-1",
        collegeId: "college-1",
        price: 400,
        discountedPrice: 300,
      } as any,
      { userId: "user-1", type: "TEACHER" },
    );

    expect(prisma.course.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          price: 400,
          courseDiscountPercentage: 25,
        }),
      }),
    );
  });

  it("stores a course-specific telegramUrl on create", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ userableId: "teacher-1" }),
      },
      courseCategory: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: "category-1",
            requiresAcademicLinks: false,
          }),
      },
      university: {
        findUnique: jest.fn().mockResolvedValue({ id: "university-1" }),
      },
      college: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: "college-1", universityId: "university-1" }),
      },
      teacherAffiliation: {
        findFirst: jest.fn().mockResolvedValue({ id: "affiliation-1" }),
      },
      course: { create: jest.fn().mockResolvedValue({ id: "course-1" }) },
    };
    const service = new CourseService(
      prisma as any,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    await service.createCourse(
      {
        name: "Course",
        categoryId: "category-1",
        universityId: "university-1",
        collegeId: "college-1",
        price: 400,
        telegramUrl: "https://t.me/course_group",
      } as any,
      { userId: "user-1", type: "TEACHER" },
    );

    expect(prisma.course.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramUrl: "https://t.me/course_group",
        }),
      }),
    );
  });

  it("stores null telegramUrl when create omits it", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ userableId: "teacher-1" }),
      },
      courseCategory: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: "category-1",
            requiresAcademicLinks: false,
          }),
      },
      university: {
        findUnique: jest.fn().mockResolvedValue({ id: "university-1" }),
      },
      college: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: "college-1", universityId: "university-1" }),
      },
      teacherAffiliation: {
        findFirst: jest.fn().mockResolvedValue({ id: "affiliation-1" }),
      },
      course: { create: jest.fn().mockResolvedValue({ id: "course-1" }) },
    };
    const service = new CourseService(
      prisma as any,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    await service.createCourse(
      {
        name: "Course",
        categoryId: "category-1",
        universityId: "university-1",
        collegeId: "college-1",
        price: 400,
      } as any,
      { userId: "user-1", type: "TEACHER" },
    );

    expect(prisma.course.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramUrl: null,
        }),
      }),
    );
  });

  it("treats the legacy courseDiscountPercentage input as discounted final price on update", async () => {
    const tx = {
      course: { update: jest.fn().mockResolvedValue({ id: "course-1" }) },
      studentSubscription: { updateMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as any;
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );
    jest
      .spyOn(service as any, "assertCourseOwnership")
      .mockResolvedValue(undefined);
    jest.spyOn(service, "getCourseDetails").mockResolvedValue({} as any);

    await service.updateCourse(
      "course-1",
      { price: 400, courseDiscountPercentage: 300 } as any,
      { userId: "admin-1", type: "ADMIN" },
    );

    expect(tx.course.update).toHaveBeenCalledWith({
      where: { id: "course-1" },
      data: expect.objectContaining({
        price: 400,
        courseDiscountPercentage: 25,
      }),
    });
  });

  it("updates course telegramUrl", async () => {
    const tx = {
      course: { update: jest.fn().mockResolvedValue({ id: "course-1" }) },
      studentSubscription: { updateMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as any;
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );
    jest
      .spyOn(service as any, "assertCourseOwnership")
      .mockResolvedValue(undefined);
    jest.spyOn(service, "getCourseDetails").mockResolvedValue({} as any);

    await service.updateCourse(
      "course-1",
      { telegramUrl: "https://t.me/new_course_group" } as any,
      { userId: "admin-1", type: "ADMIN" },
    );

    expect(tx.course.update).toHaveBeenCalledWith({
      where: { id: "course-1" },
      data: { telegramUrl: "https://t.me/new_course_group" },
    });
  });

  it("clears course telegramUrl when update sends null", async () => {
    const tx = {
      course: { update: jest.fn().mockResolvedValue({ id: "course-1" }) },
      studentSubscription: { updateMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as any;
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );
    jest
      .spyOn(service as any, "assertCourseOwnership")
      .mockResolvedValue(undefined);
    jest.spyOn(service, "getCourseDetails").mockResolvedValue({} as any);

    await service.updateCourse("course-1", { telegramUrl: null } as any, {
      userId: "admin-1",
      type: "ADMIN",
    });

    expect(tx.course.update).toHaveBeenCalledWith({
      where: { id: "course-1" },
      data: { telegramUrl: null },
    });
  });

  it("rejects a discounted final price greater than the course price", async () => {
    const service = new CourseService(
      {} as any,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    expect(() =>
      (service as any).resolveCourseDiscountPercentage(400, 500),
    ).toThrow("سعر الكورس بعد الحسم لا يمكن أن يكون أكبر من سعر الكورس");
  });

  it("stores enough discount precision to round back to the requested final price", () => {
    const service = new CourseService(
      {} as any,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    expect((service as any).resolveCourseDiscountPercentage(700, 200)).toBe(
      71.428571,
    );
  });

  it("caps existing subscriptions when a course expiry is set", async () => {
    const tx = {
      course: {
        findUnique: jest.fn().mockResolvedValue({ expiresAt: null }),
        update: jest.fn().mockResolvedValue({ id: "course-1" }),
      },
      studentSubscription: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as any;
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );
    jest
      .spyOn(service as any, "assertCourseOwnership")
      .mockResolvedValue(undefined);
    jest.spyOn(service, "getCourseDetails").mockResolvedValue({} as any);

    await service.updateCourse(
      "course-1",
      { expiresAt: "2026-10-31T23:59:59.999Z" } as any,
      { userId: "admin-1", type: "ADMIN" },
    );

    const expiresAt = new Date("2026-10-31T23:59:59.999Z");
    expect(tx.studentSubscription.updateMany).toHaveBeenCalledWith({
      where: {
        courseId: "course-1",
        OR: [{ expiresAt: null }, { expiresAt: { gt: expiresAt } }],
      },
      data: { expiresAt },
    });
  });

  it("does not extend subscriptions when the course expiry is removed", async () => {
    const tx = {
      course: { update: jest.fn().mockResolvedValue({ id: "course-1" }) },
      studentSubscription: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as any;
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );
    jest
      .spyOn(service as any, "assertCourseOwnership")
      .mockResolvedValue(undefined);
    jest.spyOn(service, "getCourseDetails").mockResolvedValue({} as any);

    await service.updateCourse("course-1", { expiresAt: null } as any, {
      userId: "admin-1",
      type: "ADMIN",
    });

    expect(tx.studentSubscription.updateMany).not.toHaveBeenCalled();
  });

  it("does not change subscriptions when the course expiry is extended", async () => {
    const tx = {
      course: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            expiresAt: new Date("2026-06-01T00:00:00.000Z"),
          }),
        update: jest.fn().mockResolvedValue({ id: "course-1" }),
      },
      studentSubscription: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as any;
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );
    jest
      .spyOn(service as any, "assertCourseOwnership")
      .mockResolvedValue(undefined);
    jest.spyOn(service, "getCourseDetails").mockResolvedValue({} as any);

    await service.updateCourse(
      "course-1",
      { expiresAt: "2026-07-01T00:00:00.000Z" } as any,
      { userId: "admin-1", type: "ADMIN" },
    );

    expect(tx.studentSubscription.updateMany).not.toHaveBeenCalled();
  });
});

describe("CourseService course details global payment QR", () => {
  function createCourse(id: string, name: string) {
    return {
      id,
      imageUrl: null,
      name,
      price: 100,
      courseDiscountPercentage: 0,
      paymentQrUrl: `https://cdn.example.com/uploads/payment-qr/${id}.webp`,
      isFree: false,
      isCompleted: false,
      expiresAt: null,
      subjectId: null,
      universityId: null,
      collegeId: null,
      departmentId: null,
      categoryId: null,
      introVideoUrl: null,
      discussionGroupUrl: null,
      telegramUrl: null,
      teacherId: "teacher-1",
      teacher: {
        id: "teacher-1",
        name: "Teacher One",
        image: null,
        instagramUrl: null,
        isVisibleToStudents: true,
      },
      collegeYear: null,
      season: null,
      lectures: [],
      codeGroups: [],
      _count: { subscriptions: 0, lectures: 0 },
    };
  }

  it("returns the global QR in course.paymentQrUrl for different courses", async () => {
    const systemQrUrl =
      "https://cdn.example.com/uploads/payment-qr/system.webp";
    const courses = new Map([
      ["course-a", createCourse("course-a", "Course A")],
      ["course-b", createCourse("course-b", "Course B")],
    ]);
    const prisma: any = {
      course: {
        findUnique: jest.fn(({ where }: any) =>
          Promise.resolve(courses.get(where.id)),
        ),
      },
      lecture: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const systemSettings = {
      getPaymentSettings: jest.fn().mockResolvedValue({ paymentQrUrl: systemQrUrl, paymentVideoUrl: null }),
    };
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    const courseA: any = await service.getCourseDetails("course-a");
    const courseB: any = await service.getCourseDetails("course-b");

    expect(courseA.course.paymentQrUrl).toBe(systemQrUrl);
    expect(courseB.course.paymentQrUrl).toBe(systemQrUrl);
    expect(courseA.course.paymentVideoUrl).toBeNull();
    expect(systemSettings.getPaymentSettings).toHaveBeenCalledTimes(2);
  });

  it("returns the payment help video URL next to the QR when it is set", async () => {
    const videoUrl = "https://t.me/coursaty/123";
    const prisma: any = {
      course: {
        findUnique: jest
          .fn()
          .mockResolvedValue(createCourse("course-a", "Course A")),
      },
      lecture: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      {
        getPaymentSettings: jest.fn().mockResolvedValue({
          paymentQrUrl: "https://cdn.example.com/uploads/payment-qr/system.webp",
          paymentVideoUrl: videoUrl,
        }),
      } as any,
    );

    const result: any = await service.getCourseDetails("course-a");

    expect(result.course.paymentVideoUrl).toBe(videoUrl);
  });

  it("returns a rounded discountedPrice from the stored discount percentage", async () => {
    const systemQrUrl =
      "https://cdn.example.com/uploads/payment-qr/system.webp";
    const course = {
      ...createCourse("course-a", "Course A"),
      price: 700,
      courseDiscountPercentage: 71.428571,
    };
    const prisma: any = {
      course: {
        findUnique: jest.fn().mockResolvedValue(course),
      },
      lecture: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const systemSettings = {
      getPaymentSettings: jest.fn().mockResolvedValue({ paymentQrUrl: systemQrUrl, paymentVideoUrl: null }),
    };
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      systemSettings as any,
    );

    const result: any = await service.getCourseDetails("course-a");

    expect(result.course.basePrice).toBe(700);
    expect(result.course.discountedPrice).toBe(200);
  });

  it("returns course telegramUrl and keeps discussionGroupUrl independent", async () => {
    const systemQrUrl =
      "https://cdn.example.com/uploads/payment-qr/system.webp";
    const course = {
      ...createCourse("course-a", "Course A"),
      isDiscussionGroupPublic: true,
      telegramUrl: "https://t.me/course_group",
      discussionGroupUrl: "https://chat.example.com/discussion",
      teacher: {
        id: "teacher-1",
        name: "Teacher One",
        image: null,
        instagramUrl: "https://instagram.com/teacher",
        isVisibleToStudents: true,
      },
    };
    const prisma: any = {
      course: {
        findUnique: jest.fn().mockResolvedValue(course),
      },
      lecture: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new CourseService(
      prisma,
      {} as any,
      {} as any,
      { getPaymentSettings: jest.fn().mockResolvedValue({ paymentQrUrl: systemQrUrl, paymentVideoUrl: null }) } as any,
    );

    const result: any = await service.getCourseDetails("course-a");

    expect(result.details.telegramUrl).toBe("https://t.me/course_group");
    expect(result.details.discussionGroupUrl).toBe(
      "https://chat.example.com/discussion",
    );
    expect(result.details.teacher).not.toHaveProperty("telegramUrl");
    expect(result.details.hasDiscussionGroup).toBe(true);
    expect(result.details.isDiscussionGroupPublic).toBe(true);
  });

  describe("discussion group access and the teacher's Telegram", () => {
    const qr = "https://cdn.example.com/uploads/payment-qr/system.webp";
    const build = (overrides: Record<string, unknown>) => {
      const course = {
        ...createCourse("course-a", "Course A"),
        isFree: false,
        telegramUrl: "https://t.me/course_group",
        discussionGroupUrl: null,
        teacher: {
          id: "teacher-1",
          name: "Teacher One",
          image: null,
          instagramUrl: null,
          telegramUsername: "teacher_one",
          isVisibleToStudents: true,
        },
        ...overrides,
      };
      const prisma: any = {
        course: { findUnique: jest.fn().mockResolvedValue(course) },
        lecture: { findMany: jest.fn().mockResolvedValue([]) },
      };
      return new CourseService(
        prisma,
        {} as any,
        {} as any,
        {
          getPaymentSettings: jest
            .fn()
            .mockResolvedValue({ paymentQrUrl: qr, paymentVideoUrl: null }),
        } as any,
      );
    };

    it("a subscribers-only group: no link for a guest, but the app knows it exists", async () => {
      const result: any = await build({
        isDiscussionGroupPublic: false,
      }).getCourseDetails("course-a");
      expect(result.details.telegramUrl).toBeNull();
      expect(result.details.discussionGroupUrl).toBeNull();
      expect(result.details.hasDiscussionGroup).toBe(true);
      expect(result.details.isDiscussionGroupPublic).toBe(false);
    });

    it("a group open to everyone: the link for a guest too", async () => {
      const result: any = await build({
        isDiscussionGroupPublic: true,
      }).getCourseDetails("course-a");
      expect(result.details.telegramUrl).toBe("https://t.me/course_group");
    });

    it("a free course: everyone has it, so everyone gets the link", async () => {
      const result: any = await build({
        isFree: true,
        isDiscussionGroupPublic: false,
      }).getCourseDetails("course-a");
      expect(result.details.telegramUrl).toBe("https://t.me/course_group");
    });

    it("no group: hasDiscussionGroup is false", async () => {
      const result: any = await build({
        telegramUrl: null,
        discussionGroupUrl: "  ",
      }).getCourseDetails("course-a");
      expect(result.details.hasDiscussionGroup).toBe(false);
    });

    it("gives the teacher's Telegram username to everyone", async () => {
      const result: any = await build({}).getCourseDetails("course-a");
      expect(result.details.teacher.telegramUsername).toBe("teacher_one");
    });
  });

  describe("a receipt waiting for the admin", () => {
    const qr = "https://cdn.example.com/uploads/payment-qr/system.webp";
    const student = { userId: "user-1", type: "STUDENT" };
    const build = (
      pending: { id: string; createdAt: Date } | null,
      overrides: Record<string, unknown> = {},
    ) => {
      const prisma: any = {
        course: {
          findUnique: jest.fn().mockResolvedValue({
            ...createCourse("course-a", "Course A"),
            ...overrides,
          }),
        },
        lecture: { findMany: jest.fn().mockResolvedValue([]) },
        user: {
          findUnique: jest.fn().mockResolvedValue({ userableId: "student-1" }),
        },
        studentSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
        subscriptionRequest: { findFirst: jest.fn().mockResolvedValue(pending) },
      };
      const service = new CourseService(
        prisma,
        {} as any,
        {} as any,
        {
          getPaymentSettings: jest
            .fn()
            .mockResolvedValue({ paymentQrUrl: qr, paymentVideoUrl: null }),
        } as any,
      );
      return { service, prisma };
    };

    it("is sent to the student who sent it", async () => {
      const pending = { id: "req-1", createdAt: new Date("2027-01-01") };
      const { service, prisma } = build(pending);
      const result: any = await service.getCourseDetails("course-a", student);
      expect(result.course.pendingRequest).toEqual(pending);
      expect(prisma.subscriptionRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            studentId: "student-1",
            courseId: "course-a",
            status: "PENDING",
          },
        }),
      );
    });

    it("is null without one, for guests and for a course already open", async () => {
      expect(
        ((await build(null).service.getCourseDetails("course-a", student)) as any)
          .course.pendingRequest,
      ).toBeNull();
      const guest = build({ id: "req-1", createdAt: new Date() });
      expect(
        ((await guest.service.getCourseDetails("course-a")) as any).course
          .pendingRequest,
      ).toBeNull();
      expect(guest.prisma.subscriptionRequest.findFirst).not.toHaveBeenCalled();
      const free = build({ id: "req-1", createdAt: new Date() }, { isFree: true });
      expect(
        ((await free.service.getCourseDetails("course-a", student)) as any).course
          .pendingRequest,
      ).toBeNull();
    });
  });
});
