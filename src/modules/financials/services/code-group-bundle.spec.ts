import { BadRequestException } from '@nestjs/common';
import { FinancialsService } from './financials.service';

describe('code batches and bundles', () => {
  const prisma = { codeGroup: { create: jest.fn(async ({ data }) => ({ id: 'g1', ...data })) } };
  const service = new FinancialsService(prisma as any, {} as any);

  beforeEach(() => prisma.codeGroup.create.mockClear());

  it('refuses a code batch for a bundle (bundles are sold by receipt only)', async () => {
    await expect(
      service.createCodeGroup(undefined, 'Batch', 0, false, undefined, undefined, undefined, undefined, 'bundle-1'),
    ).rejects.toThrow('لا توجد أكواد للباقات');
    expect(prisma.codeGroup.create).not.toHaveBeenCalled();
  });

  it('still needs a course', async () => {
    await expect(service.createCodeGroup(undefined, 'Batch', 0, false)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('creates course batches as before', async () => {
    await expect(service.createCodeGroup('course-1', 'Batch', 10, true)).resolves.toMatchObject({
      courseId: 'course-1',
      bundleId: null,
    });
  });
});
