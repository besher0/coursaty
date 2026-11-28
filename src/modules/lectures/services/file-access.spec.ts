import { createHash } from 'crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { LecturesService } from './lectures.service';

/**
 * Lecture files are read like videos: the app gets a short-lived session for
 * one file and the edge gateway checks it on every request (no public link).
 */
describe('lecture file access', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  function gatewayOn() {
    process.env.FILE_EDGE_GATEWAY_ENABLED = 'true';
    process.env.VIDEO_GATEWAY_BASE_URL = 'https://gate.example.com/';
    process.env.VIDEO_EDGE_SHARED_SECRET = 'edge-secret';
  }

  const storedUrl = 'https://zone.b-cdn.net/uploads/files/notes.pdf';

  function serviceWith(
    file: any,
    access = { hasAccess: true, isOwnerOrAdmin: false },
    session: any = null,
  ) {
    const prisma = {
      lectureFile: { findUnique: jest.fn().mockResolvedValue(file) },
      fileAccessSession: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(session),
      },
    } as any;
    const bunny = {
      storageApiUrlForPublicUrl: jest.fn((url: string) =>
        url.startsWith('https://zone.b-cdn.net/')
          ? url.replace('https://zone.b-cdn.net/', 'https://storage.bunnycdn.com/zone/')
          : null,
      ),
    } as any;
    const service = new LecturesService(prisma, bunny);
    jest.spyOn(service as any, 'getCourseAccess').mockResolvedValue({
      ...access,
      isStudent: true,
    });
    return { service, prisma };
  }

  const paidFile = () => ({
    id: 'file-1',
    fileName: 'notes.pdf',
    fileUrl: storedUrl,
    isFree: false,
    lecture: { courseId: 'course-1' },
  });
  const student = { userId: 'user-1', type: 'STUDENT' };

  describe('sessions', () => {
    it('gives a subscriber a gateway URL and a header token, never the stored link', async () => {
      gatewayOn();
      const { service, prisma } = serviceWith(paidFile());

      const result: any = await service.createFileAccessSession('file-1', student, 'windows_PC1');

      expect(result.url).toBe('https://gate.example.com/files/file-1');
      expect(result.accessHeader).toBe('X-Coursaty-Playback-Session');
      expect(result.accessToken).toEqual(expect.any(String));
      expect(JSON.stringify(result)).not.toContain('b-cdn.net');
      // Only the hash of the token is stored.
      const stored = prisma.fileAccessSession.create.mock.calls[0][0].data;
      expect(stored.accessTokenHash).toBe(
        createHash('sha256').update(result.accessToken).digest('hex'),
      );
      expect(stored).toMatchObject({ userId: 'user-1', fileId: 'file-1', deviceId: 'windows_PC1' });
    });

    it('refuses a paid file to a student without a subscription', async () => {
      gatewayOn();
      const { service, prisma } = serviceWith(paidFile(), {
        hasAccess: false,
        isOwnerOrAdmin: false,
      });

      await expect(service.createFileAccessSession('file-1', student)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.fileAccessSession.create).not.toHaveBeenCalled();
    });

    it('gives a free file to a guest', async () => {
      gatewayOn();
      const { service } = serviceWith({ ...paidFile(), isFree: true }, {
        hasAccess: false,
        isOwnerOrAdmin: false,
      });

      const result: any = await service.createFileAccessSession('file-1', undefined);
      expect(result.protected).toBe(true);
    });

    it('returns the stored link while the gateway is off (rollout)', async () => {
      const { service, prisma } = serviceWith(paidFile());

      const result: any = await service.createFileAccessSession('file-1', student);

      expect(result).toMatchObject({ url: storedUrl, accessToken: null, protected: false });
      expect(prisma.fileAccessSession.create).not.toHaveBeenCalled();
    });
  });

  describe('lesson details', () => {
    it('never sends the file link once the gateway is on: old versions get the update page', () => {
      gatewayOn();
      const { service } = serviceWith(paidFile());

      const mapped = (service as any).mapFileForClient(paidFile(), { locked: false });

      expect(mapped.fileUrl).not.toBe(storedUrl);
      expect(mapped.fileUrl).toBe('https://coursay.duckdns.org/v2/files/update-required.pdf');
      expect(mapped.accessMode).toBe('session');
    });

    it('a locked file still has no link (old versions ask to subscribe)', () => {
      gatewayOn();
      const { service } = serviceWith(paidFile());

      const mapped = (service as any).mapFileForClient(paidFile(), { locked: true });

      expect(mapped.fileUrl).toBeNull();
    });

    it('the update page address can be configured', () => {
      gatewayOn();
      process.env.LEGACY_FILE_NOTICE_URL = 'https://api.example.com/v2/files/update-required.pdf';
      const { service } = serviceWith(paidFile());

      const mapped = (service as any).mapFileForClient(paidFile(), { locked: false });

      expect(mapped.fileUrl).toBe('https://api.example.com/v2/files/update-required.pdf');
    });

    it('serves the update page as a one-page PDF', async () => {
      const { LegacyFileNoticeController } = await import('../controllers/lectures.controller');
      const file = new LegacyFileNoticeController().updateRequired();
      const chunks: Buffer[] = [];
      for await (const chunk of file.getStream()) chunks.push(chunk as Buffer);
      const pdf = Buffer.concat(chunks);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.toString('latin1')).toContain('/Count 1');
    });

    it('keeps the link of an unlocked file while the gateway is off', () => {
      const { service } = serviceWith(paidFile());

      const mapped = (service as any).mapFileForClient(paidFile(), { locked: false });

      expect(mapped.fileUrl).toBe(storedUrl);
      expect(mapped.accessMode).toBe('direct');
    });
  });

  describe('edge authorization', () => {
    const token = 'session-token';
    const liveSession = () => ({
      fileId: 'file-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    function authorize(service: LecturesService, overrides: Record<string, unknown> = {}) {
      return service.authorizeFileEdgeRequest({
        edgeSecret: 'edge-secret',
        sessionToken: token,
        method: 'GET',
        fileId: 'file-1',
        ...overrides,
      });
    }

    it('lets a live session read its file from storage (the key stays at the edge)', async () => {
      gatewayOn();
      const { service, prisma } = serviceWith(paidFile(), undefined, liveSession());

      const decision = await authorize(service);

      expect(prisma.fileAccessSession.findUnique).toHaveBeenCalledWith({
        where: { accessTokenHash: createHash('sha256').update(token).digest('hex') },
      });
      expect(decision).toEqual({
        allowed: true,
        sourceUrl: 'https://storage.bunnycdn.com/zone/uploads/files/notes.pdf',
        sourceAuth: 'storage',
      });
    });

    it('refuses a wrong edge secret', async () => {
      gatewayOn();
      const { service } = serviceWith(paidFile(), undefined, liveSession());

      await expect(authorize(service, { edgeSecret: 'nope' })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('refuses an expired, revoked or other-file session', async () => {
      gatewayOn();
      for (const session of [
        { ...liveSession(), expiresAt: new Date(Date.now() - 1) },
        { ...liveSession(), revokedAt: new Date() },
        { ...liveSession(), fileId: 'file-2' },
        null,
      ]) {
        const { service } = serviceWith(paidFile(), undefined, session);
        await expect(authorize(service)).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('refuses writes', async () => {
      gatewayOn();
      const { service } = serviceWith(paidFile(), undefined, liveSession());

      await expect(authorize(service, { method: 'PUT' })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});

describe('storage address of a stored file', () => {
  const { BunnyService } = jest.requireActual('@/shared/bunny/bunny.service');
  const bunny = new BunnyService({
    get: (key: string) =>
      ({
        BUNNY_STORAGE_ZONE: 'zone',
        BUNNY_STORAGE_PUBLIC_HOST: 'cdn.coursaty.example',
      })[key],
  } as any);

  it('maps our CDN links (custom host or b-cdn.net) to the Storage API', () => {
    expect(
      bunny.storageApiUrlForPublicUrl('https://cdn.coursaty.example/uploads/files/a.pdf'),
    ).toBe('https://storage.bunnycdn.com/zone/uploads/files/a.pdf');
    expect(bunny.storageApiUrlForPublicUrl('https://zone.b-cdn.net/lectures/l/b.pdf')).toBe(
      'https://storage.bunnycdn.com/zone/lectures/l/b.pdf',
    );
  });

  it('leaves other hosts and odd paths alone', () => {
    expect(bunny.storageApiUrlForPublicUrl('https://drive.example.com/a.pdf')).toBeNull();
    expect(bunny.storageApiUrlForPublicUrl('not a url')).toBeNull();
    expect(bunny.storageApiUrlForPublicUrl('https://zone.b-cdn.net/')).toBeNull();
  });
});
