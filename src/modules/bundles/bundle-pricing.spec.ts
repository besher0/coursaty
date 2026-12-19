import {
  isCourseSellable,
  priceBundleLines,
  quoteBundle,
  splitRevenue,
} from './bundle-pricing';

describe('bundle pricing', () => {
  const courses = [
    { courseId: 'a', basePrice: 30000 },
    { courseId: 'b', basePrice: 20000 },
    { courseId: 'c', basePrice: 10000 },
  ];

  it('sums base prices, then applies the bundle discount', () => {
    const price = priceBundleLines(courses, 20);
    expect(price.originalPrice).toBe(60000);
    expect(price.discountAmount).toBe(12000);
    expect(price.finalPrice).toBe(48000);
    expect(price.lines.map((l) => l.finalPrice)).toEqual([24000, 16000, 8000]);
  });

  it('applies a code discount after the bundle discount, per course', () => {
    const price = priceBundleLines(courses, 20, 10);
    expect(price.codeDiscountAmount).toBe(4800);
    expect(price.finalPrice).toBe(43200);
  });

  it('keeps line totals equal to the bundle total when rounding', () => {
    const price = priceBundleLines(
      [
        { courseId: 'a', basePrice: 333.33 },
        { courseId: 'b', basePrice: 333.33 },
        { courseId: 'c', basePrice: 333.34 },
      ],
      15,
      7,
    );
    const linesTotal = price.lines.reduce((t, l) => t + l.finalPrice, 0);
    expect(Math.round(linesTotal * 100) / 100).toBe(price.finalPrice);
  });

  it('takes owned courses off the personal price when the switch is on', () => {
    const quote = quoteBundle({
      sellable: courses,
      ownedCourseIds: ['a'],
      discountPercentage: 20,
      deductOwnedCourses: true,
    });
    expect(quote.standard.finalPrice).toBe(48000);
    expect(quote.ownedCoursesDeduction).toBe(30000);
    expect(quote.personal.originalPrice).toBe(30000);
    expect(quote.personal.finalPrice).toBe(24000);
    expect(quote.payableCourseIds).toEqual(['b', 'c']);
  });

  it('charges every course when the switch is off', () => {
    const quote = quoteBundle({
      sellable: courses,
      ownedCourseIds: ['a'],
      discountPercentage: 20,
      deductOwnedCourses: false,
    });
    expect(quote.personal.finalPrice).toBe(48000);
    expect(quote.ownedCoursesDeduction).toBe(0);
    expect(quote.ownedCourseIds).toEqual(['a']);
  });

  it('sells only approved, paid, current courses of visible teachers', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    const base = {
      status: 'APPROVED',
      isFree: false,
      price: 100,
      expiresAt: null,
      teacher: { isVisibleToStudents: true },
    };
    expect(isCourseSellable(base, now)).toBe(true);
    expect(isCourseSellable({ ...base, isFree: true }, now)).toBe(false);
    expect(isCourseSellable({ ...base, status: 'PENDING' }, now)).toBe(false);
    expect(isCourseSellable({ ...base, expiresAt: new Date('2026-12-01') }, now)).toBe(false);
    expect(
      isCourseSellable({ ...base, teacher: { isVisibleToStudents: false } }, now),
    ).toBe(false);
  });

  it('splits each course line by its own teacher percentage', () => {
    expect(splitRevenue(24000, 70)).toEqual({
      teacherPercentage: 70,
      teacherRevenue: 16800,
      platformRevenue: 7200,
    });
  });
});
