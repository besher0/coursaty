/**
 * Bundle prices. Pure functions, no database access.
 *
 * Rules (agreed with the product owner):
 * - A bundle's price is the sum of its courses' base prices (the courses' own
 *   discounts are ignored), minus the bundle's discount percentage.
 * - Only "sellable" courses count: approved, paid, not expired, teacher
 *   visible. Free courses are open to everyone and are never charged.
 * - When the admin switch is on, a student pays only for the courses they do
 *   not already have (an active subscription); the same discount applies.
 * - The money is split per course: each course's line is its base price minus
 *   the bundle discount (and a code batch's discount, if any). The bundle's
 *   totals are the sums of the lines, so revenue per course, teacher and
 *   platform always adds up to what the student paid.
 */

export type DecimalLike = number | string | { toString(): string };

export interface BundleCourseLineInput {
  courseId: string;
  basePrice: number;
}

export interface BundlePriceLine {
  courseId: string;
  basePrice: number;
  /** The bundle's discount on this course. */
  discountAmount: number;
  /** A code batch's extra discount on this course (after the bundle's). */
  codeDiscountAmount: number;
  finalPrice: number;
}

export interface BundlePrice {
  lines: BundlePriceLine[];
  originalPrice: number;
  discountPercentage: number;
  discountAmount: number;
  codeDiscountPercentage: number;
  codeDiscountAmount: number;
  finalPrice: number;
}

export function toNumber(value: DecimalLike | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = Number(value.toString());
  return Number.isFinite(n) ? n : 0;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function clampPercentage(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, value);
}

export function priceBundleLines(
  courses: BundleCourseLineInput[],
  discountPercentage: DecimalLike,
  codeDiscountPercentage: DecimalLike = 0,
): BundlePrice {
  const pct = clampPercentage(toNumber(discountPercentage));
  const codePct = clampPercentage(toNumber(codeDiscountPercentage));

  const lines = courses.map((course) => {
    const basePrice = round2(Math.max(0, course.basePrice));
    const discountAmount = round2((basePrice * pct) / 100);
    const afterBundle = round2(basePrice - discountAmount);
    const codeDiscountAmount = round2((afterBundle * codePct) / 100);
    return {
      courseId: course.courseId,
      basePrice,
      discountAmount,
      codeDiscountAmount,
      finalPrice: round2(afterBundle - codeDiscountAmount),
    };
  });

  const sum = (pick: (line: BundlePriceLine) => number) =>
    round2(lines.reduce((total, line) => total + pick(line), 0));

  return {
    lines,
    originalPrice: sum((l) => l.basePrice),
    discountPercentage: pct,
    discountAmount: sum((l) => l.discountAmount),
    codeDiscountPercentage: codePct,
    codeDiscountAmount: sum((l) => l.codeDiscountAmount),
    finalPrice: sum((l) => l.finalPrice),
  };
}

export interface SellableCourseFields {
  status: string;
  isFree: boolean;
  price: DecimalLike;
  expiresAt: Date | null;
  teacher?: { isVisibleToStudents: boolean } | null;
}

/** A course that can be sold inside a bundle right now. */
export function isCourseSellable(course: SellableCourseFields, now: Date): boolean {
  return (
    course.status === 'APPROVED' &&
    !course.isFree &&
    toNumber(course.price) > 0 &&
    (!course.expiresAt || course.expiresAt.getTime() > now.getTime()) &&
    course.teacher?.isVisibleToStudents !== false
  );
}

export function isSubscriptionActive(
  subscription: { expiresAt: Date | null } | null | undefined,
  now: Date,
): boolean {
  return (
    !!subscription &&
    (!subscription.expiresAt || subscription.expiresAt.getTime() > now.getTime())
  );
}

export interface BundleQuote {
  /** Price for anyone: every sellable course. */
  standard: BundlePrice;
  /** Price for this student (deduction applied when the switch is on). */
  personal: BundlePrice;
  /** Sellable courses the student already has. */
  ownedCourseIds: string[];
  /** Base prices of owned courses left out (0 when the switch is off). */
  ownedCoursesDeduction: number;
  /** Courses the student would be subscribed to. */
  payableCourseIds: string[];
}

/**
 * The bundle's price for one student. [sellable] lists the bundle's sellable
 * courses with their current base price.
 */
export function quoteBundle(params: {
  sellable: BundleCourseLineInput[];
  ownedCourseIds: Iterable<string>;
  discountPercentage: DecimalLike;
  deductOwnedCourses: boolean;
}): BundleQuote {
  const owned = new Set(params.ownedCourseIds);
  const standard = priceBundleLines(params.sellable, params.discountPercentage);
  const ownedSellable = params.sellable.filter((c) => owned.has(c.courseId));
  const payable = params.deductOwnedCourses
    ? params.sellable.filter((c) => !owned.has(c.courseId))
    : params.sellable;
  const personal = priceBundleLines(payable, params.discountPercentage);
  return {
    standard,
    personal,
    ownedCourseIds: ownedSellable.map((c) => c.courseId),
    ownedCoursesDeduction: params.deductOwnedCourses
      ? round2(ownedSellable.reduce((t, c) => t + Math.max(0, c.basePrice), 0))
      : 0,
    payableCourseIds: payable.map((c) => c.courseId),
  };
}

/** Teacher and platform shares of one course line. */
export function splitRevenue(finalPrice: number, teacherPercentage: DecimalLike) {
  const pct = clampPercentage(toNumber(teacherPercentage));
  const teacherRevenue = round2((finalPrice * pct) / 100);
  return {
    teacherPercentage: pct,
    teacherRevenue,
    platformRevenue: round2(finalPrice - teacherRevenue),
  };
}
