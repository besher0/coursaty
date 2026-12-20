import {
  bundlePriceRatio,
  isCourseSellable,
  priceBundleAtRatio,
  priceBundleToTotal,
  quoteBundle,
  ratioToDiscountPercentage,
  splitRevenue,
} from './bundle-pricing';

describe('bundle pricing', () => {
  const courses = [
    { courseId: 'a', basePrice: 30000 },
    { courseId: 'b', basePrice: 20000 },
    { courseId: 'c', basePrice: 10000 },
  ];

  it('works the discount out of the price the admin set', () => {
    // 60000 of courses sold for 48000: ratio 0.8, discount 20%.
    const ratio = bundlePriceRatio(48000, [30000, 20000, 10000]);
    expect(ratio).toBe(0.8);
    expect(ratioToDiscountPercentage(ratio)).toBe(20);
    const price = priceBundleAtRatio(courses, ratio);
    expect(price.originalPrice).toBe(60000);
    expect(price.discountAmount).toBe(12000);
    expect(price.finalPrice).toBe(48000);
    expect(price.lines.map((l) => l.finalPrice)).toEqual([24000, 16000, 8000]);
  });

  it('keeps the exact price when the ratio is not round', () => {
    // 100000 for 3 courses of 40000: ratio 0.8333…
    const three = [
      { courseId: 'a', basePrice: 40000 },
      { courseId: 'b', basePrice: 40000 },
      { courseId: 'c', basePrice: 40000 },
    ];
    const price = priceBundleAtRatio(three, bundlePriceRatio(100000, [40000, 40000, 40000]));
    expect(price.finalPrice).toBe(100000);
    const linesTotal = price.lines.reduce((t, l) => t + l.finalPrice, 0);
    expect(Math.round(linesTotal * 100) / 100).toBe(100000);
    expect(price.discountPercentage).toBe(16.67);
  });

  it('applies a code discount after the bundle discount, lines adding up', () => {
    const price = priceBundleAtRatio(courses, 0.8, 10);
    expect(price.codeDiscountAmount).toBe(4800);
    expect(price.finalPrice).toBe(43200);
    const linesTotal = price.lines.reduce((t, l) => t + l.finalPrice, 0);
    expect(Math.round(linesTotal * 100) / 100).toBe(43200);
  });

  it('splits a paid total over the courses by their prices', () => {
    const price = priceBundleToTotal(courses, 33333.33);
    expect(price.finalPrice).toBe(33333.33);
    const linesTotal = price.lines.reduce((t, l) => t + l.finalPrice, 0);
    expect(Math.round(linesTotal * 100) / 100).toBe(33333.33);
  });

  it('student with 2 owned courses: the ratio applies to the courses left', () => {
    // 4 courses of 25000 = 100000, bundle price 70000 → ratio 0.7.
    const four = ['a', 'b', 'c', 'd'].map((id) => ({ courseId: id, basePrice: 25000 }));
    const quote = quoteBundle({
      allCourses: four,
      sellable: four,
      ownedCourseIds: ['a', 'b'],
      bundlePrice: 70000,
      deductOwnedCourses: true,
    });
    expect(quote.standard.finalPrice).toBe(70000); // the card's price
    expect(quote.ownedCoursesDeduction).toBe(50000);
    expect(quote.personal.originalPrice).toBe(50000);
    expect(quote.personal.finalPrice).toBe(35000); // 50000 × 0.7
    expect(quote.payableCourseIds).toEqual(['c', 'd']);
  });

  it('charges every course when the switch is off', () => {
    const quote = quoteBundle({
      allCourses: courses,
      sellable: courses,
      ownedCourseIds: ['a'],
      bundlePrice: 48000,
      deductOwnedCourses: false,
    });
    expect(quote.personal.finalPrice).toBe(48000);
    expect(quote.ownedCoursesDeduction).toBe(0);
    expect(quote.ownedCourseIds).toEqual(['a']);
  });

  it('a course that stopped being sold takes its share off the card', () => {
    const quote = quoteBundle({
      allCourses: courses,
      sellable: courses.slice(0, 2), // c (10000) expired
      ownedCourseIds: [],
      bundlePrice: 48000,
      deductOwnedCourses: true,
    });
    expect(quote.standard.finalPrice).toBe(40000); // 50000 × 0.8
  });

  it('never charges more than the courses cost', () => {
    expect(bundlePriceRatio(90000, [30000, 20000])).toBe(1);
    expect(bundlePriceRatio(100, [])).toBe(1);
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
