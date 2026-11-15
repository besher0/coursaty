import { ForbiddenException, ValidationPipe } from "@nestjs/common";
import { UpdateCourseDto } from "../dtos/update-course.dto";
import { CourseService } from "./course.service";

// The teacher app's «تعديل» on its own course (course_details_section.dart):
// it sends only the course's own details, never the academic placement or
// the price.
const appEditBody = {
  name: "كورس معدل",
  description: "وصف جديد",
  imageUrl: "https://cdn.example.com/course.png",
  categoryId: "6f1c3c0e-8a52-4f3e-9d43-1c1f4a2b7e10",
  isPriceVisible: true,
  introVideoUrl: null,
  telegramUrl: "https://t.me/group",
  discussionGroupUrl: "https://t.me/group",
};

const teacher = { userId: "teacher-user-1", type: "TEACHER" };

function service(courseTeacherId = "teacher-1") {
  const tx = {
    course: { update: jest.fn().mockResolvedValue({ id: "course-1" }) },
    studentSubscription: { updateMany: jest.fn() },
  };
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ userableId: "teacher-1" }),
    },
    course: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: "course-1", teacherId: courseTeacherId }),
    },
    courseCategory: {
      findUnique: jest.fn().mockResolvedValue({ id: appEditBody.categoryId }),
    },
    $transaction: jest.fn((callback) => callback(tx)),
  };
  const courses = new CourseService(prisma, {} as any, {} as any, {} as any);
  jest.spyOn(courses, "getCourseDetails").mockResolvedValue({} as any);
  return { courses, tx };
}

describe("teacher edits their course", () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const validate = (body: object) =>
    pipe.transform(body, { type: "body", metatype: UpdateCourseDto });

  it("accepts the app's edit and saves every field", async () => {
    const dto = await validate(appEditBody);
    const { courses, tx } = service();

    await courses.updateCourse("course-1", dto, teacher);

    expect(tx.course.update).toHaveBeenCalledWith({
      where: { id: "course-1" },
      data: appEditBody,
    });
  });

  it("refuses a course of another teacher", async () => {
    const dto = await validate(appEditBody);
    const { courses, tx } = service("someone-else");

    await expect(courses.updateCourse("course-1", dto, teacher)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.course.update).not.toHaveBeenCalled();
  });
});
