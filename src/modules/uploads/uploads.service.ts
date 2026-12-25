import { BadGatewayException, BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { BunnyService } from '../../shared/bunny/bunny.service';
import { PrismaService } from '@/prisma/prisma.service';
import { ApiCodeException } from '@/common/errors/api-code.exception';
import { HttpStatus } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { UpdateBunnyVideoSettingsDto } from './dtos/update-bunny-video-settings.dto';
import { CompleteUploadVideoTusDto } from './dtos/complete-upload-video-tus.dto';
import { RefreshUploadVideoTusDto } from './dtos/refresh-upload-video-tus.dto';
import { assertBunnyVideoWritableBy } from '@/shared/bunny/bunny-video-ownership';

@Injectable()
export class UploadsService {
  private static readonly BUNNY_VIDEO_GUID_PATTERN =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

  /** Allowed QR/receipt image formats with their magic byte signatures. */
  private static readonly PAYMENT_IMAGE_ALLOWED_TYPES = [
    { mime: 'image/jpeg', extension: '.jpg', signature: [0xff, 0xd8, 0xff] },
    { mime: 'image/png', extension: '.png', signature: [0x89, 0x50, 0x4e, 0x47] },
    {
      mime: 'image/webp',
      extension: '.webp',
      // RIFF....WEBP
      signature: [0x52, 0x49, 0x46, 0x46],
      signatureOffsetMatch: { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
    },
  ] as const;

  /** 5 MB, matching the mobile contract for payment QR and receipt images. */
  private static readonly PAYMENT_IMAGE_MAX_SIZE_BYTES = 5 * 1024 * 1024;

  constructor(
    private readonly bunny: BunnyService,
    private readonly prisma: PrismaService,
  ) {}

  async uploadFile(file: any) {
    const ext = path.extname(file.originalname || '') || '';
    const fileName = `${randomUUID()}${ext}`;
    const storagePath = `uploads/files/${fileName}`;
    const url = await this.bunny.uploadImage(storagePath, file);

    return {
      fileName,
      fileUrl: url,
    };
  }

  /**
   * Secure payment-proof upload: validates MIME/extension against the actual
   * file bytes (magic numbers) and the size limit BEFORE uploading. The
   * returned URL is the only accepted value when creating a subscription
   * request. Uploading alone never grants any course access.
   */
  async uploadSubscriptionReceipt(file: any) {
    const detected = this.validatePaymentImage(file, 'إثبات الدفع');
    const fileName = `${randomUUID()}${detected.extension}`;
    const storagePath = `uploads/subscription-receipts/${fileName}`;
    const url = await this.bunny.uploadImage(storagePath, file);

    return {
      fileName,
      fileUrl: url,
      storagePath,
      mimeType: detected.mime,
      sizeBytes: file.buffer.length,
    };
  }

  async deleteSubscriptionReceipt(storagePath?: string | null) {
    const normalizedPath = String(storagePath ?? '').replace(/^\/+/, '');
    if (!normalizedPath.startsWith('uploads/subscription-receipts/')) return;
    try {
      await this.bunny.deleteStorageFile(normalizedPath);
    } catch {
      // The request failed after upload; stale storage can be retried manually.
    }
  }

  async deletePaymentQr(storagePath?: string | null) {
    const normalizedPath = String(storagePath ?? '').replace(/^\/+/, '');
    if (!normalizedPath.startsWith('uploads/payment-qr/')) return;
    try {
      await this.bunny.deleteStorageFile(normalizedPath);
    } catch {
      // The database state is already correct; stale storage can be retried manually.
    }
  }

  /** An example receipt shown to students on the receipt upload page. */
  async uploadReceiptExample(file: any) {
    const detected = this.validatePaymentImage(file, 'صورة مثال الإيصال');
    const fileName = `${randomUUID()}${detected.extension}`;
    const storagePath = `uploads/receipt-examples/${fileName}`;
    const url = await this.bunny.uploadImage(storagePath, file);
    return { fileName, fileUrl: url, storagePath };
  }

  async deleteReceiptExample(storagePath?: string | null) {
    const normalizedPath = String(storagePath ?? '').replace(/^\/+/, '');
    if (!normalizedPath.startsWith('uploads/receipt-examples/')) return;
    try {
      await this.bunny.deleteStorageFile(normalizedPath);
    } catch {
      // The database state is already correct; stale storage can be retried manually.
    }
  }

  async uploadPaymentQr(file: any) {
    const detected = this.validatePaymentImage(file, 'QR الدفع');
    const fileName = `${randomUUID()}${detected.extension}`;
    const storagePath = `uploads/payment-qr/${fileName}`;
    const url = await this.bunny.uploadImage(storagePath, file);

    return {
      fileName,
      fileUrl: url,
      storagePath,
      mimeType: detected.mime,
      sizeBytes: file.buffer.length,
    };
  }

  private validatePaymentImage(file: any, label: string) {
    if (!file?.buffer || !Buffer.isBuffer(file.buffer) || !file.buffer.length) {
      throw new ApiCodeException(HttpStatus.BAD_REQUEST, 'INVALID_RECEIPT_FILE', `${label} مطلوب`);
    }

    const detected = this.detectPaymentImageType(file.buffer);
    if (!detected) {
      throw new ApiCodeException(
        HttpStatus.BAD_REQUEST,
        'INVALID_RECEIPT_FILE',
        `${label} يجب أن يكون صورة JPG أو PNG أو WebP`,
      );
    }

    if (file.buffer.length > UploadsService.PAYMENT_IMAGE_MAX_SIZE_BYTES) {
      throw new ApiCodeException(
        HttpStatus.BAD_REQUEST,
        'INVALID_RECEIPT_FILE',
        `حجم ${label} يتجاوز الحد المسموح (${UploadsService.PAYMENT_IMAGE_MAX_SIZE_BYTES / (1024 * 1024)} ميغابايت)`,
      );
    }

    return detected;
  }

  private detectPaymentImageType(buffer: Buffer) {
    for (const type of UploadsService.PAYMENT_IMAGE_ALLOWED_TYPES) {
      const signature = type.signature as readonly number[];
      if (buffer.length < signature.length) continue;
      const headMatches = signature.every((byte, index) => buffer[index] === byte);
      if (!headMatches) continue;

      if ('signatureOffsetMatch' in type && type.signatureOffsetMatch) {
        const { offset, bytes } = type.signatureOffsetMatch;
        if (buffer.length < offset + bytes.length) continue;
        const tailMatches = (bytes as readonly number[]).every(
          (byte, index) => buffer[offset + index] === byte,
        );
        if (!tailMatches) continue;
      }

      return { mime: type.mime, extension: type.extension };
    }
    return null;
  }

  async uploadVideo(file: any, options?: { title?: string; preferredResolution?: string }) {
    const videoTitle = options?.title || file.originalname || `video-${randomUUID()}`;
    const ext = path.extname(file.originalname || '') || '.mp4';
    const fileName = `${randomUUID()}${ext}`;
    const storagePath = `uploads/videos/${fileName}`;
    let storageVideoUrl: string | null = null;
    let storageUploadError: string | null = null;
    try {
      storageVideoUrl = await this.bunny.uploadImage(storagePath, file);
    } catch (error) {
      storageUploadError = this.bunny.describeError(error, 'Bunny Storage upload');
    }
    let streamUploadError: string | null = null;
    let streamVideoId: string | null = null;

    let streamPlayback = {
      streamVideoId: null as string | null,
      streamEmbedUrl: null as string | null,
      streamPlayUrl: null as string | null,
      streamMasterPlaylistUrl: null as string | null,
      streamPlaylistUrl: null as string | null,
      streamFallbackUrl: null as string | null,
      availableResolutions: null as string[] | null,
      playlistResolutions: null as Array<{ resolution: string; path: string }> | null,
      mp4Resolutions: null as Array<{ resolution: string; path: string }> | null,
      preferredResolution: options?.preferredResolution ?? null,
      preferredPlaylistResolutionUrl: null as string | null,
      preferredResolutionUrl: null as string | null,
      isPlayable: null as boolean | null,
      isPlaylistPlayable: null as boolean | null,
    };
    try {
      const streamVideo = await this.bunny.createStreamVideo(videoTitle);
      streamVideoId = streamVideo.guid;
      await this.bunny.uploadStreamVideo(streamVideo.guid, file);
      streamPlayback = await this.bunny.getStreamPlaybackPayload(streamVideo.guid, options?.preferredResolution);
    } catch (error) {
      streamUploadError = `${this.bunny.describeError(error, 'Bunny Stream upload')}. File is available in Bunny Storage only.`;
      streamPlayback = {
        ...streamPlayback,
        streamVideoId,
      };
    }

    const persistedVideoUrl = streamPlayback.streamPlayUrl ?? storageVideoUrl;
    if (!persistedVideoUrl) {
      throw new BadGatewayException(
        [storageUploadError, streamUploadError].filter(Boolean).join(' | ') || 'Video upload failed',
      );
    }

    return {
      guid: streamPlayback.streamVideoId ?? streamVideoId,
      title: videoTitle,
      videoUrl: persistedVideoUrl,
      downloadUrl: storageVideoUrl ?? persistedVideoUrl,
      storageVideoUrl,
      storagePath,
      storageUploadError,
      streamUploadSucceeded: Boolean(streamPlayback.streamVideoId),
      streamUploadError,
      embedUrl: streamPlayback.streamEmbedUrl,
      ...streamPlayback,
    };
  }

  async initTusVideoUpload(options?: { title?: string; expiresInSeconds?: number }) {
    const videoTitle = options?.title?.trim() || `video-${randomUUID()}`;
    const uploadSession = await this.bunny.createTusUploadSession(videoTitle, options?.expiresInSeconds ?? 3600);

    return {
      title: videoTitle,
      upload: {
        videoId: uploadSession.videoId,
        endpoint: uploadSession.tusEndpoint,
        libraryId: uploadSession.libraryId,
        authorizationExpire: uploadSession.authorizationExpire,
        authorizationSignature: uploadSession.authorizationSignature,
        headers: uploadSession.headers,
      },
    };
  }

  async completeTusVideoUpload(
    dto: CompleteUploadVideoTusDto,
    user?: { userId: string | number; type: string },
  ) {
    const bunnyVideoId = this.requireBunnyVideoGuid(dto.videoId);
    await assertBunnyVideoWritableBy(this.prisma, bunnyVideoId, user);
    const videoTitle = dto.title?.trim() || `video-${bunnyVideoId}`;
    const streamPlayback = await this.bunny.getStreamPlaybackPayload(bunnyVideoId, dto.preferredResolution);

    return {
      guid: bunnyVideoId,
      title: videoTitle,
      videoUrl: streamPlayback.streamPlayUrl,
      embedUrl: streamPlayback.streamEmbedUrl,
      ...streamPlayback,
    };
  }

  async refreshTusVideoUpload(
    dto: RefreshUploadVideoTusDto,
    user?: { userId: string | number; type: string },
  ) {
    const bunnyVideoId = this.requireBunnyVideoGuid(dto.videoId);
    await assertBunnyVideoWritableBy(this.prisma, bunnyVideoId, user);
    const refreshed = this.bunny.signTusUpload(bunnyVideoId, dto.expiresInSeconds ?? 3600);

    return {
      upload: {
        videoId: bunnyVideoId,
        endpoint: refreshed.tusEndpoint,
        libraryId: refreshed.libraryId,
        authorizationExpire: refreshed.authorizationExpire,
        authorizationSignature: refreshed.authorizationSignature,
        headers: refreshed.headers,
      },
    };
  }

  async updateBunnyVideoSettings(dto: UpdateBunnyVideoSettingsDto) {
    return this.bunny.updateLibraryResolutionSettings({
      enabledResolutions: dto.enabledResolutions,
      enableMp4Fallback: dto.enableMp4Fallback,
      allowDirectPlay: dto.allowDirectPlay,
      playerTokenAuthenticationEnabled: dto.playerTokenAuthenticationEnabled,
      enableTokenAuthentication: dto.enableTokenAuthentication,
      keepOriginalFiles: dto.keepOriginalFiles,
    });
  }

  async verifyBunnyConfiguration() {
    const [storageCheck, streamCheck] = await Promise.allSettled([
      this.bunny.verifyStorageCredentials(),
      this.bunny.verifyStreamCredentials(),
    ]);

    return {
      storage:
        storageCheck.status === 'fulfilled'
          ? storageCheck.value
          : { ok: false, message: this.getErrorMessage(storageCheck.reason) },
      stream:
        streamCheck.status === 'fulfilled'
          ? streamCheck.value
          : { ok: false, message: this.getErrorMessage(streamCheck.reason) },
    };
  }

  async getBunnyVideoResolutions(
    videoId: string,
    user?: { userId: string | number; type: string },
    deviceId?: string,
  ) {
    const normalizedDeviceId = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!user && !normalizedDeviceId) {
      throw new BadRequestException('للزائر يجب إرسال deviceId');
    }

    const { streamVideoId } = await this.resolveStreamVideoIdFromDbVideo(videoId);

    const [playDataResult, resolutionsResult] = await Promise.allSettled([
      this.bunny.getVideoPlayData(streamVideoId),
      this.bunny.getVideoResolutions(streamVideoId),
    ]);

    if (playDataResult.status === 'rejected' && resolutionsResult.status === 'rejected') {
      const playStatus = this.extractStatus(playDataResult.reason);
      const resolutionsStatus = this.extractStatus(resolutionsResult.reason);

      if (playStatus === 404 || resolutionsStatus === 404) {
        throw new NotFoundException('الفيديو غير موجود أو لم يكتمل رفعه بعد');
      }
    }

    const playData =
      playDataResult.status === 'fulfilled'
        ? playDataResult.value
        : {
            videoId: streamVideoId,
            libraryId: null,
            directPlayUrl: this.bunny.getStreamPlayUrl(streamVideoId),
            embedUrl: this.bunny.getStreamEmbedUrl(streamVideoId),
            playlistUrl: null,
            fallbackUrl: null,
            availableResolutions: null,
            isPlayable: null,
            isPlaylistPlayable: null,
          };

    const resolutions =
      resolutionsResult.status === 'fulfilled'
        ? resolutionsResult.value
        : {
            videoId: streamVideoId,
            availableResolutions: playData.availableResolutions ?? [],
            playlistResolutions: [],
            mp4Resolutions: [],
          };

    return {
      requestedVideoId: videoId,
      resolvedVideoId: streamVideoId,
      resolvedFrom: 'db_video_id',
      availableResolutions: resolutions.availableResolutions,
      playlistResolutions: (resolutions.playlistResolutions ?? []).map((item) => ({
        resolution: item.resolution,
        sizeBytes: item.sizeBytes ?? null,
      })),
      mp4Resolutions: (resolutions.mp4Resolutions ?? []).map((item) => ({
        resolution: item.resolution,
        sizeBytes: item.sizeBytes ?? null,
      })),
      isPlayable: playData.isPlayable,
      isPlaylistPlayable: playData.isPlaylistPlayable,
    };
  }

  private async resolveStreamVideoIdFromDbVideo(videoId: string): Promise<{ streamVideoId: string }> {
    const input = String(videoId || '').trim();
    if (!input) {
      throw new BadRequestException('videoId مطلوب');
    }

    const dbVideo = await this.prisma.video.findUnique({
      where: { id: input },
      select: { bunnyVideoId: true, videoUrl: true },
    });

    if (!dbVideo) throw new NotFoundException('الفيديو غير موجود');

    const streamVideoId =
      dbVideo.bunnyVideoId || this.bunny.extractBunnyVideoId(dbVideo.videoUrl);
    if (!streamVideoId) {
      throw new BadRequestException('هذا الفيديو لا يحتوي على معرف Bunny Stream صالح');
    }

    return { streamVideoId };
  }

  private extractStatus(error: unknown): number | undefined {
    if (error instanceof HttpException) return error.getStatus();
    if (error && typeof error === 'object' && 'status' in error && typeof (error as any).status === 'number') {
      return (error as any).status;
    }

    const responseStatus = (error as any)?.response?.status;
    return typeof responseStatus === 'number' ? responseStatus : undefined;
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof HttpException) {
      const response = error.getResponse();
      if (typeof response === 'string') return response;
      if (response && typeof response === 'object') {
        const message = (response as any).message;
        if (Array.isArray(message)) return message.join(', ');
        if (typeof message === 'string') return message;
      }
      return error.message;
    }

    const message = (error as any)?.message;
    return typeof message === 'string' ? message : 'Unknown error';
  }

  private requireBunnyVideoGuid(value?: string | null): string {
    const guid = String(value ?? '').trim();
    if (!UploadsService.BUNNY_VIDEO_GUID_PATTERN.test(guid)) {
      throw new BadRequestException('videoId يجب أن يكون Bunny Stream GUID صالح');
    }
    return guid;
  }
}
