import { BadRequestException } from '@nestjs/common';
import { LecturesService } from './lectures.service';
import {
  isLegacyFileNoticeUrl,
  legacyFileNoticeUrl,
} from '../legacy-file-notice';

/**
 * Editing a file or a video without uploading a new one (name, free, order)
 * must never change what students get.
 *
 * With the file gateway on, every file reaches the apps with the "update the
 * app" page as its link; the teacher app sent that link back with an edit,
 * the server stored it, and students then got "update the app" for that file.
 */
describe('editing lesson media without a new upload', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  const storedUrl = 'https://zone.b-cdn.net/lectures/l1/notes.pdf';
  const teacher = { userId: 'teacher-1', type: 'TEACHER' };

  function filesService(file: any) {
    const prisma = {
      lectureFile: {
        findUnique: jest.fn().mockResolvedValue(file),
        update: jest.fn(async ({ data }) => ({ ...file, ...data })),
        create: jest.fn(async ({ data }) => data),
      },
    } as any;
    const service = new LecturesService(prisma, {} as any);
    jest.spyOn(service as any, 'assertLectureOwnership').mockResolvedValue(undefined);
    return { service, prisma };
  }

  describe('the update page address', () => {
    it('is recognised on any host, with or without the configured address', () => {
      expect(isLegacyFileNoticeUrl(legacyFileNoticeUrl())).toBe(true);
      expect(
        isLegacyFileNoticeUrl('https://coursay.duckdns.org/v2/files/update-required.pdf'),
      ).toBe(true);
      expect(isLegacyFileNoticeUrl('http://localhost:3000/v2/files/update-required.pdf')).toBe(
        true,
      );
      process.env.LEGACY_FILE_NOTICE_URL = 'https://cdn.example.com/notice.pdf';
      expect(isLegacyFileNoticeUrl('https://cdn.example.com/notice.pdf')).toBe(true);
    });

    it('is not a real lesson file', () => {
      expect(isLegacyFileNoticeUrl(storedUrl)).toBe(false);
      expect(isLegacyFileNoticeUrl('https://zone.b-cdn.net/lectures/l1/update.pdf')).toBe(false);
      expect(isLegacyFileNoticeUrl(null)).toBe(false);
      expect(isLegacyFileNoticeUrl('')).toBe(false);
      expect(isLegacyFileNoticeUrl('not a url')).toBe(false);
    });
  });

  describe('files', () => {
    const file = { id: 'f1', lectureId: 'l1', fileName: 'notes.pdf', fileUrl: storedUrl };

    it('a rename that sends back the update page keeps the stored file', async () => {
      const { service, prisma } = filesService(file);
      const updated = await service.updateLectureFile(
        'f1',
        { fileName: 'Chapter 1', fileUrl: legacyFileNoticeUrl() } as any,
        teacher,
      );
      expect(prisma.lectureFile.update).toHaveBeenCalledWith({
        where: { id: 'f1' },
        data: { fileName: 'Chapter 1' },
      });
      expect(updated.fileUrl).toBe(storedUrl);
    });

    it('an edit with no link keeps the stored file', async () => {
      const { service, prisma } = filesService(file);
      await service.updateLectureFile('f1', { isFree: true, fileUrl: null } as any, teacher);
      expect(prisma.lectureFile.update.mock.calls[0][0].data).toEqual({ isFree: true });
    });

    it('a newly uploaded file replaces the link', async () => {
      const { service, prisma } = filesService(file);
      const newUrl = 'https://zone.b-cdn.net/lectures/l1/notes-v2.pdf';
      await service.updateLectureFile('f1', { fileUrl: newUrl } as any, teacher);
      expect(prisma.lectureFile.update.mock.calls[0][0].data).toEqual({ fileUrl: newUrl });
    });

    it('a new file cannot be the update page', async () => {
      const { service, prisma } = filesService(null);
      await expect(
        service.createLectureFile(
          {
            lectureId: 'l1',
            fileName: 'x',
            fileUrl: legacyFileNoticeUrl(),
            fileType: 'pdf',
            sortOrder: 1,
          } as any,
          teacher,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.lectureFile.create).not.toHaveBeenCalled();
    });
  });

  describe('videos', () => {
    const video = {
      id: 'v1',
      videoUrl: 'https://iframe.mediadelivery.net/play/123/abc-guid',
      bunnyVideoId: 'abc-guid',
      contentVersion: 3,
      duration: 120,
      lecture: { courseId: 'c1' },
    };

    function videosService() {
      const prisma = {
        video: {
          findUnique: jest.fn().mockResolvedValue(video),
          update: jest.fn(async ({ data }) => ({ ...video, ...data })),
        },
      } as any;
      const service = new LecturesService(prisma, {} as any);
      jest.spyOn(service as any, 'assertCourseOwnership').mockResolvedValue(undefined);
      return { service, prisma };
    }

    it('a rename never touches the video or its version (downloads stay valid)', async () => {
      const { service, prisma } = videosService();
      await service.updateVideo('v1', { videoName: 'Intro', isFree: true } as any, teacher);
      const data = prisma.video.update.mock.calls[0][0].data;
      expect(data).toEqual({ videoName: 'Intro', isFree: true });
    });

    it('sending the current link back is not a change', async () => {
      const { service, prisma } = videosService();
      await service.updateVideo(
        'v1',
        { videoName: 'Intro', videoUrl: video.videoUrl } as any,
        teacher,
      );
      const data = prisma.video.update.mock.calls[0][0].data;
      expect(data).toEqual({ videoName: 'Intro' });
    });

    it('the update page is never accepted as a video', async () => {
      const { service, prisma } = videosService();
      await expect(
        service.updateVideo('v1', { videoUrl: legacyFileNoticeUrl() } as any, teacher),
      ).rejects.toThrow();
      expect(prisma.video.update).not.toHaveBeenCalled();
    });
  });
});
