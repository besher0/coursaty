import { HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiCodeException } from '@/common/errors/api-code.exception';

/**
 * Records the redemption and atomically consumes one use of a code, inside
 * the purchase's transaction. The unique (codeId, studentId) row blocks a
 * second redemption by the same student; the conditional UPDATE keeps
 * concurrent redemptions within the code's usage limit.
 */
export async function claimCodeUse(
  tx: Prisma.TransactionClient,
  code: { id: string; usageLimit: number | null },
  studentId: string,
  now: Date,
) {
  await tx.codeRedemption.create({
    data: { codeId: code.id, studentId },
  });
  const limit = code.usageLimit ?? 1;
  const claimed = await tx.$executeRaw`
    UPDATE "Code"
    SET "usageCount" = "usageCount" + 1,
        "status" = CASE
          WHEN "usageCount" + 1 >= ${limit} THEN 'USED'::"CodeStatus"
          ELSE 'ACTIVE'::"CodeStatus"
        END,
        "usedAt" = ${now},
        "usedByStudentId" = ${studentId}
    WHERE "id" = ${code.id}
      AND "status" = 'ACTIVE'::"CodeStatus"
      AND "usageCount" < ${limit}
  `;
  if (claimed !== 1) {
    throw new ApiCodeException(
      HttpStatus.CONFLICT,
      'CODE_ALREADY_REDEEMED',
      'الكود مفعل مسبقا',
    );
  }
}
