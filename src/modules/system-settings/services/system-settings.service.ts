import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { UploadsService } from '@/modules/uploads/uploads.service';
import {
  DEFAULT_PAYMENT_PAGE_TEXTS,
  PaymentPageTexts,
  resolvePaymentPageTexts,
  validatePaymentPageTextsPatch,
} from '../payment-page-texts';

/** Which account image: the first (`paymentQrUrl`) or the second. */
export type PaymentQrSlot = 1 | 2;

const QR_FIELD = { 1: 'paymentQrUrl', 2: 'paymentQrUrl2' } as const;

/** The example receipts on the receipt upload page (both optional). */
const RECEIPT_EXAMPLE_FIELD = {
  1: 'receiptExampleUrl',
  2: 'receiptExampleUrl2',
} as const;

/** Refused: the payment page must keep at least one account image. */
export const LAST_PAYMENT_QR_MESSAGE =
  'يجب أن تبقى صورة واحدة على الأقل لحساب الدفع. ارفع الصورة الأخرى أولًا، أو استبدل هذه الصورة بدل حذفها.';

@Injectable()
export class SystemSettingsService {
  private static readonly SETTINGS_ID = 1;

  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
  ) {}

  async getSettings() {
    return this.prisma.systemSettings.upsert({
      where: { id: SystemSettingsService.SETTINGS_ID },
      update: {},
      create: {
        id: SystemSettingsService.SETTINGS_ID,
        paymentPageTexts:
          DEFAULT_PAYMENT_PAGE_TEXTS as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /** Public settings the apps read before anyone signs in. */
  async getAppConfig() {
    const settings = await this.getSettings();
    return this.mapAppConfig(settings);
  }

  /** Changes only the fields sent. */
  async updateAppConfig(dto: {
    iosPaidContentVisible?: boolean;
    bundleOwnedCoursesDeduction?: boolean;
  }) {
    await this.getSettings();
    const data: {
      iosPaidContentVisible?: boolean;
      bundleOwnedCoursesDeduction?: boolean;
    } = {};
    if (typeof dto.iosPaidContentVisible === 'boolean') {
      data.iosPaidContentVisible = dto.iosPaidContentVisible;
    }
    if (typeof dto.bundleOwnedCoursesDeduction === 'boolean') {
      data.bundleOwnedCoursesDeduction = dto.bundleOwnedCoursesDeduction;
    }
    const settings = await this.prisma.systemSettings.update({
      where: { id: SystemSettingsService.SETTINGS_ID },
      data,
    });
    return this.mapAppConfig(settings);
  }

  private mapAppConfig(settings: {
    iosPaidContentVisible: boolean;
    bundleOwnedCoursesDeduction: boolean;
  }) {
    return {
      iosPaidContentVisible: settings.iosPaidContentVisible,
      // Bundles: courses a student already has are taken off the price.
      bundleOwnedCoursesDeduction: settings.bundleOwnedCoursesDeduction,
    };
  }

  /**
   * What the app's payment page shows: the account image(s), the help video
   * and the texts. `paymentQrUrl` stays for older apps: the first image set.
   */
  async getPaymentSettings(): Promise<{
    paymentQrUrl: string | null;
    paymentQrUrls: string[];
    paymentVideoUrl: string | null;
    paymentPageTexts: PaymentPageTexts;
    receiptExampleUrls: string[];
  }> {
    const settings = await this.getSettings();
    const paymentQrUrls = this.qrUrls(settings);
    return {
      paymentQrUrl: paymentQrUrls[0] ?? null,
      paymentQrUrls,
      paymentVideoUrl: settings.paymentVideoUrl ?? null,
      paymentPageTexts: resolvePaymentPageTexts(settings.paymentPageTexts),
      receiptExampleUrls: this.receiptExampleUrls(settings),
    };
  }

  /**
   * The first account image set (either slot). Receipts may start while at
   * least one image exists.
   */
  async getPaymentQrUrl(): Promise<string | null> {
    const settings = await this.getSettings();
    return this.qrUrls(settings)[0] ?? null;
  }

  /** Admin: change the texts (only the keys sent) and/or the help video. */
  async updatePaymentPage(dto: {
    texts?: Record<string, unknown>;
    paymentVideoUrl?: string | null;
  }) {
    const settings = await this.getSettings();
    const data: Prisma.SystemSettingsUpdateInput = {};

    if (dto.texts !== undefined) {
      const errors = validatePaymentPageTextsPatch(dto.texts);
      if (errors.length) throw new BadRequestException(errors);
      const current = resolvePaymentPageTexts(settings.paymentPageTexts);
      const patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(dto.texts)) {
        patch[key] = Array.isArray(value)
          ? value.map((item: string) => item.trim())
          : String(value).trim();
      }
      data.paymentPageTexts = {
        ...current,
        ...patch,
      } as unknown as Prisma.InputJsonValue;
    }

    if (dto.paymentVideoUrl !== undefined) {
      const url = dto.paymentVideoUrl?.trim() || null;
      if (url && !/^https?:\/\//i.test(url)) {
        throw new BadRequestException('رابط الفيديو يجب أن يبدأ بـ http أو https');
      }
      data.paymentVideoUrl = url;
    }

    if (Object.keys(data).length) {
      await this.prisma.systemSettings.update({
        where: { id: SystemSettingsService.SETTINGS_ID },
        data,
      });
    }
    return this.getPaymentSettings();
  }

  async updatePaymentQr(file: any, slot: PaymentQrSlot = 1) {
    const field = QR_FIELD[slot];
    const previousSettings = await this.getSettings();
    const uploaded = await this.uploads.uploadPaymentQr(file);

    let settings: { paymentQrUrl: string | null; paymentQrUrl2?: string | null };
    try {
      settings = await this.prisma.systemSettings.update({
        where: { id: SystemSettingsService.SETTINGS_ID },
        data: { [field]: uploaded.fileUrl },
      });
    } catch (error) {
      await this.uploads.deletePaymentQr(uploaded.storagePath);
      throw error;
    }

    await this.deletePaymentQrUrl(previousSettings[field]);

    return this.qrResponse(settings);
  }

  async deletePaymentQr(slot: PaymentQrSlot = 1) {
    const field = QR_FIELD[slot];
    const previousSettings = await this.getSettings();
    if (!previousSettings[field]?.trim()) {
      return this.qrResponse(previousSettings);
    }
    const other = QR_FIELD[slot === 1 ? 2 : 1];
    if (!previousSettings[other]?.trim()) {
      throw new BadRequestException(LAST_PAYMENT_QR_MESSAGE);
    }

    const settings = await this.prisma.systemSettings.update({
      where: { id: SystemSettingsService.SETTINGS_ID },
      data: { [field]: null },
    });

    await this.deletePaymentQrUrl(previousSettings[field]);

    return this.qrResponse(settings);
  }

  /** Every image slot, for the admin page (which slot holds what). */
  async getPaymentImages() {
    const settings = await this.getSettings();
    return {
      ...this.qrResponse(settings),
      ...this.receiptExampleResponse(settings),
    };
  }

  /** Replaces (or sets) one example receipt. */
  async updateReceiptExample(file: any, slot: PaymentQrSlot) {
    const field = RECEIPT_EXAMPLE_FIELD[slot];
    const previousSettings = await this.getSettings();
    const uploaded = await this.uploads.uploadReceiptExample(file);

    let settings: Awaited<ReturnType<SystemSettingsService['getSettings']>>;
    try {
      settings = await this.prisma.systemSettings.update({
        where: { id: SystemSettingsService.SETTINGS_ID },
        data: { [field]: uploaded.fileUrl },
      });
    } catch (error) {
      await this.uploads.deleteReceiptExample(uploaded.storagePath);
      throw error;
    }

    await this.uploads.deleteReceiptExample(
      this.storagePathOf(previousSettings[field]),
    );
    return this.receiptExampleResponse(settings);
  }

  /** Removes one example receipt (both may be removed). */
  async deleteReceiptExample(slot: PaymentQrSlot) {
    const field = RECEIPT_EXAMPLE_FIELD[slot];
    const previousSettings = await this.getSettings();
    if (!previousSettings[field]) {
      return this.receiptExampleResponse(previousSettings);
    }
    const settings = await this.prisma.systemSettings.update({
      where: { id: SystemSettingsService.SETTINGS_ID },
      data: { [field]: null },
    });
    await this.uploads.deleteReceiptExample(
      this.storagePathOf(previousSettings[field]),
    );
    return this.receiptExampleResponse(settings);
  }

  private receiptExampleResponse(settings: {
    receiptExampleUrl?: string | null;
    receiptExampleUrl2?: string | null;
  }) {
    return {
      receiptExampleUrl: settings.receiptExampleUrl ?? null,
      receiptExampleUrl2: settings.receiptExampleUrl2 ?? null,
      receiptExampleUrls: this.receiptExampleUrls(settings),
    };
  }

  private receiptExampleUrls(settings: {
    receiptExampleUrl?: string | null;
    receiptExampleUrl2?: string | null;
  }): string[] {
    return [settings.receiptExampleUrl, settings.receiptExampleUrl2]
      .map((url) => url?.trim())
      .filter((url): url is string => !!url);
  }

  /** The storage path of a file this server uploaded, else null. */
  private storagePathOf(url?: string | null) {
    if (!url) return null;
    try {
      return new URL(url).pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  }

  /** Both slots, as older clients expect `paymentQrUrl` for the first. */
  private qrResponse(settings: {
    paymentQrUrl: string | null;
    paymentQrUrl2?: string | null;
  }) {
    return {
      paymentQrUrl: settings.paymentQrUrl ?? null,
      paymentQrUrl2: settings.paymentQrUrl2 ?? null,
      paymentQrUrls: this.qrUrls(settings),
    };
  }

  private qrUrls(settings: {
    paymentQrUrl?: string | null;
    paymentQrUrl2?: string | null;
  }): string[] {
    return [settings.paymentQrUrl, settings.paymentQrUrl2]
      .map((url) => url?.trim())
      .filter((url): url is string => !!url);
  }

  private async deletePaymentQrUrl(paymentQrUrl?: string | null) {
    const storagePath = this.extractPaymentQrStoragePath(paymentQrUrl);
    if (!storagePath) return;
    await this.uploads.deletePaymentQr(storagePath);
  }

  private extractPaymentQrStoragePath(paymentQrUrl?: string | null) {
    if (!paymentQrUrl) return null;
    try {
      const pathname = new URL(paymentQrUrl).pathname.replace(/^\/+/, '');
      return pathname.startsWith('uploads/payment-qr/') ? pathname : null;
    } catch {
      return null;
    }
  }
}
