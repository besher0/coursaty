import { ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/prisma/prisma.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RegisterDto } from '../dtos/register.dto';
import { LoginDto } from '../dtos/login.dto';
import * as bcrypt from 'bcryptjs';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { RegisterCompleteDto } from '../dtos/register-complete.dto';
import { StudentsService } from '@/modules/students/services/students.service';
import { EnrollmentsService } from '@/modules/students/services/enrollments.service';
import { TeachersService } from '@/modules/teachers/services/teachers.service';
import { AdminsService } from '@/modules/admins/services/admins.service';
import {
  isStudentDeviceLockEnforced,
  normalizeLoginDeviceId,
  studentDeviceIdRequired,
  studentDeviceLocked,
  boundLoginDeviceFor,
  freeLoginDeviceSlot,
  isDesktopLoginDeviceId,
  loginDeviceSlotData,
} from '../student-device-lock';

type RegisterTeacherAffiliationInput = {
  universityId: string;
  collegeId: string;
  departmentId?: string;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly studentsService: StudentsService,
    private readonly teachersService: TeachersService,
    private readonly adminsService: AdminsService,
    private readonly enrollments: EnrollmentsService,
    private readonly config?: ConfigService,
  ) {}

  async register(dto: RegisterDto, requester?: { userId: string | number; type: string }) {
    this.assertAdminRegistrationAllowed(dto.userableType, requester);
    const hash = await bcrypt.hash(dto.password, 10);
    try {
      const userStatus = dto.userableType === 'TEACHER' ? 'pending' : 'active';
      const loginDeviceId = this.creationLoginDevice(dto.userableType, dto.loginDeviceId);

      const user = await this.prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            phone: dto.phone,
            password: hash,
            userableId: dto.userableId,
            userableType: dto.userableType,
            status: userStatus,
            fcmToken: dto.fcmToken,
            gender: dto.gender,
            ...this.loginDeviceBinding(
              loginDeviceId,
              this.creationLoginDevice(dto.userableType, dto.loginDeviceAltId),
            ),
          },
        });

        if (dto.userableType === 'TEACHER') {
          await tx.teacher.updateMany({
            where: { id: dto.userableId },
            data: { isVisibleToStudents: false },
          });

          const teacherAffiliations = this.resolveTeacherAffiliationsFromRegister(dto);
          if (teacherAffiliations.length > 0) {
            await this.saveTeacherAffiliationsOnRegister(
              tx,
              dto.userableId,
              teacherAffiliations,
            );
          }
        }

        return createdUser;
      });

      const accessToken = await this.jwt.signAsync(
        this.tokenPayload(user, loginDeviceId),
      );

      return {
        accessToken,
        user: this.mapAuthUser(user),
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        // Unique constraint violation (e.g., phone already taken)
        throw new ConflictException('رقم الهاتف مسجل مسبقا');
      }
      throw err;
    }
  }

  async registerComplete(
    dto: RegisterCompleteDto,
    requester?: { userId: string | number; type: string },
  ) {
    this.assertAdminRegistrationAllowed(dto.userableType, requester);
    this.validateCompleteRegistrationProfile(dto);
    const hash = await bcrypt.hash(dto.password, 10);
    const userStatus = dto.userableType === 'TEACHER' ? 'pending' : 'active';
    const loginDeviceId = this.creationLoginDevice(dto.userableType, dto.loginDeviceId);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const profile =
          dto.userableType === 'STUDENT'
            ? await this.studentsService.create(dto.student!, tx)
            : dto.userableType === 'TEACHER'
              ? await this.teachersService.create(dto.teacher!, tx)
              : await this.adminsService.create(dto.admin!, tx);

        const user = await tx.user.create({
          data: {
            phone: dto.phone,
            password: hash,
            userableId: profile.id,
            userableType: dto.userableType,
            status: userStatus,
            fcmToken: dto.fcmToken,
            gender: dto.gender,
            ...this.loginDeviceBinding(
              loginDeviceId,
              this.creationLoginDevice(dto.userableType, dto.loginDeviceAltId),
            ),
          },
        });

        return { user, profile };
      });

      const profileKey = result.user.userableType.toLowerCase();
      const response: Record<string, unknown> = {
        user: this.mapAuthUser(result.user),
        [profileKey]: result.profile,
      };

      if (result.user.userableType !== 'ADMIN') {
        response.accessToken = await this.jwt.signAsync(
          this.tokenPayload(result.user, loginDeviceId),
        );
      }

      return response;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const target = String(err.meta?.target ?? '');
        if (target.includes('universityNumber')) {
          throw new ConflictException('الرقم الجامعي مستخدم مسبقا');
        }
        throw new ConflictException('رقم الهاتف مسجل مسبقا');
      }
      throw err;
    }
  }

  async validateUser(phone: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) throw new UnauthorizedException('بيانات الدخول غير صحيحة');
    if (user.status === 'deleted') throw new UnauthorizedException('الحساب محذوف');
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) throw new UnauthorizedException('بيانات الدخول غير صحيحة');
    return user;
  }

  private assertAdminRegistrationAllowed(
    type: string,
    requester?: { userId: string | number; type: string },
  ) {
    if (type === 'ADMIN' && requester?.type !== 'ADMIN') {
      throw new UnauthorizedException('إنشاء حساب مدير يتطلب تسجيل الدخول كمدير');
    }
  }

  private validateCompleteRegistrationProfile(dto: RegisterCompleteDto) {
    const profileTypes = [
      dto.student ? 'STUDENT' : null,
      dto.teacher ? 'TEACHER' : null,
      dto.admin ? 'ADMIN' : null,
    ].filter(Boolean);

    if (profileTypes.length !== 1 || profileTypes[0] !== dto.userableType) {
      throw new BadRequestException(
        'يجب إرسال ملف واحد فقط مطابق للحقل userableType: student أو teacher أو admin',
      );
    }
  }

  async login(dto: LoginDto, headerDeviceId?: string) {
    const user = await this.validateUser(dto.phone, dto.password);

    // Checked after the password so the binding is never revealed to someone
    // who does not know it.
    const loginDeviceId =
      user.userableType === 'STUDENT'
        ? await this.claimStudentLoginDevice(
            user,
            dto.loginDeviceId ?? headerDeviceId,
            dto.loginDeviceAltId,
          )
        : null;

    if (user.userableType === 'STUDENT' && dto.deviceId?.trim()) {
      await this.applyGuestPreferenceToStudent(user.userableId, dto.deviceId.trim());
    }

    const accessToken = await this.jwt.signAsync(
      this.tokenPayload(user, loginDeviceId),
    );
    return {
      accessToken,
      user: this.mapAuthUser(user),
    };
  }

  /**
   * Students sign in from one phone and one Windows PC: the id says which
   * (see isDesktopLoginDeviceId), and that slot must be free or hold this
   * device. Returns the device id to embed in the token (`did`), or null when
   * no id was sent and the lock is not enforced.
   */
  private async claimStudentLoginDevice(
    user: {
      id: string;
      loginDeviceId?: string | null;
      loginDeviceAltId?: string | null;
      loginDesktopDeviceId?: string | null;
      loginDeviceExempt?: boolean;
    },
    requested?: string,
    requestedAltId?: string,
  ) {
    // Exempt (test) accounts may sign in on any device and are never bound.
    if (user.loginDeviceExempt) return null;

    const deviceId = normalizeLoginDeviceId(requested);
    const desktop = isDesktopLoginDeviceId(deviceId);
    // The signing-independent second id only exists for phones.
    const altId = desktop ? null : normalizeLoginDeviceId(requestedAltId);
    const enforced = isStudentDeviceLockEnforced(this.config);
    if (!deviceId) {
      // Older app versions do not send a device id and cannot be bound.
      if (enforced) throw studentDeviceIdRequired();
      return null;
    }

    let boundDeviceId = boundLoginDeviceFor(user, deviceId);
    if (!boundDeviceId) {
      const claimed = await this.prisma.user.updateMany({
        where: { id: user.id, ...freeLoginDeviceSlot(deviceId) },
        data: loginDeviceSlotData(deviceId, altId),
      });
      if (claimed.count === 1) return deviceId;
      // Another device of the same kind bound the account at the same moment.
      const current = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { loginDeviceId: true, loginDesktopDeviceId: true },
      });
      boundDeviceId = current ? boundLoginDeviceFor(current, deviceId) : null;
    }

    if (boundDeviceId === deviceId) {
      // Phones bound before the second id existed learn it here, so a later
      // change of signing key is recognised.
      if (altId && user.loginDeviceAltId !== altId) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { loginDeviceAltId: altId },
        });
      }
      return deviceId;
    }

    // Same phone, new ANDROID_ID: the app was reinstalled with another signing
    // key (e.g. an APK from outside the store, then the store version). The
    // signing-independent id still matches, so move the binding to the new id.
    if (altId && user.loginDeviceAltId && altId === user.loginDeviceAltId) {
      const moved = await this.prisma.user.updateMany({
        where: { id: user.id, loginDeviceId: boundDeviceId },
        data: { loginDeviceId: deviceId, loginDeviceBoundAt: new Date() },
      });
      if (moved.count === 1) {
        this.logger.log(
          `student login device re-bound on the same phone (signing key changed) userId=${user.id}`,
        );
        return deviceId;
      }
    }

    if (enforced) throw studentDeviceLocked(deviceId);
    this.logger.warn(
      `student login from a second ${desktop ? 'PC' : 'phone'} allowed (STUDENT_SINGLE_DEVICE_ENFORCE=false) userId=${user.id}`,
    );
    return deviceId;
  }

  /** The creating device of a student account; other roles are never bound. */
  private creationLoginDevice(userableType: string, requested?: string) {
    return userableType === 'STUDENT' ? normalizeLoginDeviceId(requested) : null;
  }

  /** The creating device's slot (phone or PC); nothing without a device. */
  private loginDeviceBinding(
    loginDeviceId: string | null,
    loginDeviceAltId?: string | null,
  ) {
    if (!loginDeviceId) return {};
    return loginDeviceSlotData(
      loginDeviceId,
      isDesktopLoginDeviceId(loginDeviceId) ? null : loginDeviceAltId,
    );
  }

  private tokenPayload(
    user: { id: string; userableType: string },
    loginDeviceId: string | null,
  ) {
    return {
      sub: user.id.toString(),
      type: user.userableType,
      ...(loginDeviceId ? { did: loginDeviceId } : {}),
    };
  }

  private mapAuthUser(user: {
    id: string;
    userableId: string;
    password: string;
    [key: string]: unknown;
  }) {
    const {
      password: _password,
      loginDeviceId: _loginDeviceId,
      loginDeviceAltId: _loginDeviceAltId,
      loginDeviceBoundAt: _loginDeviceBoundAt,
      loginDeviceResetAt: _loginDeviceResetAt,
      loginDeviceExempt: _loginDeviceExempt,
      loginDesktopDeviceId: _loginDesktopDeviceId,
      loginDesktopDeviceBoundAt: _loginDesktopDeviceBoundAt,
      ...safeUser
    } = user;
    return {
      ...safeUser,
      id: user.id.toString(),
      userableId: user.userableId.toString(),
    };
  }

  private resolveTeacherAffiliationsFromRegister(
    dto: RegisterDto,
  ): RegisterTeacherAffiliationInput[] {
    const affiliations: RegisterTeacherAffiliationInput[] = [...(dto.teacherAffiliations ?? [])];
    const hasLegacyAffiliationFields =
      dto.universityId !== undefined ||
      dto.collegeId !== undefined ||
      dto.departmentId !== undefined;

    if (hasLegacyAffiliationFields) {
      if (!dto.universityId || !dto.collegeId) {
        throw new BadRequestException('حقلا universityId و collegeId مطلوبان');
      }

      affiliations.push({
        universityId: dto.universityId,
        collegeId: dto.collegeId,
        departmentId: dto.departmentId,
      });
    }

    return affiliations;
  }

  private normalizeTeacherAffiliations(
    affiliations: RegisterTeacherAffiliationInput[],
  ) {
    return Array.from(
      new Map(
        affiliations.map((affiliation) => [
          `${affiliation.universityId}:${affiliation.collegeId}:${affiliation.departmentId ?? ''}`,
          {
            universityId: affiliation.universityId,
            collegeId: affiliation.collegeId,
            departmentId: affiliation.departmentId ?? null,
          },
        ]),
      ).values(),
    );
  }

  private async validateTeacherAffiliationScope(
    tx: Prisma.TransactionClient,
    affiliation: { universityId: string; collegeId: string; departmentId: string | null },
  ) {
    const university = await tx.university.findUnique({ where: { id: affiliation.universityId } });
    if (!university) throw new NotFoundException('الجامعة غير موجودة');

    const college = await tx.college.findUnique({ where: { id: affiliation.collegeId } });
    if (!college) throw new NotFoundException('الكلية غير موجودة');
    if (college.universityId !== affiliation.universityId) {
      throw new BadRequestException('الكلية لا تتبع للجامعة');
    }

    if (affiliation.departmentId) {
      const department = await tx.department.findUnique({ where: { id: affiliation.departmentId } });
      if (!department) throw new NotFoundException('القسم غير موجود');
      if (department.collegeId !== affiliation.collegeId) {
        throw new BadRequestException('القسم لا يتبع للكلية');
      }
    }
  }

  private async saveTeacherAffiliationsOnRegister(
    tx: Prisma.TransactionClient,
    teacherId: string,
    affiliations: RegisterTeacherAffiliationInput[],
  ) {
    const teacher = await tx.teacher.findUnique({ where: { id: teacherId } });
    if (!teacher) throw new NotFoundException('المدرس غير موجود');

    const normalizedAffiliations = this.normalizeTeacherAffiliations(affiliations);
    for (const affiliation of normalizedAffiliations) {
      await this.validateTeacherAffiliationScope(tx, affiliation);
    }

    const existingAffiliations = await tx.teacherAffiliation.findMany({
      where: { teacherId },
      select: { universityId: true, collegeId: true, departmentId: true },
    });
    const existingKeys = new Set(
      existingAffiliations.map(
        (item) => `${item.universityId}:${item.collegeId}:${item.departmentId ?? ''}`,
      ),
    );

    const missingAffiliations = normalizedAffiliations.filter(
      (item) =>
        !existingKeys.has(`${item.universityId}:${item.collegeId}:${item.departmentId ?? ''}`),
    );

    if (missingAffiliations.length > 0) {
      await tx.teacherAffiliation.createMany({
        data: missingAffiliations.map((item) => ({
          teacherId,
          universityId: item.universityId,
          collegeId: item.collegeId,
          departmentId: item.departmentId,
        })),
      });
    }
  }

  private async applyGuestPreferenceToStudent(studentId: string, deviceId: string) {
    const guestPreferenceRepo = (this.prisma as any).guestPreference;

    const guestPreference = await guestPreferenceRepo.findUnique({
      where: { deviceId },
    });

    if (!guestPreference) return;

    const college = await this.prisma.college.findUnique({
      where: { id: String(guestPreference.collegeId) },
    });

    if (!college) {
      await guestPreferenceRepo.delete({ where: { deviceId } });
      return;
    }

    const university = await this.prisma.university.findUnique({
      where: { id: String(college.universityId) },
    });

    if (!university) {
      await guestPreferenceRepo.delete({ where: { deviceId } });
      return;
    }

    let departmentId: string | null = null;
    if (guestPreference.departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: String(guestPreference.departmentId) },
      });

      if (department && department.collegeId.toString() === college.id.toString()) {
        departmentId = department.id;
      }
    }

    let collegeYearId: string | undefined;
    if (guestPreference.collegeYearId) {
      const collegeYear = await this.prisma.collegeYear.findUnique({
        where: { id: String(guestPreference.collegeYearId) },
      });

      if (collegeYear && collegeYear.collegeId.toString() === college.id.toString()) {
        if (!collegeYear.departmentId || !departmentId || collegeYear.departmentId === departmentId) {
          collegeYearId = collegeYear.id;
        }
      }
    }

    // Apply the guest preference through the active enrollment. The current
    // universityNumber and collegeYear are preserved from the active
    // enrollment — Student has no academic columns anymore.
    const activeEnrollment = await this.enrollments.getActiveEnrollment(studentId);
    const finalCollegeYearId =
      collegeYearId ?? activeEnrollment?.collegeYearId ?? null;
    const finalUniversityNumber = activeEnrollment?.universityNumber ?? null;
    const sameAsActive =
      activeEnrollment &&
      String(activeEnrollment.universityId) === String(university.id) &&
      String(activeEnrollment.collegeId) === String(college.id) &&
      (activeEnrollment.departmentId ?? null) === departmentId &&
      (activeEnrollment.collegeYearId ?? null) === finalCollegeYearId &&
      (activeEnrollment.universityNumber ?? null) === finalUniversityNumber;

    if (sameAsActive) {
      await guestPreferenceRepo.delete({ where: { deviceId } });
      return;
    }

    await this.enrollments.changeAcademicProfile(studentId, {
      universityId: university.id,
      collegeId: college.id,
      departmentId,
      collegeYearId: finalCollegeYearId ?? undefined,
      universityNumber: finalUniversityNumber,
    });

    await guestPreferenceRepo.delete({ where: { deviceId } });
  }
}
