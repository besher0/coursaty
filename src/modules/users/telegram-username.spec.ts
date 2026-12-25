import { BadRequestException } from "@nestjs/common";
import { normalizeTelegramUsername } from "./telegram-username";

describe("normalizeTelegramUsername", () => {
  it.each([
    ["ahmad_teacher", "ahmad_teacher"],
    ["@ahmad_teacher", "ahmad_teacher"],
    ["  @Ahmad_1  ", "Ahmad_1"],
    ["t.me/ahmad_teacher", "ahmad_teacher"],
    ["https://t.me/ahmad_teacher", "ahmad_teacher"],
    ["https://telegram.me/ahmad_teacher/", "ahmad_teacher"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeTelegramUsername(input)).toBe(expected);
  });

  it("clears with empty text or null", () => {
    expect(normalizeTelegramUsername("")).toBeNull();
    expect(normalizeTelegramUsername("   ")).toBeNull();
    expect(normalizeTelegramUsername(null)).toBeNull();
  });

  it.each(["abc", "1ahmad", "ahmad teacher", "أحمد_الأستاذ", "a".repeat(33), "+963999999999"])(
    "refuses %s",
    (input) => {
      expect(() => normalizeTelegramUsername(input)).toThrow(BadRequestException);
    },
  );
});
