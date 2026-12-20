/**
 * Bundle prices. Pure functions, no database access.
 *
 * Rules (agreed with the product owner):
 * - The admin sets the bundle's price after discount. The bundle's price
 *   ratio is that price divided by the sum of its courses' current base
 *   prices (the courses' own discounts are ignored); the discount is
 *   1 - ratio. It is worked out whenever it is needed, so it follows course
 *   price changes while the card keeps showing the admin's price.
 * - Only "sellable" courses are charged: approved, paid, not expired,
 *   teacher visible. Free courses are open to everyone and never charged.
 * - When the admin switch is on, a student pays only for the courses they do
 *   not already have (an active subscription), at the same ratio.
 * - The money is split per course, proportionally to each course's base
 *   price, and the lines always add up to the total exactly, so revenue per
 *   course, teacher and platform adds up to what the student paid.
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
  /** The bundle discount, for display (0–100, two decimals). */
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

function clampRatio(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(1, value);
}

/**
 * Price after discount divided by the sum of the courses' base prices
 * (1 when the sum is 0: nothing to discount).
 */
export function bundlePriceRatio(
  bundlePrice: DecimalLike,
  basePrices: number[],
): number {
  const sum = basePrices.reduce((total, price) => total + Math.max(0, price), 0);
  if (sum <= 0) return 1;
  return clampRatio(toNumber(bundlePrice) / sum);
}

/** The discount a ratio means, for display: 1 - ratio, in percent. */
export function ratioToDiscountPercentage(ratio: number): number {
  return round2((1 - clampRatio(ratio)) * 100);
}

/**
 * Splits [total] over [weights] proportionally, rounded to cents, so the
 * parts add up to [total] exactly (the rounding rest goes to the largest).
 */
function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((t, w) => t + w, 0);
  if (!weights.length) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? round2(total) : 0));
  const parts = weights.map((w) => round2((total * w) / sum));
  const rest = round2(total - parts.reduce((t, p) => t + p, 0));
  if (rest !== 0) {
    let largest = 0;
    weights.forEach((w, i) => {
      if (w > weights[largest]) largest = i;
    });
    parts[largest] = round2(parts[largest] + rest);
  }
  return parts;
}

/**
 * Prices [courses] so that they cost [total] together (before a code's
 * discount), then applies a code batch's discount on each line.
 */
export function priceBundleToTotal(
  courses: BundleCourseLineInput[],
  total: number,
  codeDiscountPercentage: DecimalLike = 0,
): BundlePrice {
  const bases = courses.map((course) => round2(Math.max(0, course.basePrice)));
  const originalPrice = round2(bases.reduce((t, b) => t + b, 0));
  const target = round2(Math.min(Math.max(0, total), originalPrice));
  const afterBundle = allocate(target, bases);
  const codePct = clampPercentage(toNumber(codeDiscountPercentage));
  const codeTotal = round2((target * codePct) / 100);
  const codeParts = allocate(codeTotal, afterBundle);

  const lines = courses.map((course, i) => ({
    courseId: course.courseId,
    basePrice: bases[i],
    discountAmount: round2(bases[i] - afterBundle[i]),
    codeDiscountAmount: codeParts[i],
    finalPrice: round2(afterBundle[i] - codeParts[i]),
  }));

  return {
    lines,
    originalPrice,
    discountPercentage:
      originalPrice > 0 ? ratioToDiscountPercentage(target / originalPrice) : 0,
    discountAmount: round2(originalPrice - target),
    codeDiscountPercentage: codePct,
    codeDiscountAmount: codeTotal,
    finalPrice: round2(target - codeTotal),
  };
}

/** Prices [courses] at the bundle's [ratio] (price after discount / sum). */
export function priceBundleAtRatio(
  courses: BundleCourseLineInput[],
  ratio: number,
  codeDiscountPercentage: DecimalLike = 0,
): BundlePrice {
  const original = courses.reduce((t, c) => t + Math.max(0, c.basePrice), 0);
  return priceBundleToTotal(
    courses,
    round2(original * clampRatio(ratio)),
    codeDiscountPercentage,
  );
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

/** A course's base price as it counts in the bundle's ratio (free = 0). */
export function bundleBasePrice(course: { isFree: boolean; price: DecimalLike }): number {
  return course.isFree ? 0 : Math.max(0, toNumber(course.price));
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
  /** Price ratio of the bundle (price after discount / sum of prices). */
  ratio: number;
  /** Price for anyone: every sellable course. */
  standard: BundlePrice;
  /** Price for this student (owned courses left out when the switch is on). */
  personal: BundlePrice;
  /** Sellable courses the student already has. */
  ownedCourseIds: string[];
  /** Base prices of owned courses left out (0 when the switch is off). */
  ownedCoursesDeduction: number;
  /** Courses the student would be subscribed to. */
  payableCourseIds: string[];
}

/**
 * The bundle's price for one student:
 * 1. ratio = bundle price / sum of all its courses' prices;
 * 2. the sum of the courses the student must pay for;
 * 3. times the ratio.
 */
export function quoteBundle(params: {
  /** Every course of the bundle with its base price (free = 0). */
  allCourses: BundleCourseLineInput[];
  /** The courses that can be sold now. */
  sellable: BundleCourseLineInput[];
  ownedCourseIds: Iterable<string>;
  bundlePrice: DecimalLike;
  deductOwnedCourses: boolean;
}): BundleQuote {
  const owned = new Set(params.ownedCourseIds);
  const ratio = bundlePriceRatio(
    params.bundlePrice,
    params.allCourses.map((c) => c.basePrice),
  );
  const standard = priceBundleAtRatio(params.sellable, ratio);
  const ownedSellable = params.sellable.filter((c) => owned.has(c.courseId));
  const payable = params.deductOwnedCourses
    ? params.sellable.filter((c) => !owned.has(c.courseId))
    : params.sellable;
  const personal = priceBundleAtRatio(payable, ratio);
  return {
    ratio,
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
