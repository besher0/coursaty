import { BadRequestException } from '@nestjs/common';
import {
  LAST_PAYMENT_QR_MESSAGE,
  SystemSettingsService,
} from './system-settings.service';
import { DEFAULT_PAYMENT_PAGE_TEXTS } from '../payment-page-texts';

describe('SystemSettingsService payment QR', () => {
  function createService() {
    const prisma: any = {
      systemSettings: {
        upsert: jest.fn().mockResolvedValue({
          id: 1,
          paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/old.webp',
        }),
        update: jest.fn().mockResolvedValue({
          id: 1,
          paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/new.webp',
        }),
      },
    };
    const uploads = {
      uploadPaymentQr: jest.fn().mockResolvedValue({
        fileUrl: 'https://cdn.example.com/uploads/payment-qr/new.webp',
        storagePath: 'uploads/payment-qr/new.webp',
      }),
      deletePaymentQr: jest.fn().mockResolvedValue(undefined),
      uploadReceiptExample: jest.fn().mockResolvedValue({
        fileUrl: 'https://cdn.example.com/uploads/receipt-examples/new.webp',
        storagePath: 'uploads/receipt-examples/new.webp',
      }),
      deleteReceiptExample: jest.fn().mockResolvedValue(undefined),
    };

    return {
      prisma,
      uploads,
      service: new SystemSettingsService(prisma, uploads as any),
    };
  }

  it('returns the payment QR and a null help video until one is set', async () => {
    const { service } = createService();

    await expect(service.getPaymentSettings()).resolves.toEqual({
      paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/old.webp',
      paymentQrUrls: ['https://cdn.example.com/uploads/payment-qr/old.webp'],
      paymentVideoUrl: null,
      paymentPageTexts: DEFAULT_PAYMENT_PAGE_TEXTS,
      receiptExampleUrls: [],
    });
  });

  it('returns the payment help video once it is set', async () => {
    const { service, prisma } = createService();
    prisma.systemSettings.upsert.mockResolvedValueOnce({
      id: 1,
      paymentQrUrl: null,
      paymentVideoUrl: 'https://t.me/coursaty/123',
    });

    await expect(service.getPaymentSettings()).resolves.toEqual({
      paymentQrUrl: null,
      paymentQrUrls: [],
      paymentVideoUrl: 'https://t.me/coursaty/123',
      paymentPageTexts: DEFAULT_PAYMENT_PAGE_TEXTS,
      receiptExampleUrls: [],
    });
  });

  it('creates the singleton settings row when reading settings', async () => {
    const { service, prisma } = createService();

    await service.getSettings();

    expect(prisma.systemSettings.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      update: {},
      create: { id: 1, paymentPageTexts: DEFAULT_PAYMENT_PAGE_TEXTS },
    });
  });

  it('uploads the new QR, updates settings, then deletes the old QR', async () => {
    const { service, prisma, uploads } = createService();

    await expect(service.updatePaymentQr({ buffer: Buffer.from('png') })).resolves.toEqual({
      paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/new.webp',
      paymentQrUrl2: null,
      paymentQrUrls: ['https://cdn.example.com/uploads/payment-qr/new.webp'],
    });

    expect(uploads.uploadPaymentQr).toHaveBeenCalledTimes(1);
    expect(prisma.systemSettings.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/new.webp' },
    });
    expect(uploads.deletePaymentQr).toHaveBeenCalledWith('uploads/payment-qr/old.webp');
  });

  it('cleans up the newly uploaded QR if the database update fails', async () => {
    const { service, prisma, uploads } = createService();
    const dbError = new Error('db failed');
    prisma.systemSettings.update.mockRejectedValueOnce(dbError);

    await expect(service.updatePaymentQr({ buffer: Buffer.from('png') })).rejects.toBe(dbError);

    expect(uploads.deletePaymentQr).toHaveBeenCalledWith('uploads/payment-qr/new.webp');
  });

  it('deletes the first image by nulling settings and cleaning old storage', async () => {
    const { service, prisma, uploads } = createService();
    prisma.systemSettings.upsert.mockResolvedValueOnce({
      id: 1,
      paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/old.webp',
      paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/two.webp',
    });
    prisma.systemSettings.update.mockResolvedValueOnce({
      id: 1,
      paymentQrUrl: null,
      paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/two.webp',
    });

    await expect(service.deletePaymentQr()).resolves.toEqual({
      paymentQrUrl: null,
      paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/two.webp',
      paymentQrUrls: ['https://cdn.example.com/uploads/payment-qr/two.webp'],
    });

    expect(prisma.systemSettings.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { paymentQrUrl: null },
    });
    expect(uploads.deletePaymentQr).toHaveBeenCalledWith('uploads/payment-qr/old.webp');
  });

  describe('at least one account image', () => {
    it('refuses to delete the last image left (either slot)', async () => {
      for (const slot of [1, 2] as const) {
        const { service, prisma, uploads } = createService();
        prisma.systemSettings.upsert.mockResolvedValueOnce({
          id: 1,
          paymentQrUrl: slot === 1 ? 'https://cdn.example.com/uploads/payment-qr/a.webp' : null,
          paymentQrUrl2: slot === 2 ? 'https://cdn.example.com/uploads/payment-qr/b.webp' : '  ',
        });

        await expect(service.deletePaymentQr(slot)).rejects.toThrow(
          LAST_PAYMENT_QR_MESSAGE,
        );
        expect(prisma.systemSettings.update).not.toHaveBeenCalled();
        expect(uploads.deletePaymentQr).not.toHaveBeenCalled();
      }
    });

    it('deleting an empty slot changes nothing', async () => {
      const { service, prisma } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/a.webp',
        paymentQrUrl2: null,
      });

      await expect(service.deletePaymentQr(2)).resolves.toEqual({
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/a.webp',
        paymentQrUrl2: null,
        paymentQrUrls: ['https://cdn.example.com/uploads/payment-qr/a.webp'],
      });
      expect(prisma.systemSettings.update).not.toHaveBeenCalled();
    });
  });

  describe('example receipts', () => {
    const one = 'https://cdn.example.com/uploads/receipt-examples/one.webp';
    const two = 'https://cdn.example.com/uploads/receipt-examples/two.webp';

    it('are listed in the payment settings, only those set', async () => {
      const { service, prisma } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: null,
        receiptExampleUrl: null,
        receiptExampleUrl2: two,
      });
      const settings = await service.getPaymentSettings();
      expect(settings.receiptExampleUrls).toEqual([two]);
    });

    it('replaces a slot and deletes the old file', async () => {
      const { service, prisma, uploads } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        receiptExampleUrl: one,
        receiptExampleUrl2: null,
      });
      prisma.systemSettings.update.mockResolvedValueOnce({
        id: 1,
        receiptExampleUrl: 'https://cdn.example.com/uploads/receipt-examples/new.webp',
        receiptExampleUrl2: null,
      });

      await expect(
        service.updateReceiptExample({ buffer: Buffer.from('png') }, 1),
      ).resolves.toEqual({
        receiptExampleUrl: 'https://cdn.example.com/uploads/receipt-examples/new.webp',
        receiptExampleUrl2: null,
        receiptExampleUrls: [
          'https://cdn.example.com/uploads/receipt-examples/new.webp',
        ],
      });
      expect(prisma.systemSettings.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          receiptExampleUrl: 'https://cdn.example.com/uploads/receipt-examples/new.webp',
        },
      });
      expect(uploads.deleteReceiptExample).toHaveBeenCalledWith(
        'uploads/receipt-examples/one.webp',
      );
    });

    it('cleans up the upload if the database update fails', async () => {
      const { service, prisma, uploads } = createService();
      prisma.systemSettings.update.mockRejectedValueOnce(new Error('db'));
      await expect(
        service.updateReceiptExample({ buffer: Buffer.from('png') }, 2),
      ).rejects.toThrow('db');
      expect(uploads.deleteReceiptExample).toHaveBeenCalledWith(
        'uploads/receipt-examples/new.webp',
      );
    });

    it('may delete both (no examples is fine)', async () => {
      const { service, prisma, uploads } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        receiptExampleUrl: null,
        receiptExampleUrl2: two,
      });
      prisma.systemSettings.update.mockResolvedValueOnce({
        id: 1,
        receiptExampleUrl: null,
        receiptExampleUrl2: null,
      });

      await expect(service.deleteReceiptExample(2)).resolves.toEqual({
        receiptExampleUrl: null,
        receiptExampleUrl2: null,
        receiptExampleUrls: [],
      });
      expect(uploads.deleteReceiptExample).toHaveBeenCalledWith(
        'uploads/receipt-examples/two.webp',
      );
    });

    it('the admin reads every slot by number', async () => {
      const { service, prisma } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: null,
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/b.webp',
        receiptExampleUrl: one,
        receiptExampleUrl2: null,
      });
      await expect(service.getPaymentImages()).resolves.toEqual({
        paymentQrUrl: null,
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/b.webp',
        paymentQrUrls: ['https://cdn.example.com/uploads/payment-qr/b.webp'],
        receiptExampleUrl: one,
        receiptExampleUrl2: null,
        receiptExampleUrls: [one],
      });
    });
  });

  describe('second account image', () => {
    it('uploads into the second slot and keeps the first', async () => {
      const { service, prisma, uploads } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/one.webp',
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/two-old.webp',
      });
      prisma.systemSettings.update.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/one.webp',
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/new.webp',
      });

      await expect(
        service.updatePaymentQr({ buffer: Buffer.from('png') }, 2),
      ).resolves.toEqual({
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/one.webp',
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/new.webp',
        paymentQrUrls: [
          'https://cdn.example.com/uploads/payment-qr/one.webp',
          'https://cdn.example.com/uploads/payment-qr/new.webp',
        ],
      });
      expect(prisma.systemSettings.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/new.webp' },
      });
      expect(uploads.deletePaymentQr).toHaveBeenCalledWith(
        'uploads/payment-qr/two-old.webp',
      );
    });

    it('deletes only the second slot', async () => {
      const { service, prisma, uploads } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/one.webp',
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/two.webp',
      });
      prisma.systemSettings.update.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: 'https://cdn.example.com/uploads/payment-qr/one.webp',
        paymentQrUrl2: null,
      });

      await service.deletePaymentQr(2);

      expect(prisma.systemSettings.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { paymentQrUrl2: null },
      });
      expect(uploads.deletePaymentQr).toHaveBeenCalledWith('uploads/payment-qr/two.webp');
    });

    it('lists only the images set, and the first set one is paymentQrUrl', async () => {
      const { service, prisma } = createService();
      prisma.systemSettings.upsert.mockResolvedValue({
        id: 1,
        paymentQrUrl: null,
        paymentQrUrl2: 'https://cdn.example.com/uploads/payment-qr/two.webp',
      });

      const settings = await service.getPaymentSettings();
      expect(settings.paymentQrUrls).toEqual([
        'https://cdn.example.com/uploads/payment-qr/two.webp',
      ]);
      expect(settings.paymentQrUrl).toBe(
        'https://cdn.example.com/uploads/payment-qr/two.webp',
      );
      // Receipts may start: one image is enough.
      await expect(service.getPaymentQrUrl()).resolves.toBe(
        'https://cdn.example.com/uploads/payment-qr/two.webp',
      );
    });
  });

  describe('payment page texts', () => {
    it('fills missing or empty keys from the defaults', async () => {
      const { service, prisma } = createService();
      prisma.systemSettings.upsert.mockResolvedValueOnce({
        id: 1,
        paymentQrUrl: null,
        paymentPageTexts: {
          title: '  ادفع الآن  ',
          stepsTitle: '',
          courseSteps: ['خطوة واحدة', '  '],
          bundleSteps: 'not a list',
        },
      });

      const { paymentPageTexts } = await service.getPaymentSettings();
      expect(paymentPageTexts.title).toBe('ادفع الآن');
      expect(paymentPageTexts.stepsTitle).toBe(DEFAULT_PAYMENT_PAGE_TEXTS.stepsTitle);
      expect(paymentPageTexts.courseSteps).toEqual(['خطوة واحدة']);
      expect(paymentPageTexts.bundleSteps).toEqual(DEFAULT_PAYMENT_PAGE_TEXTS.bundleSteps);
    });

    it('changes only the keys sent', async () => {
      const { service, prisma } = createService();
      prisma.systemSettings.upsert.mockResolvedValue({
        id: 1,
        paymentQrUrl: null,
        paymentPageTexts: DEFAULT_PAYMENT_PAGE_TEXTS,
      });

      await service.updatePaymentPage({
        texts: { helpTitle: ' تحتاج مساعدة؟ ', courseSteps: ['أ', 'ب'] },
      });

      expect(prisma.systemSettings.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          paymentPageTexts: {
            ...DEFAULT_PAYMENT_PAGE_TEXTS,
            helpTitle: 'تحتاج مساعدة؟',
            courseSteps: ['أ', 'ب'],
          },
        },
      });
    });

    it('refuses unknown keys, empty texts and empty step lists', async () => {
      const { service, prisma } = createService();
      for (const texts of [
        { unknownKey: 'x' },
        { title: '   ' },
        { courseSteps: [] },
        { bundleSteps: ['ok', 5] },
        { title: 'x'.repeat(501) },
      ]) {
        await expect(service.updatePaymentPage({ texts })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
      expect(prisma.systemSettings.update).not.toHaveBeenCalled();
    });

    it('sets and removes the help video', async () => {
      const { service, prisma } = createService();

      await service.updatePaymentPage({ paymentVideoUrl: ' https://t.me/c/1 ' });
      expect(prisma.systemSettings.update).toHaveBeenLastCalledWith({
        where: { id: 1 },
        data: { paymentVideoUrl: 'https://t.me/c/1' },
      });

      await service.updatePaymentPage({ paymentVideoUrl: null });
      expect(prisma.systemSettings.update).toHaveBeenLastCalledWith({
        where: { id: 1 },
        data: { paymentVideoUrl: null },
      });

      await expect(
        service.updatePaymentPage({ paymentVideoUrl: 'javascript:alert(1)' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('the migration starts the stored texts as the defaults', () => {
      const fs = require('fs');
      const path = require('path');
      const sql: string = fs.readFileSync(
        path.join(
          __dirname,
          '../../../../prisma/migrations/20261223120000_payment_page/migration.sql',
        ),
        'utf8',
      );
      const json = /'(\{.*\})'::jsonb/s.exec(sql)![1].replace(/''/g, "'");
      expect(JSON.parse(json)).toEqual(DEFAULT_PAYMENT_PAGE_TEXTS);
    });
  });
});
