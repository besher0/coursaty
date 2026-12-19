import { VideosService } from './videos.service';

describe('video content versions', () => {
  it('returns each video version and lists deleted videos', async () => {
    const prisma: any = {
      video: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', contentVersion: 3 },
          { id: 'v2', contentVersion: null },
        ]),
      },
    };
    const service = Object.create(VideosService.prototype);
    (service as any).prisma = prisma;
    await expect(service.getContentVersions(['v1', 'v2', 'v3', 'v1'])).resolves.toEqual({
      versions: { v1: 3, v2: 1 },
      deleted: ['v3'],
    });
    expect(prisma.video.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['v1', 'v2', 'v3'] } },
      select: { id: true, contentVersion: true },
    });
  });
});
